import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Construct } from "constructs";

export interface NetworkingProps {
  readonly natGateways: number;
  readonly availabilityZones: string[];
  /** AWS-managed prefix list com.amazonaws.global.cloudfront.origin-facing (region-specific id). */
  readonly cloudFrontPrefixListId: string;
}

export class Networking extends Construct {
  public readonly vpc: ec2.Vpc;
  public readonly albSecurityGroup: ec2.SecurityGroup;
  public readonly fargateSecurityGroup: ec2.SecurityGroup;
  public readonly redisSecurityGroup: ec2.SecurityGroup;
  public readonly natEips: string[];

  constructor(scope: Construct, id: string, props: NetworkingProps) {
    super(scope, id);

    const eipAllocations: ec2.CfnEIP[] = [];
    for (let i = 0; i < props.natGateways; i++) {
      eipAllocations.push(
        new ec2.CfnEIP(this, `NatEipAllocation${i + 1}`, {
          domain: "vpc",
        }),
      );
    }

    this.vpc = new ec2.Vpc(this, "BodasVpc", {
      natGatewayProvider: ec2.NatProvider.gateway({
        eipAllocationIds: eipAllocations.map((eip) => eip.attrAllocationId),
      }),
      natGateways: props.natGateways,
      availabilityZones: props.availabilityZones,
    });

    this.natEips = eipAllocations.map((eip) => eip.ref);

    this.albSecurityGroup = new ec2.SecurityGroup(this, "AlbSecurityGroup", {
      vpc: this.vpc,
      description: "ALB: solo HTTPS 443 desde CloudFront",
      allowAllOutbound: true,
    });
    // Single rule on purpose: the CloudFront prefix list weighs ~55 of the 60
    // rules allowed per security group, so it only fits for one port.
    this.albSecurityGroup.addIngressRule(
      ec2.Peer.prefixList(props.cloudFrontPrefixListId),
      ec2.Port.tcp(443),
      "HTTPS solo desde CloudFront (origin-facing)",
    );

    this.fargateSecurityGroup = new ec2.SecurityGroup(this, "FargateSecurityGroup", {
      vpc: this.vpc,
      description: "ECS Fargate: permite 8080 solo desde ALB",
      allowAllOutbound: true,
    });
    this.fargateSecurityGroup.addIngressRule(
      this.albSecurityGroup,
      ec2.Port.tcp(8080),
      "8080 desde ALB",
    );

    this.redisSecurityGroup = new ec2.SecurityGroup(this, "RedisSecurityGroup", {
      vpc: this.vpc,
      description: "ElastiCache: permite 6379 solo desde Fargate",
      allowAllOutbound: false,
    });
    this.redisSecurityGroup.addIngressRule(
      this.fargateSecurityGroup,
      ec2.Port.tcp(6379),
      "6379 desde Fargate",
    );
  }
}
