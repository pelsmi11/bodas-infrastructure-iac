import * as cdk from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export interface StorageProps {
  readonly devMode: boolean;
  readonly createBucket: boolean;
  readonly bucketName: string;
  readonly corsAllowedOrigins: string[];
}

export class Storage extends Construct {
  public readonly photosBucket: s3.IBucket;
  public readonly bucketName: string;

  constructor(scope: Construct, id: string, props: StorageProps) {
    super(scope, id);

    if (props.createBucket) {
      this.photosBucket = new s3.Bucket(this, "BodasPhotosBucket", {
        bucketName: props.bucketName,
        versioned: true,
        encryption: s3.BucketEncryption.S3_MANAGED,
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        enforceSSL: true,
        removalPolicy: props.devMode ? cdk.RemovalPolicy.DESTROY : cdk.RemovalPolicy.RETAIN,
        autoDeleteObjects: props.devMode,
        eventBridgeEnabled: true,
        cors: [
          {
            allowedMethods: [
              s3.HttpMethods.GET,
              s3.HttpMethods.PUT,
              s3.HttpMethods.POST,
            ],
            allowedOrigins: props.corsAllowedOrigins,
            allowedHeaders: ["*"],
            exposedHeaders: ["ETag"],
            maxAge: 3000,
          },
        ],
      });
    } else {
      this.photosBucket = s3.Bucket.fromBucketName(this, "BodasPhotosBucket", props.bucketName);
    }

    this.bucketName = this.photosBucket.bucketName;
  }
}
