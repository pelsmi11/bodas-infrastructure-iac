import * as iam from "aws-cdk-lib/aws-iam";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface BackendTaskRoleProps {
  readonly photosBucket: s3.IBucket;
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
    this.role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["s3:PutObject", "s3:GetObject"],
        resources: [props.photosBucket.arnForObjects("uploads/*")],
      }),
    );
  }
}
