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
  public readonly replicationGroup: elasticache.CfnReplicationGroup;
  public readonly endpointAddress: string;
  public readonly endpointPort: string;

  constructor(scope: Construct, id: string, props: CacheProps) {
    super(scope, id);

    const subnetGroup = new elasticache.CfnSubnetGroup(this, "RedisSubnetGroup", {
      description: "Subredes privadas para el cluster de Redis",
      subnetIds: props.vpc.selectSubnets({ subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS }).subnetIds,
    });

    // Replication group (cluster mode disabled) instead of CfnCacheCluster:
    // CloudFormation returned an EMPTY `RedisEndpoint.Address` for the standalone
    // cache cluster (2026-10-10), which left the backend without REDIS_HOST.
    // PrimaryEndPoint.* resolves reliably and costs the same for one node.
    this.replicationGroup = new elasticache.CfnReplicationGroup(this, "BodasRedis", {
      replicationGroupId: props.clusterName,
      replicationGroupDescription: "Redis pub/sub for the bodas event feed",
      engine: "redis",
      cacheNodeType: props.nodeType,
      numCacheClusters: props.nodeCount,
      automaticFailoverEnabled: false,
      securityGroupIds: [props.securityGroup.securityGroupId],
      cacheSubnetGroupName: subnetGroup.ref,
    });

    this.replicationGroup.addDependency(subnetGroup);

    this.endpointAddress = this.replicationGroup.attrPrimaryEndPointAddress;
    this.endpointPort = this.replicationGroup.attrPrimaryEndPointPort;
  }
}
