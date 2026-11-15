import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { Networking } from "../lib/constructs/networking";

function build() {
  const stack = new cdk.Stack(new cdk.App(), "TestStack", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const networking = new Networking(stack, "Networking", {
    natGateways: 1,
    availabilityZones: ["us-east-1a", "us-east-1b"],
    cloudFrontPrefixListId: "pl-test1234",
  });
  return { stack, networking, template: Template.fromStack(stack) };
}

function ingressOf(stack: cdk.Stack, template: Template, group: cdk.aws_ec2.SecurityGroup): any[] {
  const logicalId = stack.getLogicalId(group.node.defaultChild as cdk.CfnElement);
  const inline = template.toJSON().Resources[logicalId].Properties.SecurityGroupIngress ?? [];
  const standalone = Object.values(template.findResources("AWS::EC2::SecurityGroupIngress"))
    .map((r: any) => r.Properties)
    .filter((p: any) => JSON.stringify(p.GroupId).includes(logicalId));
  return [...inline, ...standalone];
}

describe("Networking security groups", () => {
  test("ALB accepts only HTTPS 443 from the CloudFront prefix list", () => {
    const { stack, networking, template } = build();
    const rules = ingressOf(stack, template, networking.albSecurityGroup);

    // One rule only: the prefix list weighs ~55 of the 60 rules allowed per group.
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({
      IpProtocol: "tcp",
      FromPort: 443,
      ToPort: 443,
      SourcePrefixListId: "pl-test1234",
    });
  });

  test("ALB is not open to the internet", () => {
    const { stack, networking, template } = build();
    const json = JSON.stringify(ingressOf(stack, template, networking.albSecurityGroup));

    expect(json).not.toContain("0.0.0.0/0");
    expect(json).not.toContain("::/0");
  });

  test("Fargate only accepts 8080 from the ALB, Redis only 6379 from Fargate", () => {
    const { stack, networking, template } = build();
    const fargate = ingressOf(stack, template, networking.fargateSecurityGroup);
    const redis = ingressOf(stack, template, networking.redisSecurityGroup);

    expect(fargate).toHaveLength(1);
    expect(fargate[0]).toMatchObject({ FromPort: 8080, ToPort: 8080 });
    expect(JSON.stringify(fargate[0].SourceSecurityGroupId)).toContain(
      stack.getLogicalId(networking.albSecurityGroup.node.defaultChild as cdk.CfnElement),
    );
    expect(redis).toHaveLength(1);
    expect(redis[0]).toMatchObject({ FromPort: 6379, ToPort: 6379 });
  });
});
