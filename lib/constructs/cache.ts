import * as elasticache from "aws-cdk-lib/aws-elasticache";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Construct } from "constructs";

export interface CacheProps {
  readonly vpc: ec2.Vpc;
  readonly securityGroup: ec2.SecurityGroup;
  readonly clusterName: string;
  readonly nodeType: string;
  readonly nodeCount: number;
}

export class Cache extends Construct {
  public readonly cluster: elasticache.CfnCacheCluster;
  public readonly endpointAddress: string;
  public readonly endpointPort: string;

  constructor(scope: Construct, id: string, props: CacheProps) {
    super(scope, id);

    const subnetGroup = new elasticache.CfnSubnetGroup(this, "RedisSubnetGroup", {
      description: "Subredes privadas para el cluster de Redis",
      subnetIds: props.vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnetIds,
    });

    this.cluster = new elasticache.CfnCacheCluster(this, "BodasRedisCluster", {
      engine: "redis",
      cacheNodeType: props.nodeType,
      numCacheNodes: props.nodeCount,
      clusterName: props.clusterName,
      vpcSecurityGroupIds: [props.securityGroup.securityGroupId],
      cacheSubnetGroupName: subnetGroup.ref,
    });

    this.cluster.addDependency(subnetGroup);

    this.endpointAddress = this.cluster.attrRedisEndpointAddress;
    this.endpointPort = this.cluster.attrRedisEndpointPort;
  }
}
