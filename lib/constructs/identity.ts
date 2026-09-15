import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";

/**
 * Reference-only identity construct.
 *
 * Since the persistent `BodasIdentityStack` imported the pre-existing Cognito
 * User Pool and App Client (tasks T006–T007, spec 001-unified-auth-access),
 * this construct no longer creates or imports identity resources. It only
 * consumes the persistent stack's explicit, stable exports via
 * `Fn::ImportValue` — a single reference mechanism.
 *
 * Export names (owned by `BodasIdentityStack`, must not change here):
 * - BodasIdentityStack:CognitoUserPoolId
 * - BodasIdentityStack:CognitoUserPoolClientId
 * - BodasIdentityStack:CognitoIssuerUri
 */
export interface IdentityProps {
  readonly userPoolIdExport: string;
  readonly userPoolClientIdExport: string;
  readonly issuerUriExport: string;
}

export class Identity extends Construct {
  public readonly userPoolId: string;
  public readonly userPoolClientId: string;
  public readonly issuerUri: string;

  constructor(scope: Construct, id: string, props: IdentityProps) {
    super(scope, id);

    this.userPoolId = cdk.Fn.importValue(props.userPoolIdExport);
    this.userPoolClientId = cdk.Fn.importValue(props.userPoolClientIdExport);
    this.issuerUri = cdk.Fn.importValue(props.issuerUriExport);
  }
}
