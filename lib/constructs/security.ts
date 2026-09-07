import * as ssm from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";

export interface SecurityProps {
  /**
   * Name of the SSM SecureString parameter holding the moderation webhook
   * secret (e.g. /bodas/backend/moderation-webhook).
   *
   * The parameter is NOT created by CDK: CloudFormation cannot create
   * SecureString parameters, so it is created once by CLI (always-alive
   * pattern, Phase 3) and only referenced here:
   *
   *   aws ssm put-parameter --name /bodas/backend/moderation-webhook \
   *     --value "$(openssl rand -base64 32)" --type SecureString
   */
  readonly webhookParameterName: string;
}

export class Security extends Construct {
  public readonly webhookParameter: ssm.IStringParameter;
  public readonly parameterName: string;
  public readonly parameterArn: string;

  constructor(scope: Construct, id: string, props: SecurityProps) {
    super(scope, id);

    this.webhookParameter = ssm.StringParameter.fromSecureStringParameterAttributes(
      this,
      "ModerationWebhookParameter",
      { parameterName: props.webhookParameterName },
    );

    this.parameterName = props.webhookParameterName;
    this.parameterArn = this.webhookParameter.parameterArn;
  }
}
