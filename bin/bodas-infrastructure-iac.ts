// bin\bodas-infrastructure-iac.ts
import "dotenv/config";
import * as cdk from "aws-cdk-lib";
import { BodasInfrastructureIacStack } from "../lib/bodas-infrastructure-iac-stack";
import { BodasIdentityStack } from "../lib/bodas-identity-stack";
import { BodasEdgeStack } from "../lib/bodas-edge-stack";
import { getAppConfig } from "../lib/config";

const app = new cdk.App();
const config = getAppConfig();
app.node.setContext(
  `availability-zones:account=${config.awsEnv.account}:region=${config.awsEnv.region}`,
  config.vpcAvailabilityZones,
);

// Persistent identity stack (owns the Cognito User Pool + App Client after the
// gated cdk import, T006). Termination-protected; NEVER part of the ephemeral
// destroy cycle (T010). The ephemeral stack below still uses env-ID import mode
// until the T008 local reference swap.
new BodasIdentityStack(app, "BodasIdentityStack", {
  env: config.awsEnv,
});

// Persistent edge stack (Phases 6-7): frontend bucket, CloudFront, certificates
// and site DNS. Termination-protected; NEVER part of the ephemeral destroy cycle.
// Must be deployed before the ephemeral stack (it exports the ALB certificate).
new BodasEdgeStack(app, "BodasEdgeStack", {
  env: config.awsEnv,
  hostedZoneId: config.hostedZoneId,
  hostedZoneName: config.hostedZoneName,
  siteDomain: config.siteDomain,
  originDomain: config.originDomain,
  frontendBucketName: config.frontendBucketName,
  originVerifySecret: config.originVerifySecret,
});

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
  console.log("  Owner stack:             BodasIdentityStack (persistent, import-gated)");
  console.log("  Ephemeral stack:         consumes BodasIdentityStack exports (Fn::ImportValue)");
  console.log("");
  console.log("  --- Dev tooling ---");
  console.log(`  SSM tunnel host:         ${config.createSsmTunnelHost ? `si (${config.ssmTunnelHostInstanceType})` : "no"}`);
  console.log("");
  console.log("  --- Variables de entorno a exportar para el backend ---");
  console.log(`  export CDK_DEPLOY_ACCOUNT="${config.awsEnv.account}"`);
  console.log(`  export CDK_DEPLOY_REGION="${config.awsEnv.region}"`);
  console.log(`  export S3_BUCKET_NAME="${config.photosBucketName}"`);
  console.log(`  export COGNITO_USER_POOL_ID="<from cloudformation list-exports BodasIdentityStack:CognitoUserPoolId>"`);
  console.log(`  export COGNITO_USER_POOL_CLIENT_ID="<from cloudformation list-exports BodasIdentityStack:CognitoUserPoolClientId>"`);
  console.log(`  export COGNITO_ISSUER_URI="<from cloudformation list-exports BodasIdentityStack:CognitoIssuerUri>"`);
  console.log(`  export REDIS_HOST="<ver CfnOutput RedisHost>"`);
  console.log(`  export REDIS_PORT="${cacheEndpointPortPlaceholder()}"`);
  console.log(`  export WEBHOOK_PARAMETER_NAME="${config.webhookParameterName}"`);
  console.log(`  export SPRING_PROFILES_ACTIVE="prod"`);
  console.log("");
  console.log("  --- Edge (persistent BodasEdgeStack) ---");
  console.log(`  Site:                    https://${config.siteDomain} (/ -> S3, /api/* -> ${config.originDomain})`);
  console.log(`  Frontend bucket:         ${config.frontendBucketName}`);
  console.log("");
  console.log("  --- Backend compute (ECS Fargate + ALB) ---");
  console.log(`  Create compute:          ${config.createBackendCompute ? "si (imagen construida desde ../bodas-backend-core)" : "no (CREATE_BACKEND_COMPUTE=false)"}`);
  console.log(`  DB user:                 ${config.dbUsername || "<unset>"} (password en SSM /${config.appName}/backend/spring.datasource.password)`);
  console.log("=================================================\n");
}

function cacheEndpointPortPlaceholder(): string {
  return "6379";
}
