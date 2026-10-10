import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elbv2 from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";

const CONTAINER_PORT = 8080;

export interface ComputeBackendProps {
  readonly vpc: ec2.IVpc;
  readonly albSecurityGroup: ec2.ISecurityGroup;
  readonly fargateSecurityGroup: ec2.ISecurityGroup;
  readonly taskRole: iam.IRole;
  readonly image: ecs.ContainerImage;
  readonly redisHost: string;
  readonly redisPort: string;
  readonly bucketName: string;
  readonly cognitoIssuerUri: string;
  readonly cognitoClientId: string;
  /** JDBC URL with host/db/sslmode only. Credentials here would be stored in plaintext. */
  readonly dbUrl: string;
  readonly dbUsername: string;
  readonly corsAllowedOrigins: string[];
  /** SSM path the backend imports at startup, e.g. "/bodas/backend". */
  readonly parameterPath: string;
}

/**
 * Spring Boot backend on Fargate behind a public ALB (HTTP only until Phase 7).
 * No ECS secrets: the app reads its secrets from SSM through the task role.
 */
export class ComputeBackend extends Construct {
  public readonly albDnsName: string;
  public readonly clusterName: string;
  public readonly serviceName: string;

  constructor(scope: Construct, id: string, props: ComputeBackendProps) {
    super(scope, id);

    // URL params override DB_USERNAME/password in the JDBC driver, and the task
    // definition environment is readable by anyone with ECS read access.
    if (/[?&](user|password)=/i.test(props.dbUrl)) {
      throw new Error(
        "DB_URL must not contain user= or password=; the password lives in SSM (spring.datasource.password).",
      );
    }

    const cluster = new ecs.Cluster(this, "Cluster", { vpc: props.vpc });

    const logGroup = new logs.LogGroup(this, "LogGroup", {
      logGroupName: "/ecs/bodas-backend",
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const taskDefinition = new ecs.FargateTaskDefinition(this, "TaskDefinition", {
      cpu: 512,
      memoryLimitMiB: 1024,
      taskRole: props.taskRole,
      runtimePlatform: {
        cpuArchitecture: ecs.CpuArchitecture.X86_64,
        operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
      },
    });

    taskDefinition.addContainer("spring-boot", {
      image: props.image,
      portMappings: [{ containerPort: CONTAINER_PORT }],
      logging: ecs.LogDrivers.awsLogs({ logGroup, streamPrefix: "backend" }),
      environment: {
        SPRING_PROFILES_ACTIVE: "prod",
        AWS_REGION: cdk.Stack.of(this).region,
        REDIS_HOST: props.redisHost,
        REDIS_PORT: props.redisPort,
        S3_BUCKET_NAME: props.bucketName,
        COGNITO_ISSUER_URI: props.cognitoIssuerUri,
        COGNITO_APP_CLIENT_ID: props.cognitoClientId,
        DB_URL: props.dbUrl,
        DB_USERNAME: props.dbUsername,
        WEBHOOK_PARAMETER_PATH: `/${props.parameterPath.replace(/^\/+|\/+$/g, "")}/`,
        APP_CORS_ALLOWED_ORIGINS: props.corsAllowedOrigins.join(","),
        // JVM defaults to 25% of container memory (256 MB of 1 GB).
        JAVA_TOOL_OPTIONS: "-XX:MaxRAMPercentage=75",
      },
    });

    const service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition,
      desiredCount: 1,
      securityGroups: [props.fargateSecurityGroup],
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      assignPublicIp: false,
      circuitBreaker: { rollback: true },
      // Spring took 73 s to start on 0.5 vCPU (first real deploy); don't let
      // ECS kill it while booting.
      healthCheckGracePeriod: cdk.Duration.seconds(180),
      minHealthyPercent: 100,
    });

    const alb = new elbv2.ApplicationLoadBalancer(this, "Alb", {
      vpc: props.vpc,
      internetFacing: true,
      securityGroup: props.albSecurityGroup,
    });

    // open:false -> ingress rules already live on AlbSecurityGroup (networking.ts).
    const listener = alb.addListener("Http", { port: 80, open: false });
    listener.addTargets("Backend", {
      port: CONTAINER_PORT,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targets: [service],
      // Liveness only: the aggregated /actuator/health includes DB/Redis and
      // would recycle every task on a dependency blip.
      healthCheck: {
        path: "/actuator/health/liveness",
        healthyHttpCodes: "200",
        interval: cdk.Duration.seconds(15),
        healthyThresholdCount: 2,
      },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    this.albDnsName = alb.loadBalancerDnsName;
    this.clusterName = cluster.clusterName;
    this.serviceName = service.serviceName;
  }
}
