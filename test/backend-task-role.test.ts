import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import * as s3 from "aws-cdk-lib/aws-s3";
import { BackendTaskRole } from "../lib/constructs/backend-task-role";

function synth(parameterPath = "/bodas/backend"): Template {
  const stack = new cdk.Stack(new cdk.App(), "TestStack", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const photosBucket = s3.Bucket.fromBucketName(stack, "Photos", "test-photos");
  new BackendTaskRole(stack, "BackendTaskRole", { photosBucket, parameterPath, userPoolId: "us-east-1_POOL" });
  return Template.fromStack(stack);
}

function statements(template: Template): any[] {
  return Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
    (p: any) => p.Properties.PolicyDocument.Statement,
  );
}

function statementFor(template: Template, prefix: string): any {
  const matches = statements(template).filter((s) =>
    [s.Action].flat().every((a: string) => a.startsWith(prefix)),
  );
  expect(matches).toHaveLength(1);
  return matches[0];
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

  test("has exactly the S3, SSM and Cognito statements", () => {
    expect(statements(synth())).toHaveLength(3);
  });

  test("manages group membership only in the app user pool", () => {
    const cognito = statementFor(synth(), "cognito-idp:");

    expect(cognito.Action).toEqual([
      "cognito-idp:ListUsers",
      "cognito-idp:ListUsersInGroup",
      "cognito-idp:AdminAddUserToGroup",
      "cognito-idp:AdminRemoveUserFromGroup",
    ]);
    expect(JSON.stringify(cognito.Resource)).toContain(":userpool/us-east-1_POOL");
  });

  test("allows PUT/GET only under uploads/ and thumbnails/", () => {
    const s3Statement = statementFor(synth(), "s3:");
    const resources = JSON.stringify(s3Statement.Resource);

    expect(s3Statement.Effect).toBe("Allow");
    expect(s3Statement.Action).toEqual(["s3:PutObject", "s3:GetObject"]);
    expect(s3Statement.Resource).toHaveLength(2);
    expect(resources).toContain(":s3:::test-photos/uploads/*");
    expect(resources).toContain(":s3:::test-photos/thumbnails/*");
  });

  test("reads SSM parameters only under the backend path", () => {
    const ssmStatement = statementFor(synth(), "ssm:");

    expect(ssmStatement.Effect).toBe("Allow");
    expect(ssmStatement.Action).toEqual(["ssm:GetParametersByPath", "ssm:GetParameter"]);
    expect(ssmStatement.Resource).toEqual([
      { "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, ":ssm:us-east-1:123456789012:parameter/bodas/backend"]] },
      { "Fn::Join": ["", ["arn:", { Ref: "AWS::Partition" }, ":ssm:us-east-1:123456789012:parameter/bodas/backend/*"]] },
    ]);
  });

  test("normalizes leading/trailing slashes in the parameter path", () => {
    const json = JSON.stringify(statementFor(synth("/bodas/backend/"), "ssm:").Resource);

    expect(json).toContain(":parameter/bodas/backend\"");
    expect(json).toContain(":parameter/bodas/backend/*\"");
    expect(json).not.toContain("//");
  });

  test("grants no delete, write or wildcard actions", () => {
    const json = JSON.stringify(synth().toJSON());

    for (const forbidden of ["s3:DeleteObject", '"s3:*"', '"ssm:*"', "ssm:PutParameter", "kms:"]) {
      expect(json).not.toContain(forbidden);
    }
  });
});
