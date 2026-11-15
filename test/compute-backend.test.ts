import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as route53 from "aws-cdk-lib/aws-route53";
import { ComputeBackend } from "../lib/constructs/compute-backend";

function synth(dbUrl = "jdbc:postgresql://db.example.com/app?sslmode=require"): Template {
  const stack = new cdk.Stack(new cdk.App(), "TestStack", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const vpc = new ec2.Vpc(stack, "Vpc", { maxAzs: 2, natGateways: 1 });
  new ComputeBackend(stack, "ComputeBackend", {
    vpc,
    albSecurityGroup: new ec2.SecurityGroup(stack, "AlbSg", { vpc }),
    fargateSecurityGroup: new ec2.SecurityGroup(stack, "FargateSg", { vpc }),
    taskRole: new iam.Role(stack, "TaskRole", {
      assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com"),
    }),
    image: ecs.ContainerImage.fromRegistry("test"),
    redisHost: "redis.internal",
    redisPort: "6379",
    bucketName: "test-photos",
    cognitoIssuerUri: "https://cognito.example.com/pool",
    cognitoClientId: "client-id",
    dbUrl,
    dbUsername: "appuser",
    corsAllowedOrigins: ["http://localhost:5173", "https://app.example.com"],
    parameterPath: "/bodas/backend",
    originCertificateArn: "arn:aws:acm:us-east-1:123456789012:certificate/test",
    hostedZone: route53.HostedZone.fromHostedZoneAttributes(stack, "Zone", {
      hostedZoneId: "Z0TEST",
      zoneName: "aws.example.com",
    }),
    originDomain: "origin.aws.example.com",
    originVerifyHeader: "X-Origin-Verify",
    originVerifySecret: "test-secret",
  });
  return Template.fromStack(stack);
}

function container(template: Template): any {
  const taskDefs = Object.values(template.findResources("AWS::ECS::TaskDefinition"));
  expect(taskDefs).toHaveLength(1);
  return (taskDefs[0] as any).Properties.ContainerDefinitions[0];
}

function environment(template: Template): Record<string, unknown> {
  return Object.fromEntries(container(template).Environment.map((e: any) => [e.Name, e.Value]));
}

describe("ComputeBackend", () => {
  test("ALB health check hits the liveness probe, not the aggregated health", () => {
    synth().hasResourceProperties("AWS::ElasticLoadBalancingV2::TargetGroup", {
      HealthCheckPath: "/actuator/health/liveness",
      Port: 8080,
      Protocol: "HTTP",
    });
  });

  test("ALB listens only on HTTPS 443 with the origin certificate", () => {
    const template = synth();
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::LoadBalancer", {
      Scheme: "internet-facing",
    });
    template.resourceCountIs("AWS::ElasticLoadBalancingV2::Listener", 1);
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", {
      Port: 443,
      Protocol: "HTTPS",
      Certificates: [{ CertificateArn: "arn:aws:acm:us-east-1:123456789012:certificate/test" }],
    });
  });

  // The CloudFront prefix list admits ANY distribution; only ours knows the header.
  test("requests without the origin-verify header get 403; with it they reach the backend", () => {
    const template = synth();

    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::Listener", {
      DefaultActions: [
        Match.objectLike({ Type: "fixed-response", FixedResponseConfig: Match.objectLike({ StatusCode: "403" }) }),
      ],
    });
    template.resourceCountIs("AWS::ElasticLoadBalancingV2::ListenerRule", 1);
    template.hasResourceProperties("AWS::ElasticLoadBalancingV2::ListenerRule", {
      Priority: 1,
      Conditions: [
        {
          Field: "http-header",
          HttpHeaderConfig: { HttpHeaderName: "X-Origin-Verify", Values: ["test-secret"] },
        },
      ],
      Actions: [Match.objectLike({ Type: "forward" })],
    });
  });

  test("publishes the stable origin name as an alias to the ALB", () => {
    synth().hasResourceProperties("AWS::Route53::RecordSet", {
      Name: "origin.aws.example.com.",
      Type: "A",
      HostedZoneId: "Z0TEST",
      AliasTarget: Match.objectLike({ DNSName: Match.anyValue() }),
    });
  });

  test("task uses the provided task role", () => {
    const template = synth();
    const [roleId] = Object.keys(
      template.findResources("AWS::IAM::Role", {
        Properties: { AssumeRolePolicyDocument: Match.anyValue() },
      }),
    ).filter((id) => id.startsWith("TaskRole"));

    template.hasResourceProperties("AWS::ECS::TaskDefinition", {
      TaskRoleArn: { "Fn::GetAtt": [roleId, "Arn"] },
      Cpu: "512",
      Memory: "1024",
    });
  });

  test("container gets no ECS-injected secrets", () => {
    expect(container(synth()).Secrets).toBeUndefined();
  });

  test("environment carries no credentials or pinned profile", () => {
    const env = environment(synth());

    for (const name of Object.keys(env)) {
      expect(name).not.toMatch(/PASSWORD|SECRET|AWS_PROFILE|ACCESS_KEY/i);
    }
    expect(env).toMatchObject({
      SPRING_PROFILES_ACTIVE: "prod",
      DB_URL: "jdbc:postgresql://db.example.com/app?sslmode=require",
      DB_USERNAME: "appuser",
      REDIS_HOST: "redis.internal",
      REDIS_PORT: "6379",
      S3_BUCKET_NAME: "test-photos",
      WEBHOOK_PARAMETER_PATH: "/bodas/backend/",
      APP_CORS_ALLOWED_ORIGINS: "http://localhost:5173,https://app.example.com",
    });
  });

  test("service runs privately with rollback on failed deployments", () => {
    synth().hasResourceProperties("AWS::ECS::Service", {
      DesiredCount: 1,
      LaunchType: "FARGATE",
      // Spring needs ~73 s to boot on 0.5 vCPU.
      HealthCheckGracePeriodSeconds: 180,
      NetworkConfiguration: { AwsvpcConfiguration: { AssignPublicIp: "DISABLED" } },
      DeploymentConfiguration: {
        DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      },
    });
  });

  test("log group expires logs and is removed with the stack", () => {
    synth().hasResource("AWS::Logs::LogGroup", {
      Properties: { RetentionInDays: 7 },
      DeletionPolicy: "Delete",
    });
  });

  test.each([
    "jdbc:postgresql://h/db?user=admin&password=x&sslmode=require",
    "jdbc:postgresql://h/db?sslmode=require&password=x",
    "jdbc:postgresql://h/db?USER=admin",
  ])("rejects credentials in DB_URL: %s", (dbUrl) => {
    expect(() => synth(dbUrl)).toThrow(/must not contain user= or password=/);
  });
});
