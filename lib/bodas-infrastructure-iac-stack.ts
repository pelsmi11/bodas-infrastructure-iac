import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import { getAppConfig } from "./config";
import { Networking } from "./constructs/networking";
import { Cache } from "./constructs/cache";
import { Storage } from "./constructs/storage";
import { Security } from "./constructs/security";
import { Identity } from "./constructs/identity";
import { SsmTunnel } from "./constructs/ssm-tunnel";
import { BackendTaskRole } from "./constructs/backend-task-role";

export class BodasInfrastructureIacStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const config = getAppConfig();

    const networking = new Networking(this, "Networking", {
      natGateways: config.vpcNatGateways,
      availabilityZones: config.vpcAvailabilityZones,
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

    const backendTaskRole = new BackendTaskRole(this, "BackendTaskRole", {
      photosBucket: storage.photosBucket,
      parameterPath: `/${config.appName}/backend`,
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
