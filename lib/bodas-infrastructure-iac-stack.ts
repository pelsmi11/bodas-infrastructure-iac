import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as ecs from "aws-cdk-lib/aws-ecs";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as route53 from "aws-cdk-lib/aws-route53";
import { Construct } from "constructs";
import { getAppConfig } from "./config";
import { Networking } from "./constructs/networking";
import { Cache } from "./constructs/cache";
import { Storage } from "./constructs/storage";
import { Security } from "./constructs/security";
import { Identity } from "./constructs/identity";
import { SsmTunnel } from "./constructs/ssm-tunnel";
import { BackendTaskRole } from "./constructs/backend-task-role";
import { ComputeBackend } from "./constructs/compute-backend";
import { ORIGIN_VERIFY_HEADER } from "./bodas-edge-stack";

export class BodasInfrastructureIacStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const config = getAppConfig();

    const networking = new Networking(this, "Networking", {
      natGateways: config.vpcNatGateways,
      availabilityZones: config.vpcAvailabilityZones,
      cloudFrontPrefixListId: config.cloudFrontPrefixListId,
    });

    const cache = new Cache(this, "Cache", {
      vpc: networking.vpc,
      securityGroup: networking.redisSecurityGroup,
      clusterName: config.redisClusterName,
      nodeType: config.redisNodeType,
      nodeCount: config.redisNodeCount,
    });

    const storage = new Storage(this, "Storage", {
      devMode: config.devMode,
      createBucket: config.createPhotosBucket,
      bucketName: config.photosBucketName,
      corsAllowedOrigins: config.corsAllowedOrigins,
    });

    const security = new Security(this, "Security", {
      webhookParameterName: config.webhookParameterName,
    });

    // Identity resources are owned by the persistent BodasIdentityStack;
    // consume its explicit exports (single reference mechanism).
    const identity = new Identity(this, "Identity", {
      userPoolIdExport: "BodasIdentityStack:CognitoUserPoolId",
      userPoolClientIdExport: "BodasIdentityStack:CognitoUserPoolClientId",
      issuerUriExport: "BodasIdentityStack:CognitoIssuerUri",
    });

    const backendTaskRole = new BackendTaskRole(this, "BackendTaskRole", {
      photosBucket: storage.photosBucket,
      parameterPath: `/${config.appName}/backend`,
      userPoolId: identity.userPoolId,
    });

    if (config.createBackendCompute) {
      const compute = new ComputeBackend(this, "ComputeBackend", {
        vpc: networking.vpc,
        albSecurityGroup: networking.albSecurityGroup,
        fargateSecurityGroup: networking.fargateSecurityGroup,
        taskRole: backendTaskRole.role,
        // Built and pushed by `cdk deploy` from the sibling backend repo.
        image: ecs.ContainerImage.fromAsset(path.join(__dirname, "../../bodas-backend-core"), {
          platform: Platform.LINUX_AMD64,
        }),
        redisHost: cache.endpointAddress,
        redisPort: cache.endpointPort,
        bucketName: storage.bucketName,
        cognitoIssuerUri: identity.issuerUri,
        cognitoClientId: identity.userPoolClientId,
        dbUrl: config.dbUrl,
        dbUsername: config.dbUsername,
        corsAllowedOrigins: config.corsAllowedOrigins,
        parameterPath: `/${config.appName}/backend`,
        // Owned by the persistent BodasEdgeStack (deploy it first).
        originCertificateArn: cdk.Fn.importValue("BodasEdgeStack:OriginCertificateArn"),
        hostedZone: route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
          hostedZoneId: config.hostedZoneId,
          zoneName: config.hostedZoneName,
        }),
        originDomain: config.originDomain,
        originVerifyHeader: ORIGIN_VERIFY_HEADER,
        originVerifySecret: config.originVerifySecret,
      });

      new cdk.CfnOutput(this, "SiteUrl", {
        value: `https://${config.siteDomain}`,
        description: "Public entry point (CloudFront). The API is at /api/*",
      });
      new cdk.CfnOutput(this, "AlbDnsName", {
        value: compute.albDnsName,
        description: "Diagnostics only: the ALB accepts HTTPS from CloudFront exclusively",
      });
      new cdk.CfnOutput(this, "EcsClusterName", { value: compute.clusterName });
      new cdk.CfnOutput(this, "EcsServiceName", { value: compute.serviceName });
    }

    if (config.createSsmTunnelHost) {
      new SsmTunnel(this, "SsmTunnel", {
        vpc: networking.vpc,
        instanceType: config.ssmTunnelHostInstanceType,
      });
    }

    new cdk.CfnOutput(this, "VpcId", {
      value: networking.vpc.vpcId,
    });
    new cdk.CfnOutput(this, "NatEipAllocationId", {
      value: networking.natEips[0] ?? "",
      description: "Elastic IP del NAT Gateway (para whitelist en Neon PostgreSQL)",
    });
    new cdk.CfnOutput(this, "AlbSecurityGroupId", {
      value: networking.albSecurityGroup.securityGroupId,
    });
    new cdk.CfnOutput(this, "FargateSecurityGroupId", {
      value: networking.fargateSecurityGroup.securityGroupId,
    });
    new cdk.CfnOutput(this, "RedisSecurityGroupId", {
      value: networking.redisSecurityGroup.securityGroupId,
    });
    new cdk.CfnOutput(this, "RedisHost", {
      value: cache.endpointAddress,
    });
    new cdk.CfnOutput(this, "RedisPort", {
      value: cache.endpointPort,
    });
    new cdk.CfnOutput(this, "S3BucketName", {
      value: storage.bucketName,
    });
    new cdk.CfnOutput(this, "BackendTaskRoleArn", {
      value: backendTaskRole.role.roleArn,
      description: "ECS task role for the backend (Phase 5 task definition)",
    });
    new cdk.CfnOutput(this, "WebhookParameterName", {
      value: security.parameterName,
      description: "SSM SecureString parameter with the moderation webhook secret",
    });
    new cdk.CfnOutput(this, "WebhookParameterArn", {
      value: security.parameterArn,
      description: "ARN for IAM grants (Fargate task role, SAM Lambda policy)",
    });
    new cdk.CfnOutput(this, "CognitoUserPoolId", {
      value: identity.userPoolId,
    });
    new cdk.CfnOutput(this, "CognitoUserPoolClientId", {
      value: identity.userPoolClientId,
    });
    new cdk.CfnOutput(this, "CognitoIssuerUri", {
      value: identity.issuerUri,
    });
  }
}
