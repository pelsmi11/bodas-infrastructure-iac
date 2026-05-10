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
