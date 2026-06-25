import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

export interface IdentityProps {
  readonly userPoolName: string;
  readonly userPoolClientName: string;
  readonly userPoolRemovalPolicy: cdk.RemovalPolicy;
  readonly userPoolClientDisableOAuth: boolean;
}

export class Identity extends Construct {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly userPoolId: string;
  public readonly userPoolClientId: string;
  public readonly issuerUri: string;

  constructor(scope: Construct, id: string, props: IdentityProps) {
    super(scope, id);

    this.userPool = new cognito.UserPool(this, "BodasUserPool", {
      userPoolName: props.userPoolName,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      removalPolicy: props.userPoolRemovalPolicy,
    });

    this.userPoolClient = this.userPool.addClient("BodasAppClient", {
      userPoolClientName: props.userPoolClientName,
      generateSecret: false,
      disableOAuth: props.userPoolClientDisableOAuth,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
    });

    this.userPoolId = this.userPool.userPoolId;
    this.userPoolClientId = this.userPoolClient.userPoolClientId;
    this.issuerUri = `https://cognito-idp.${cdk.Stack.of(this).region}.amazonaws.com/${this.userPool.userPoolId}`;
  }
}
