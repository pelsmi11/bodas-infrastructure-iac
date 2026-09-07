// bin\bodas-infrastructure-iac.ts
import "dotenv/config";
import * as cdk from "aws-cdk-lib";
import { BodasInfrastructureIacStack } from "../lib/bodas-infrastructure-iac-stack";
import { getAppConfig } from "../lib/config";

const app = new cdk.App();
const config = getAppConfig();
app.node.setContext(
  `availability-zones:account=${config.awsEnv.account}:region=${config.awsEnv.region}`,
  config.vpcAvailabilityZones,
);

new BodasInfrastructureIacStack(app, config.stackName, {
  env: config.awsEnv,
});

if (config.devMode) {
  console.log("\n=== [BodasIaC] Resumen de configuracion local ===");
  console.log(`  Modo:                    DEV (recursos efimeros)`);
  console.log(`  Stack:                   ${config.stackName}`);
  console.log(`  Account:                 ${config.awsEnv.account}`);
  console.log(`  Region:                  ${config.awsEnv.region}`);
  console.log(`  App name:                ${config.appName}`);
  console.log("");
  console.log("  --- Networking ---");
  console.log(`  VPC AZs:                 ${config.vpcAvailabilityZones.join(", ")}`);
  console.log(`  NAT Gateways:            ${config.vpcNatGateways}`);
  console.log(`  SGs creados:             Alb, Fargate, Redis (Fargate->ALB, Redis->Fargate)`);
  console.log("");
  console.log("  --- Cache (Redis) ---");
  console.log(`  Cluster name:            ${config.redisClusterName}`);
  console.log(`  Node type:               ${config.redisNodeType}`);
  console.log(`  Nodes:                   ${config.redisNodeCount}`);
  console.log("");
  console.log("  --- Storage (S3) ---");
  console.log(`  Photos bucket:           ${config.photosBucketName}`);
  console.log(`  Create bucket:           ${config.createPhotosBucket}`);
  console.log(`  CORS origins:            ${config.corsAllowedOrigins.join(", ")}`);
  console.log("");
  console.log("  --- Security (SSM Parameter Store) ---");
  console.log(`  Webhook parameter:       ${config.webhookParameterName} (created by CLI, referenced by CDK)`);
  console.log("");
  console.log("  --- Identity (Cognito) ---");
  console.log(`  User Pool:               ${config.userPoolName} (${config.createCognito ? "CREATE" : "IMPORT"})`);
  if (!config.createCognito) {
    console.log(`  Imported pool ID:        ${config.cognitoUserPoolId}`);
  }
  console.log(`  User Pool Client:        ${config.userPoolClientName} (${config.createCognitoClient ? "CREATE" : "IMPORT"})`);
  if (!config.createCognitoClient) {
    console.log(`  Imported client ID:      ${config.cognitoUserPoolClientId}`);
  }
  console.log(`  Disable OAuth:           ${config.userPoolClientDisableOAuth}`);
  console.log("");
  console.log("  --- Dev tooling ---");
  console.log(`  SSM tunnel host:         ${config.createSsmTunnelHost ? `si (${config.ssmTunnelHostInstanceType})` : "no"}`);
  console.log("");
  console.log("  --- Variables de entorno a exportar para el backend ---");
  console.log(`  export CDK_DEPLOY_ACCOUNT="${config.awsEnv.account}"`);
  console.log(`  export CDK_DEPLOY_REGION="${config.awsEnv.region}"`);
  console.log(`  export S3_BUCKET_NAME="${config.photosBucketName}"`);
  console.log(`  export COGNITO_USER_POOL_ID="<ver CfnOutput CognitoUserPoolId>"`);
  console.log(`  export COGNITO_USER_POOL_CLIENT_ID="<ver CfnOutput CognitoUserPoolClientId>"`);
  console.log(`  export COGNITO_ISSUER_URI="<ver CfnOutput CognitoIssuerUri>"`);
  console.log(`  export REDIS_HOST="<ver CfnOutput RedisHost>"`);
  console.log(`  export REDIS_PORT="${cacheEndpointPortPlaceholder()}"`);
  console.log(`  export WEBHOOK_PARAMETER_NAME="${config.webhookParameterName}"`);
  console.log(`  export SPRING_PROFILES_ACTIVE="prod"`);
  console.log(`  # DB (Neon) y demas secretos no se gestionan en este stack todavia`);
  console.log("=================================================\n");
}

function cacheEndpointPortPlaceholder(): string {
  return "6379";
}
