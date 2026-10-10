import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Cache } from "../lib/constructs/cache";

function build() {
  const stack = new cdk.Stack(new cdk.App(), "TestStack", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const vpc = new ec2.Vpc(stack, "Vpc", { maxAzs: 2, natGateways: 1 });
  const cache = new Cache(stack, "Cache", {
    vpc,
    securityGroup: new ec2.SecurityGroup(stack, "RedisSg", { vpc }),
    clusterName: "test-redis",
    nodeType: "cache.t4g.micro",
    nodeCount: 1,
  });
  return { stack, cache, template: Template.fromStack(stack) };
}

describe("Cache", () => {
  test("creates a single-node Redis replication group, not a standalone cache cluster", () => {
    const { template } = build();

    template.resourceCountIs("AWS::ElastiCache::CacheCluster", 0);
    template.hasResourceProperties("AWS::ElastiCache::ReplicationGroup", {
      ReplicationGroupId: "test-redis",
      Engine: "redis",
      CacheNodeType: "cache.t4g.micro",
      NumCacheClusters: 1,
      AutomaticFailoverEnabled: false,
    });
  });

  // RedisEndpoint.* of AWS::ElastiCache::CacheCluster resolved to "" in a real
  // deploy; consumers (backend REDIS_HOST/REDIS_PORT) must get the primary endpoint.
  test("exposes the primary endpoint attributes", () => {
    const { stack, cache } = build();
    const [groupId] = Object.keys(
      Template.fromStack(stack).findResources("AWS::ElastiCache::ReplicationGroup"),
    );

    expect(stack.resolve(cache.endpointAddress)).toEqual({
      "Fn::GetAtt": [groupId, "PrimaryEndPoint.Address"],
    });
    expect(stack.resolve(cache.endpointPort)).toEqual({
      "Fn::GetAtt": [groupId, "PrimaryEndPoint.Port"],
    });
  });
});
