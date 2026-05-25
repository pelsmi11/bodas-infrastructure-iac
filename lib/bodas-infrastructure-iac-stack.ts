// lib\bodas-infrastructure-iac-stack.ts
import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as elasticache from "aws-cdk-lib/aws-elasticache";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { getAppConfig } from "./config";

export class BodasInfrastructureIacStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const config = getAppConfig();

    const vpc = new ec2.Vpc(this, "BodasVpc", {
      natGateways: config.vpcNatGateways,
      availabilityZones: config.vpcAvailabilityZones,
    });

    const redisSecurityGroup = new ec2.SecurityGroup(this, "RedisSecurityGroup", {
      vpc,
      description: "Permite trafico interno hacia Redis en el puerto 6379",
      allowAllOutbound: true,
    });

    redisSecurityGroup.addIngressRule(
      ec2.Peer.ipv4(vpc.vpcCidrBlock),
      ec2.Port.tcp(6379),
      "Permitir trafico a Redis desde la VPC",
    );

    const redisSubnetGroup = new elasticache.CfnSubnetGroup(this, "RedisSubnetGroup", {
      description: "Subredes privadas para el cluster de Redis",
      subnetIds: vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnetIds,
    });

    const redisCluster = new elasticache.CfnCacheCluster(this, "BodasRedisCluster", {
      engine: "redis",
      cacheNodeType: config.redisNodeType,
      numCacheNodes: config.redisNodeCount,
      clusterName: config.redisClusterName,
      vpcSecurityGroupIds: [redisSecurityGroup.securityGroupId],
      cacheSubnetGroupName: redisSubnetGroup.ref,
    });

    redisCluster.addDependency(redisSubnetGroup);

    const ssmTunnelHostSecurityGroup = new ec2.SecurityGroup(
      this,
      "SsmTunnelHostSecurityGroup",
      {
        vpc,
        description: "Host privado para tuneles SSM hacia recursos internos",
        allowAllOutbound: true,
      },
    );

    const ssmTunnelHostRole = new iam.Role(this, "SsmTunnelHostRole", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"),
      ],
    });

    const ssmTunnelHost = config.createSsmTunnelHost
      ? new ec2.Instance(this, "SsmTunnelHost", {
          vpc,
          vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
          instanceType: new ec2.InstanceType(config.ssmTunnelHostInstanceType),
          machineImage: ec2.MachineImage.latestAmazonLinux2023({
            cpuType: ec2.AmazonLinuxCpuType.ARM_64,
          }),
          securityGroup: ssmTunnelHostSecurityGroup,
          role: ssmTunnelHostRole,
          requireImdsv2: true,
        })
      : undefined;

    const userPool = new cognito.UserPool(this, "BodasUserPool", {
      userPoolName: config.userPoolName,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      removalPolicy: config.userPoolRemovalPolicy,
    });

    userPool.addClient("BodasAppClient", {
      userPoolClientName: config.userPoolClientName,
      generateSecret: false,
      disableOAuth: config.userPoolClientDisableOAuth,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
    });

    const photosBucket = config.createPhotosBucket
      ? new s3.Bucket(this, "BodasPhotosBucket", {
          bucketName: config.photosBucketName,
          versioned: true,
          encryption: s3.BucketEncryption.S3_MANAGED,
          blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
          enforceSSL: true,
          removalPolicy: cdk.RemovalPolicy.RETAIN,
          eventBridgeEnabled: true,
          cors: [
            {
              allowedMethods: [
                s3.HttpMethods.GET,
                s3.HttpMethods.PUT,
                s3.HttpMethods.POST,
              ],
              allowedOrigins: config.corsAllowedOrigins,
              allowedHeaders: ["*"],
              exposedHeaders: ["ETag"],
              maxAge: 3000,
            },
          ],
        })
      : s3.Bucket.fromBucketName(this, "BodasPhotosBucket", config.photosBucketName);

    const webhookSecret = new secretsmanager.Secret(this, "ModerationWebhookSecret", {
      secretName: config.moderationWebhookSecretName,
      description: "Secreto compartido para validar notificaciones de la Lambda de IA",
      removalPolicy: config.moderationWebhookSecretRemovalPolicy,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: config.moderationWebhookSecretJsonKey,
      },
    });

    new cdk.CfnOutput(this, "CognitoIssuerUri", {
      value: `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
    });

    new cdk.CfnOutput(this, "S3BucketName", {
      value: photosBucket.bucketName,
    });

    new cdk.CfnOutput(this, "SecretArn", {
      value: webhookSecret.secretArn,
    });

    new cdk.CfnOutput(this, "RedisHost", {
      value: redisCluster.attrRedisEndpointAddress,
    });

    new cdk.CfnOutput(this, "RedisPort", {
      value: redisCluster.attrRedisEndpointPort,
    });

    new cdk.CfnOutput(this, "VpcId", {
      value: vpc.vpcId,
    });

    if (ssmTunnelHost) {
      new cdk.CfnOutput(this, "SsmTunnelInstanceId", {
        value: ssmTunnelHost.instanceId,
      });
    }
  }
}
