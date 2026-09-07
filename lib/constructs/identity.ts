import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

export interface IdentityProps {
  /**
   * true  = create the User Pool (first-ever deploy).
   * false = import an existing pool by ID.
   */
  readonly createUserPool: boolean;
  /** Creates or imports the App Client independently from the User Pool. */
  readonly createUserPoolClient: boolean;
  /** Required when createUserPool=false. */
  readonly userPoolId?: string;
  /** Required when createUserPoolClient=false. */
  readonly userPoolClientId?: string;
  readonly userPoolName: string;
  readonly userPoolClientName: string;
  /** Only used when createUserPool=true. Applied to both the pool and client.
   *  Must stay RETAIN so that flipping to import mode orphans both resources. */
  readonly userPoolRemovalPolicy: cdk.RemovalPolicy;
  readonly userPoolClientDisableOAuth: boolean;
}

export class Identity extends Construct {
  public readonly userPool: cognito.IUserPool;
  public readonly userPoolClient: cognito.IUserPoolClient;
  public readonly userPoolId: string;
  public readonly userPoolClientId: string;
  public readonly issuerUri: string;

  constructor(scope: Construct, id: string, props: IdentityProps) {
    super(scope, id);

    let pool: cognito.IUserPool;
    if (props.createUserPool) {
      pool = new cognito.UserPool(this, "BodasUserPool", {
        userPoolName: props.userPoolName,
        selfSignUpEnabled: true,
        signInAliases: { email: true },
        autoVerify: { email: true },
        removalPolicy: props.userPoolRemovalPolicy,
      });
    } else {
      if (!props.userPoolId) {
        throw new Error(
          "COGNITO_USER_POOL_ID is required when CREATE_COGNITO=false (import mode).",
        );
      }
      pool = cognito.UserPool.fromUserPoolId(this, "BodasUserPool", props.userPoolId);
    }

    let client: cognito.IUserPoolClient;
    if (props.createUserPoolClient) {
      const createdClient = pool.addClient("BodasAppClient", {
        userPoolClientName: props.userPoolClientName,
        generateSecret: false,
        disableOAuth: props.userPoolClientDisableOAuth,
        authFlows: {
          userSrp: true,
          userPassword: true,
        },
      });
      createdClient.applyRemovalPolicy(props.userPoolRemovalPolicy);
      client = createdClient;
    } else {
      if (!props.userPoolClientId) {
        throw new Error(
          "COGNITO_USER_POOL_CLIENT_ID is required when CREATE_COGNITO_CLIENT=false (import mode).",
        );
      }
      client = cognito.UserPoolClient.fromUserPoolClientId(
        this,
        "BodasAppClient",
        props.userPoolClientId,
      );
    }

    this.userPool = pool;
    this.userPoolClient = client;
    this.userPoolId = pool.userPoolId;
    this.userPoolClientId = client.userPoolClientId;
    this.issuerUri = `https://cognito-idp.${cdk.Stack.of(this).region}.amazonaws.com/${this.userPoolId}`;
  }
}
