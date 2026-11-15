import { describe, expect, test } from "@jest/globals";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { BodasEdgeStack } from "../lib/bodas-edge-stack";

const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const CACHING_OPTIMIZED = "658327ea-f89d-4fab-a63d-7e88639e58f6";

function build() {
  const stack = new BodasEdgeStack(new cdk.App(), "EdgeTest", {
    env: { account: "123456789012", region: "us-east-1" },
    hostedZoneId: "Z0TEST",
    hostedZoneName: "aws.example.com",
    siteDomain: "app.aws.example.com",
    originDomain: "origin.aws.example.com",
    frontendBucketName: "test-frontend",
    originVerifySecret: "test-secret",
  });
  return { stack, template: Template.fromStack(stack) };
}

function distributionConfig(template: Template): any {
  const [distribution] = Object.values(template.findResources("AWS::CloudFront::Distribution"));
  return (distribution as any).Properties.DistributionConfig;
}

describe("BodasEdgeStack", () => {
  test("is termination-protected (persistent stack)", () => {
    expect(build().stack.terminationProtection).toBe(true);
  });

  test("serves the site domain with DNS-validated certificates for site and origin", () => {
    const { template } = build();

    expect(distributionConfig(template).Aliases).toEqual(["app.aws.example.com"]);
    template.resourceCountIs("AWS::CertificateManager::Certificate", 2);
    for (const domain of ["app.aws.example.com", "origin.aws.example.com"]) {
      template.hasResourceProperties("AWS::CertificateManager::Certificate", {
        DomainName: domain,
        ValidationMethod: "DNS",
      });
    }
  });

  // customErrorResponses apply to every behavior: they would turn backend
  // 403/404 JSON errors under /api/* into index.html with status 200.
  test("does not use distribution-wide custom error responses", () => {
    expect(distributionConfig(build().template).CustomErrorResponses).toBeUndefined();
  });

  test("SPA fallback function is attached only to the default (S3) behavior", () => {
    const config = distributionConfig(build().template);

    expect(config.DefaultCacheBehavior.FunctionAssociations).toEqual([
      expect.objectContaining({ EventType: "viewer-request" }),
    ]);
    expect(config.DefaultCacheBehavior.CachePolicyId).toBe(CACHING_OPTIMIZED);
    expect(config.DefaultCacheBehavior.ViewerProtocolPolicy).toBe("redirect-to-https");
    expect(config.CacheBehaviors).toHaveLength(1);
    expect(config.CacheBehaviors[0].FunctionAssociations).toBeUndefined();
  });

  test("/api/* is uncached, accepts all methods and reaches the origin over HTTPS with the verify header", () => {
    const config = distributionConfig(build().template);
    const api = config.CacheBehaviors[0];
    const origin = config.Origins.find((o: any) => o.Id === api.TargetOriginId);

    expect(api.PathPattern).toBe("/api/*");
    expect(api.CachePolicyId).toBe(CACHING_DISABLED);
    expect(api.AllowedMethods).toEqual(
      expect.arrayContaining(["GET", "HEAD", "OPTIONS", "PUT", "PATCH", "POST", "DELETE"]),
    );
    expect(api.ViewerProtocolPolicy).toBe("redirect-to-https");
    expect(origin.DomainName).toBe("origin.aws.example.com");
    expect(origin.CustomOriginConfig.OriginProtocolPolicy).toBe("https-only");
    expect(origin.CustomOriginConfig.OriginReadTimeout).toBe(60);
    expect(origin.OriginCustomHeaders).toEqual([
      { HeaderName: "X-Origin-Verify", HeaderValue: "test-secret" },
    ]);
  });

  test("frontend bucket is private and only readable through CloudFront OAC", () => {
    const { template } = build();

    template.hasResourceProperties("AWS::S3::Bucket", {
      BucketName: "test-frontend",
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    template.resourcePropertiesCountIs("AWS::S3::Bucket", { WebsiteConfiguration: Match.anyValue() }, 0);
  });

  test("creates A and AAAA alias records for the site in the imported zone", () => {
    const { template } = build();

    for (const type of ["A", "AAAA"]) {
      template.hasResourceProperties("AWS::Route53::RecordSet", {
        Name: "app.aws.example.com.",
        Type: type,
        HostedZoneId: "Z0TEST",
        AliasTarget: Match.objectLike({ DNSName: Match.anyValue() }),
      });
    }
    template.resourceCountIs("AWS::Route53::HostedZone", 0);
  });

  test("publishes the stable webhook URL the SAM worker is configured with", () => {
    const outputs = build().template.toJSON().Outputs;

    expect(outputs.WebhookUrl.Value).toBe(
      "https://app.aws.example.com/api/v1/webhooks/moderation",
    );
    expect(outputs.SiteUrl.Value).toBe("https://app.aws.example.com");
  });

  test("exports what the ephemeral stack and the frontend deploy script consume", () => {
    const outputs = build().template.toJSON().Outputs;
    const exportNames = Object.values(outputs).map((o: any) => o.Export?.Name).filter(Boolean);

    expect(exportNames.sort()).toEqual([
      "BodasEdgeStack:DistributionId",
      "BodasEdgeStack:FrontendBucketName",
      "BodasEdgeStack:OriginCertificateArn",
    ]);
  });
});
