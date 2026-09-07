import * as cdk from "aws-cdk-lib";

const DEFAULT_APP_NAME = "bodas";

export interface AppConfig {
  readonly stackName: string;
  readonly awsEnv: cdk.Environment;
  readonly appName: string;
  readonly devMode: boolean;
  readonly createCognito: boolean;
  readonly createCognitoClient: boolean;
  readonly cognitoUserPoolId: string;
  readonly cognitoUserPoolClientId: string;
  readonly userPoolName: string;
  readonly userPoolClientName: string;
  readonly userPoolRemovalPolicy: cdk.RemovalPolicy;
  readonly userPoolClientDisableOAuth: boolean;
  readonly vpcMaxAzs: number;
  readonly vpcNatGateways: number;
  readonly vpcAvailabilityZones: string[];
  readonly redisClusterName: string;
  readonly redisNodeType: string;
  readonly redisNodeCount: number;
  readonly createSsmTunnelHost: boolean;
  readonly ssmTunnelHostInstanceType: string;
  readonly createPhotosBucket: boolean;
  readonly photosBucketName: string;
  readonly corsAllowedOrigins: string[];
  readonly webhookParameterName: string;
}

function readEnv(name: string, fallback?: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : fallback;
}

function readBooleanEnv(name: string, fallback: boolean): boolean {
  const value = readEnv(name);
  if (!value) {
    return fallback;
  }

  return ["1", "true", "yes", "y"].includes(value.toLowerCase());
}

function readNumberEnv(name: string, fallback: number): number {
  const value = readEnv(name);
  if (!value) {
    return fallback;
  }

  const parsedValue = Number(value);
  if (!Number.isInteger(parsedValue) || parsedValue < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }

  return parsedValue;
}

function readCsvEnv(name: string, fallback: string[]): string[] {
  const value = readEnv(name);
  if (!value) {
    return fallback;
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function buildDefaultAvailabilityZones(region: string, maxAzs: number): string[] {
  return Array.from({ length: maxAzs }, (_, index) => {
    const suffix = String.fromCharCode("a".charCodeAt(0) + index);
    return `${region}${suffix}`;
  });
}

function readRemovalPolicyEnv(name: string, fallback: cdk.RemovalPolicy): cdk.RemovalPolicy {
  const value = readEnv(name);
  if (!value) {
    return fallback;
  }

  switch (value.toUpperCase()) {
    case "DESTROY":
      return cdk.RemovalPolicy.DESTROY;
    case "RETAIN":
      return cdk.RemovalPolicy.RETAIN;
    case "SNAPSHOT":
      return cdk.RemovalPolicy.SNAPSHOT;
    default:
      throw new Error(`${name} must be one of: DESTROY, RETAIN, SNAPSHOT`);
  }
}

export function getAppConfig(): AppConfig {
  const account = readEnv("CDK_DEPLOY_ACCOUNT", process.env.CDK_DEFAULT_ACCOUNT);
  const region = readEnv("CDK_DEPLOY_REGION", process.env.CDK_DEFAULT_REGION ?? "us-east-1")!;
  const appName = readEnv("APP_NAME", DEFAULT_APP_NAME)!;
  const devMode = readBooleanEnv("DEV_MODE", true);
  const vpcMaxAzs = readNumberEnv("VPC_MAX_AZS", 2);

  if (!account) {
    throw new Error(
      "CDK_DEPLOY_ACCOUNT or CDK_DEFAULT_ACCOUNT is required to build unique AWS resource names.",
    );
  }

  // Always-alive pattern (Phase 3): the pool and its app client share RETAIN
  // while independent create/import flags support bootstrapping either one.
  const userPoolRemovalPolicy = readRemovalPolicyEnv(
    "COGNITO_USER_POOL_REMOVAL_POLICY",
    cdk.RemovalPolicy.RETAIN,
  );

  const createCognito = readBooleanEnv("CREATE_COGNITO", true);
  const createCognitoClient = readBooleanEnv("CREATE_COGNITO_CLIENT", createCognito);
  const cognitoUserPoolId = readEnv("COGNITO_USER_POOL_ID", "")!;
  const cognitoUserPoolClientId = readEnv("COGNITO_USER_POOL_CLIENT_ID", "")!;

  if (!createCognito && !cognitoUserPoolId) {
    throw new Error(
      "COGNITO_USER_POOL_ID is required when CREATE_COGNITO=false (copy it from the CfnOutputs of the first deploy).",
    );
  }
  if (!createCognitoClient && !cognitoUserPoolClientId) {
    throw new Error(
      "COGNITO_USER_POOL_CLIENT_ID is required when CREATE_COGNITO_CLIENT=false (copy it from the CfnOutputs of the client deploy).",
    );
  }
  if (createCognito && !createCognitoClient) {
    throw new Error(
      "CREATE_COGNITO_CLIENT must be true when CREATE_COGNITO=true because an imported client cannot belong to a newly created pool.",
    );
  }

  const cfg: AppConfig = {
    stackName: readEnv("STACK_NAME", "BodasInfrastructureIacStack")!,
    awsEnv: {
      account,
      region,
    },
    appName,
    devMode,
    createCognito,
    createCognitoClient,
    cognitoUserPoolId,
    cognitoUserPoolClientId,
    userPoolName: readEnv("COGNITO_USER_POOL_NAME", `${appName}-user-pool`)!,
    userPoolClientName: readEnv("COGNITO_USER_POOL_CLIENT_NAME", `${appName}-app-client`)!,
    userPoolRemovalPolicy,
    userPoolClientDisableOAuth: readBooleanEnv("COGNITO_USER_POOL_CLIENT_DISABLE_OAUTH", true),
    vpcMaxAzs,
    vpcNatGateways: readNumberEnv("VPC_NAT_GATEWAYS", 1),
    vpcAvailabilityZones: readCsvEnv(
      "VPC_AVAILABILITY_ZONES",
      buildDefaultAvailabilityZones(region, vpcMaxAzs),
    ).slice(0, vpcMaxAzs),
    redisClusterName: readEnv("REDIS_CLUSTER_NAME", `${appName}-pubsub-redis`)!,
    redisNodeType: readEnv("REDIS_NODE_TYPE", "cache.t4g.micro")!,
    redisNodeCount: readNumberEnv("REDIS_NODE_COUNT", 1),
    createSsmTunnelHost: readBooleanEnv("CREATE_SSM_TUNNEL_HOST", devMode),
    ssmTunnelHostInstanceType: readEnv("SSM_TUNNEL_HOST_INSTANCE_TYPE", "t4g.nano")!,
    createPhotosBucket: readBooleanEnv("CREATE_PHOTOS_BUCKET", true),
    photosBucketName: readEnv("PHOTOS_BUCKET_NAME", `${appName}-fotos-storage-${account}`)!,
    corsAllowedOrigins: readCsvEnv("PHOTOS_BUCKET_CORS_ALLOWED_ORIGINS", [
      "http://localhost:5173",
      "https://bodas.pelsmi.website",
    ]),
    webhookParameterName: readEnv(
      "WEBHOOK_PARAMETER_NAME",
      `/${appName}/backend/moderation-webhook`,
    )!,
  };

  return cfg;
}
