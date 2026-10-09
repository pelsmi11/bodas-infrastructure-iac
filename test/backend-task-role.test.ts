import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import * as s3 from "aws-cdk-lib/aws-s3";
import { BackendTaskRole } from "../lib/constructs/backend-task-role";

function synth(): Template {
  const stack = new cdk.Stack(new cdk.App(), "TestStack");
  const photosBucket = s3.Bucket.fromBucketName(stack, "Photos", "test-photos");
  new BackendTaskRole(stack, "BackendTaskRole", { photosBucket });
  return Template.fromStack(stack);
}

describe("BackendTaskRole", () => {
  test("is assumable only by ECS tasks", () => {
    synth().hasResourceProperties("AWS::IAM::Role", {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: "sts:AssumeRole",
            Principal: { Service: "ecs-tasks.amazonaws.com" },
          }),
        ],
      },
    });
  });

  test("allows presigned PUT/GET only under uploads/", () => {
    const policies = synth().findResources("AWS::IAM::Policy");
    const statements = Object.values(policies).flatMap(
      (p: any) => p.Properties.PolicyDocument.Statement,
    );

    expect(statements).toHaveLength(1);
    expect(statements[0].Effect).toBe("Allow");
    expect(statements[0].Action).toEqual(["s3:PutObject", "s3:GetObject"]);
    expect(JSON.stringify(statements[0].Resource)).toContain(":s3:::test-photos/uploads/*");
  });

  test("grants no delete or wildcard S3 actions", () => {
    const json = JSON.stringify(synth().toJSON());

    expect(json).not.toContain("s3:DeleteObject");
    expect(json).not.toContain('"s3:*"');
  });
});
