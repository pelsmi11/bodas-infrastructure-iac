import * as path from "path";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export const ORIGIN_VERIFY_HEADER = "X-Origin-Verify";

export interface BodasEdgeStackProps extends cdk.StackProps {
  /** Pre-existing public zone (delegated from Cloudflare). Imported, never created. */
  readonly hostedZoneId: string;
  readonly hostedZoneName: string;
  /** Public site name, e.g. bodas.aws.pelsmi11.website (frontend at /, API at /api/*). */
  readonly siteDomain: string;
  /** Stable name CloudFront uses to reach the ephemeral ALB, e.g. origin.aws.pelsmi11.website. */
  readonly originDomain: string;
  readonly frontendBucketName: string;
  /** Shared secret CloudFront sends to the ALB; the ALB rejects requests without it. */
  readonly originVerifySecret: string;
}

/**
 * Persistent edge stack (Phases 6 + 7): frontend bucket, CloudFront, ACM
 * certificates and the site DNS record. Costs ~$0 idle, so it stays up while
 * the backend stack is created/destroyed per session. Termination-protected;
 * NEVER part of the ephemeral destroy cycle.
 *
 * The backend origin is referenced only by DNS name, so this stack has no
 * dependency on the ephemeral stack: when the backend is down, /api/* fails
 * with 502 and the SPA still loads.
 */
export class BodasEdgeStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: BodasEdgeStackProps) {
    super(scope, id, { ...props, terminationProtection: true });

    const zone = route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.hostedZoneName,
    });

    // CloudFront requires its certificate in us-east-1; the ALB one must be in
    // the ALB's region. Both are us-east-1 here.
    const siteCertificate = new acm.Certificate(this, "SiteCertificate", {
      domainName: props.siteDomain,
      validation: acm.CertificateValidation.fromDns(zone),
    });
    // Lives here (not in the ephemeral stack) so DNS validation happens once.
    const originCertificate = new acm.Certificate(this, "OriginCertificate", {
      domainName: props.originDomain,
      validation: acm.CertificateValidation.fromDns(zone),
    });

    const frontendBucket = new s3.Bucket(this, "FrontendBucket", {
      bucketName: props.frontendBucketName,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
    });

    const spaFallback = new cloudfront.Function(this, "SpaFallback", {
      code: cloudfront.FunctionCode.fromFile({
        filePath: path.join(__dirname, "edge/spa-fallback.js"),
      }),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: "Serve index.html for extensionless (React Router) paths",
    });

    const distribution = new cloudfront.Distribution(this, "Distribution", {
      comment: `bodas: ${props.siteDomain}`,
      domainNames: [props.siteDomain],
      certificate: siteCertificate,
      defaultRootObject: "index.html",
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(frontendBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [
          { function: spaFallback, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST },
        ],
      },
      additionalBehaviors: {
        "/api/*": {
          origin: new origins.HttpOrigin(props.originDomain, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
            // SSE heartbeat is 25 s; the 30 s default leaves no margin.
            readTimeout: cdk.Duration.seconds(60),
            customHeaders: { [ORIGIN_VERIFY_HEADER]: props.originVerifySecret },
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          // No caching and no compression (compression would buffer SSE events).
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          // Forwards Authorization, X-Webhook-Secret, query strings and cookies.
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });

    const alias = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
    new route53.ARecord(this, "SiteAliasA", { zone, recordName: props.siteDomain, target: alias });
    new route53.AaaaRecord(this, "SiteAliasAaaa", { zone, recordName: props.siteDomain, target: alias });

    new cdk.CfnOutput(this, "SiteUrl", { value: `https://${props.siteDomain}` });
    // Phase 8: value for the SAM worker's `WebhookUrl` parameter (samconfig.toml).
    // Stable across backend up/down cycles because it goes through CloudFront.
    new cdk.CfnOutput(this, "WebhookUrl", {
      value: `https://${props.siteDomain}/api/v1/webhooks/moderation`,
      description: "Moderation webhook for bodas-workers-serverless (WebhookUrl parameter)",
    });
    new cdk.CfnOutput(this, "OriginCertificateArn", {
      value: originCertificate.certificateArn,
      exportName: "BodasEdgeStack:OriginCertificateArn",
      description: "Certificate for the ephemeral ALB HTTPS listener",
    });
    new cdk.CfnOutput(this, "FrontendBucketName", {
      value: frontendBucket.bucketName,
      exportName: "BodasEdgeStack:FrontendBucketName",
    });
    new cdk.CfnOutput(this, "DistributionId", {
      value: distribution.distributionId,
      exportName: "BodasEdgeStack:DistributionId",
    });
  }
}
