import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";

export interface SsmTunnelProps {
  readonly vpc: ec2.Vpc;
  readonly instanceType: string;
}

export class SsmTunnel extends Construct {
  public readonly host: ec2.Instance | undefined;
  public readonly instanceId: string;

  constructor(scope: Construct, id: string, props: SsmTunnelProps) {
    super(scope, id);

    const securityGroup = new ec2.SecurityGroup(this, "SsmTunnelHostSecurityGroup", {
      vpc: props.vpc,
      description: "Host privado para tuneles SSM hacia recursos internos",
      allowAllOutbound: true,
    });

    const role = new iam.Role(this, "SsmTunnelHostRole", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"),
      ],
    });

    this.host = new ec2.Instance(this, "SsmTunnelHost", {
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      instanceType: new ec2.InstanceType(props.instanceType),
      machineImage: ec2.MachineImage.latestAmazonLinux2023({
        cpuType: ec2.AmazonLinuxCpuType.ARM_64,
      }),
      securityGroup,
      role,
      requireImdsv2: true,
    });

    this.instanceId = this.host.instanceId;
  }
}
