import * as cdk from "aws-cdk-lib";

const DEFAULT_APP_NAME = "bodas";

export interface AppConfig {
  readonly stackName: string;
  readonly awsEnv: cdk.Environment;
  readonly appName: string;
  readonly devMode: boolean;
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
  readonly createBackendCompute: boolean;
  readonly dbUrl: string;
  readonly dbUsername: string;
  readonly hostedZoneId: string;
  readonly hostedZoneName: string;
  readonly siteDomain: string;
  readonly originDomain: string;
  readonly frontendBucketName: string;
  readonly cloudFrontPrefixListId: string;
  readonly originVerifySecret: string;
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

export function getAppConfig(): AppConfig {
  const account = readEnv("CDK_DEPLOY_ACCOUNT", process.env.CDK_DEFAULT_ACCOUNT);
  const region = readEnv("CDK_DEPLOY_REGION", process.env.CDK_DEFAULT_REGION ?? "us-east-1")!;
  const appName = readEnv("APP_NAME", DEFAULT_APP_NAME)!;
  const devMode = readBooleanEnv("DEV_MODE", true);
  const vpcMaxAzs = readNumberEnv("VPC_MAX_AZS", 2);
  const createBackendCompute = readBooleanEnv("CREATE_BACKEND_COMPUTE", true);
  const dbUrl = readEnv("DB_URL", "")!;
  const dbUsername = readEnv("DB_USERNAME", "")!;

  if (!account) {
    throw new Error(
      "CDK_DEPLOY_ACCOUNT or CDK_DEFAULT_ACCOUNT is required to build unique AWS resource names.",
    );
  }

  const hostedZoneId = readEnv("HOSTED_ZONE_ID", "")!;
  const hostedZoneName = readEnv("HOSTED_ZONE_NAME", "aws.pelsmi11.website")!;
  const originVerifySecret = readEnv("ORIGIN_VERIFY_SECRET", "")!;
  if (!hostedZoneId || !originVerifySecret) {
    throw new Error(
      "HOSTED_ZONE_ID and ORIGIN_VERIFY_SECRET are required (see .env.example, Phases 6-7).",
    );
  }

  if (createBackendCompute && (!dbUrl || !dbUsername)) {
    throw new Error(
      "DB_URL and DB_USERNAME are required when CREATE_BACKEND_COMPUTE is enabled (set CREATE_BACKEND_COMPUTE=false to skip ECS/ALB).",
    );
  }

  // Identity resources are owned by the persistent `BodasIdentityStack`
  // (spec 001-unified-auth-access). This ephemeral stack consumes its exports
  // via `Fn::ImportValue` — no Cognito create/import configuration lives here.
  const cfg: AppConfig = {
    stackName: readEnv("STACK_NAME", "BodasInfrastructureIacStack")!,
    awsEnv: {
      account,
      region,
    },
    appName,
    devMode,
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
      "https://bodas.aws.pelsmi11.website",
    ]),
    webhookParameterName: readEnv(
      "WEBHOOK_PARAMETER_NAME",
      `/${appName}/backend/moderation-webhook`,
    )!,
    createBackendCompute,
    dbUrl,
    dbUsername,
    hostedZoneId,
    hostedZoneName,
    siteDomain: `${readEnv("APP_SUBDOMAIN", "bodas")}.${hostedZoneName}`,
    originDomain: `${readEnv("ORIGIN_SUBDOMAIN", "origin")}.${hostedZoneName}`,
    frontendBucketName: readEnv("FRONTEND_BUCKET_NAME", `${appName}-frontend-${account}`)!,
    // com.amazonaws.global.cloudfront.origin-facing in us-east-1.
    cloudFrontPrefixListId: readEnv("CLOUDFRONT_PREFIX_LIST_ID", "pl-3b927c52")!,
    originVerifySecret,
  };

  return cfg;
}
