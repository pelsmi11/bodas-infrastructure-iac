import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface BackendTaskRoleProps {
  readonly photosBucket: s3.IBucket;
  /** SSM path the backend imports at startup, e.g. "/bodas/backend". */
  readonly parameterPath: string;
  /** Cognito pool whose ADMIN group the admin panel manages. */
  readonly userPoolId: string;
}

/**
 * ECS task role for the Spring Boot backend (consumed by the Phase 5 task definition).
 * Presigned URLs carry the signer's permissions, so the role must allow what the
 * guests' browsers do with them.
 */
export class BackendTaskRole extends Construct {
  public readonly role: iam.Role;

  constructor(scope: Construct, id: string, props: BackendTaskRoleProps) {
    super(scope, id);

    this.role = new iam.Role(this, "Role", {
      assumedBy: new iam.ServicePrincipal("ecs-tasks.amazonaws.com"),
      description: "Runtime role of the bodas backend Fargate task",
    });

    // PutObject: presigned PUT (PhotoService). GetObject: presigned GET
    // (PhotoReadUrlService) and HeadObject (S3PhotoValidator). Keys come from
    // PhotoKeyFactory.buildUploadKey -> uploads/{token}/{guest}/{file}.
    // thumbnails/*: PhotoThumbnailService reads the original (above) and writes
    // the display JPEG there; the wall's presigned GET then reads it back.
    this.role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:PutObject", "s3:GetObject"],
        resources: [
          props.photosBucket.arnForObjects("uploads/*"),
          props.photosBucket.arnForObjects("thumbnails/*"),
        ],
      }),
    );

    // spring.config.import: aws-parameterstore:<path>/ reads the whole path
    // (webhook secret + spring.datasource.password). GetParametersByPath is
    // authorized against the path ARN itself, GetParameter against each child.
    // No kms:Decrypt: SecureStrings use the AWS-managed aws/ssm key.
    const path = props.parameterPath.replace(/^\/+|\/+$/g, "");
    const stack = cdk.Stack.of(this);
    this.role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParametersByPath", "ssm:GetParameter"],
        resources: [
          stack.formatArn({ service: "ssm", resource: "parameter", resourceName: path }),
          stack.formatArn({ service: "ssm", resource: "parameter", resourceName: `${path}/*` }),
        ],
      }),
    );

    // AdminMemberService: list, add and remove members of the ADMIN group.
    this.role.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          "cognito-idp:ListUsers",
          "cognito-idp:ListUsersInGroup",
          "cognito-idp:AdminAddUserToGroup",
          "cognito-idp:AdminRemoveUserFromGroup",
        ],
        resources: [
          stack.formatArn({ service: "cognito-idp", resource: "userpool", resourceName: props.userPoolId }),
        ],
      }),
    );
  }
}
