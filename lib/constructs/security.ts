import * as cdk from "aws-cdk-lib";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";

export interface SecurityProps {
  readonly devMode: boolean;
  readonly secretName: string;
  readonly secretJsonKey: string;
}

export class Security extends Construct {
  public readonly webhookSecret: secretsmanager.Secret;
  public readonly secretArn: string;

  constructor(scope: Construct, id: string, props: SecurityProps) {
    super(scope, id);

    this.webhookSecret = new secretsmanager.Secret(this, "ModerationWebhookSecret", {
      secretName: props.secretName,
      description: "Secreto compartido para validar notificaciones de la Lambda de IA",
      removalPolicy: props.devMode ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: props.secretJsonKey,
      },
    });

    this.secretArn = this.webhookSecret.secretArn;
  }
}
