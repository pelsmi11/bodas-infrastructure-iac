import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

/**
 * Persistent identity stack.
 *
 * Owns the pre-existing Cognito User Pool and App Client, adopted via the gated
 * `cdk import` flow (T006). Both resources are modeled 1:1 from the T001
 * read-only inventory (specs/001-unified-auth-access/evidence/t001-cognito-inventory.md)
 * using L1 constructs so the import template matches the live configuration
 * exactly — no L2 defaults are introduced.
 *
 * Hard invariants (tasks.md T002):
 * - ONLY AWS::Cognito::UserPool and AWS::Cognito::UserPoolClient live here.
 * - Both resources: DeletionPolicy RETAIN + UpdateReplacePolicy RETAIN.
 * - Stack-level termination protection enabled.
 * - PreventUserExistenceErrors is NOT enabled in this phase (applied later by a
 *   BodasIdentityStack-only deployment, T009).
 * - No groups, users, memberships, Identity Pool, Hosted UI, or OAuth modeled.
 * - This stack is NEVER part of the ephemeral destroy cycle (T010).
 */

export class BodasIdentityStack extends cdk.Stack {
  public readonly userPool: cognito.CfnUserPool;
  public readonly userPoolClient: cognito.CfnUserPoolClient;
  public readonly userPoolId: string;
  public readonly userPoolClientId: string;
  public readonly issuerUri: string;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, { ...props, terminationProtection: true });

    // ---- User Pool (modeled 1:1 from T001 inventory) --------------------------
    this.userPool = new cognito.CfnUserPool(this, "BodasUserPool", {
      userPoolName: "bodas-user-pool",
      // Sign-in with email as the username
      usernameAttributes: ["email"],
      // Default UsernameConfiguration (CaseSensitive: false) — real value is
      // unconfigured, so the property is intentionally omitted.
      autoVerifiedAttributes: ["email"],
      mfaConfiguration: "OFF",
      policies: {
        passwordPolicy: {
          minimumLength: 8,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSymbols: true,
          temporaryPasswordValidityDays: 7,
        },
        signInPolicy: {
          allowedFirstAuthFactors: ["PASSWORD"],
        },
      },
      accountRecoverySetting: {
        recoveryMechanisms: [
          { priority: 1, name: "verified_phone_number" },
          { priority: 2, name: "verified_email" },
        ],
      },
      emailConfiguration: {
        // Cognito default email sender (no SES)
        emailSendingAccount: "COGNITO_DEFAULT",
      },
      verificationMessageTemplate: {
        // Confirmation by code; default provider message content is NOT
        // overridden here (custom messages are absent in the real resource).
        defaultEmailOption: "CONFIRM_WITH_CODE",
      },
      adminCreateUserConfig: {
        allowAdminCreateUserOnly: false,
        unusedAccountValidityDays: 7,
      },
      // Real DeletionProtection is INACTIVE — modeled explicitly (no change).
      deletionProtection: "INACTIVE",
      // Not set (null in the real resource): SmsConfiguration, DeviceConfiguration,
      // UserPoolAddOns, LambdaConfig, UsernameConfiguration.
    });
    this.userPool.cfnOptions.deletionPolicy = cdk.CfnDeletionPolicy.RETAIN;
    this.userPool.cfnOptions.updateReplacePolicy = cdk.CfnDeletionPolicy.RETAIN;

    // ---- App Client (modeled 1:1 from T001 inventory) ------------------------
    this.userPoolClient = new cognito.CfnUserPoolClient(this, "BodasAppClient", {
      userPoolId: this.userPool.ref,
      clientName: "bodas-app-client",
      // Public client — the live resource has NO client secret.
      generateSecret: false,
      explicitAuthFlows: [
        "ALLOW_USER_SRP_AUTH",
        "ALLOW_USER_PASSWORD_AUTH",
        "ALLOW_REFRESH_TOKEN_AUTH",
      ],
      supportedIdentityProviders: ["COGNITO"],
      // T009 (this deployment): flip user-existence-error protection ON.
      preventUserExistenceErrors: "ENABLED",
      // Real resource: refresh 30 (default unit = days); access/ID token validity
      // and TokenValidityUnits are unconfigured → intentionally omitted.
      refreshTokenValidity: 30,
      enableTokenRevocation: true,
      // OAuth / Hosted UI disabled in the real resource: no callback/logout URLs,
      // no OAuth flows/scopes, AllowedOAuthFlowsUserPoolClient=false. All OAuth
      // properties are intentionally omitted so CFN synthesizes the disabled state.
      // PreventUserExistenceErrors is intentionally NOT set in this phase
      // (applied later in the T009 BodasIdentityStack-only deployment).
    });
    this.userPoolClient.cfnOptions.deletionPolicy = cdk.CfnDeletionPolicy.RETAIN;
    this.userPoolClient.cfnOptions.updateReplacePolicy = cdk.CfnDeletionPolicy.RETAIN;

    // ---- Exports consumed by backend + frontend ------------------------------
    // Explicit, stable export names (stack-prefixed constants) so T008 consumes
    // them without Ref/GetAtt-derived export names. These exports are part of
    // the initial imported template; T008 only consumes them and must NOT add
    // or modify exports here.
    this.userPoolId = this.userPool.ref;
    this.userPoolClientId = this.userPoolClient.ref;
    this.issuerUri = `https://cognito-idp.${cdk.Stack.of(this).region}.amazonaws.com/${this.userPoolId}`;

    new cdk.CfnOutput(this, "CognitoUserPoolId", {
      value: this.userPoolId,
      description: "Cognito User Pool ID owned by the persistent identity stack",
      exportName: "BodasIdentityStack:CognitoUserPoolId",
    });
    new cdk.CfnOutput(this, "CognitoUserPoolClientId", {
      value: this.userPoolClientId,
      description: "Cognito App Client ID owned by the persistent identity stack",
      exportName: "BodasIdentityStack:CognitoUserPoolClientId",
    });
    new cdk.CfnOutput(this, "CognitoIssuerUri", {
      value: this.issuerUri,
      description: "Cognito issuer URI for backend JWT validation",
      exportName: "BodasIdentityStack:CognitoIssuerUri",
    });
  }
}
