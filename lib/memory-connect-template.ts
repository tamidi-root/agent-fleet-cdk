//-- The CloudFormation template a tenant runs in its own AWS account to connect its memory storage (monorepo
//-- design/memory-settings-plan.md). Opened through a quick-create link from the console; its custom resource
//-- reports the role and bucket back through SNS. The role matches the monorepo's
//-- apps/backend/src/helpers/memory-policies.ts: keep the two in step, and bump the version when this changes.
export const MEMORY_TEMPLATE_VERSION = "1"
export const MEMORY_TEMPLATE_KEY = `agent-memory-v${MEMORY_TEMPLATE_VERSION}.json`

//-- the backend tags every session with the agent's id; the role only opens that agent's folder
const AGENT_FOLDER = "/memory/${aws:PrincipalTag/agent-id}/*"
const AGENT_PREFIX = "memory/${aws:PrincipalTag/agent-id}/*"

export interface MemoryConnectTemplateProps {
  brokerRoleArn: string //-- the platform role tenants trust, with their ExternalId
  topicArn: string //-- where the custom resource reports
}

const bucketArn = (suffix = "") => ({ "Fn::Join": ["", ["arn:aws:s3:::", { Ref: "BucketName" }, suffix]] })

export function memoryConnectTemplate({ brokerRoleArn, topicArn }: MemoryConnectTemplateProps) {
  return {
    AWSTemplateFormatVersion: "2010-09-09",
    Description: "Agent memory storage: a role (and optionally a bucket) agents use through short-lived, per-agent sessions",
    Parameters: {
      ExternalId: { Type: "String", Description: "Your company's ExternalId; the trusted role must present it", MinLength: 8 },
      ConnectToken: { Type: "String", NoEcho: true, Description: "One-time setup token from the console" },
      BucketName: { Type: "String", Description: "Bucket for agent memory", AllowedPattern: "^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$" },
      CreateBucket: { Type: "String", AllowedValues: ["true", "false"], Default: "true", Description: "Create the bucket (true) or use an existing one (false)" },
      KmsKeyArn: { Type: "String", Default: "", Description: "Optional KMS key ARN for encryption" },
    },
    Conditions: {
      CreateBucket: { "Fn::Equals": [{ Ref: "CreateBucket" }, "true"] },
      HasKmsKey: { "Fn::Not": [{ "Fn::Equals": [{ Ref: "KmsKeyArn" }, ""] }] },
    },
    Resources: {
      MemoryBucket: {
        Type: "AWS::S3::Bucket",
        Condition: "CreateBucket",
        //-- memory outlives the stack: deleting the stack disconnects it, the data stays
        DeletionPolicy: "Retain",
        UpdateReplacePolicy: "Retain",
        Properties: {
          BucketName: { Ref: "BucketName" },
          VersioningConfiguration: { Status: "Enabled" },
          BucketEncryption: {
            ServerSideEncryptionConfiguration: [
              {
                ServerSideEncryptionByDefault: {
                  "Fn::If": ["HasKmsKey", { SSEAlgorithm: "aws:kms", KMSMasterKeyID: { Ref: "KmsKeyArn" } }, { SSEAlgorithm: "AES256" }],
                },
                BucketKeyEnabled: { "Fn::If": ["HasKmsKey", true, false] },
              },
            ],
          },
          PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
          OwnershipControls: { Rules: [{ ObjectOwnership: "BucketOwnerEnforced" }] },
          LifecycleConfiguration: {
            Rules: [
              {
                Id: "old-versions",
                Status: "Enabled",
                NoncurrentVersionExpiration: { NoncurrentDays: 30 },
                AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
              },
            ],
          },
        },
      },
      MemoryRole: {
        Type: "AWS::IAM::Role",
        Properties: {
          Description: "Agent memory: each session reads and writes only memory/<its agent-id>/, nothing is deleted",
          MaxSessionDuration: 3600,
          AssumeRolePolicyDocument: {
            Version: "2012-10-17",
            Statement: [
              {
                Sid: "AgentMemoryBroker",
                Effect: "Allow",
                Principal: { AWS: brokerRoleArn },
                Action: "sts:AssumeRole",
                Condition: { StringEquals: { "sts:ExternalId": { Ref: "ExternalId" } } },
              },
              { Sid: "AgentMemorySessionTags", Effect: "Allow", Principal: { AWS: brokerRoleArn }, Action: "sts:TagSession" },
            ],
          },
          Policies: [
            {
              PolicyName: "agent-memory",
              PolicyDocument: {
                Version: "2012-10-17",
                Statement: [
                  { Sid: "OwnMemory", Effect: "Allow", Action: ["s3:GetObject", "s3:PutObject"], Resource: bucketArn(AGENT_FOLDER) },
                  {
                    Sid: "ListOwnMemory",
                    Effect: "Allow",
                    Action: "s3:ListBucket",
                    Resource: bucketArn(),
                    Condition: { StringLike: { "s3:prefix": AGENT_PREFIX } },
                  },
                  { Sid: "CheckBucket", Effect: "Allow", Action: ["s3:GetBucketVersioning"], Resource: bucketArn() },
                  {
                    "Fn::If": [
                      "HasKmsKey",
                      { Sid: "MemoryKey", Effect: "Allow", Action: ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"], Resource: { Ref: "KmsKeyArn" } },
                      { Ref: "AWS::NoValue" },
                    ],
                  },
                ],
              },
            },
          ],
        },
      },
      //-- reports the role and bucket; the platform runs the access test before it answers
      Connect: {
        Type: "Custom::AgentMemoryConnect",
        Properties: {
          ServiceToken: topicArn,
          TemplateVersion: MEMORY_TEMPLATE_VERSION,
          ConnectToken: { Ref: "ConnectToken" },
          ExternalId: { Ref: "ExternalId" },
          RoleArn: { "Fn::GetAtt": ["MemoryRole", "Arn"] },
          BucketName: { "Fn::If": ["CreateBucket", { Ref: "MemoryBucket" }, { Ref: "BucketName" }] },
          Region: { Ref: "AWS::Region" },
          KmsKeyArn: { Ref: "KmsKeyArn" },
        },
      },
    },
    Outputs: {
      RoleArn: { Value: { "Fn::GetAtt": ["MemoryRole", "Arn"] } },
      BucketName: { Value: { Ref: "BucketName" } },
    },
  }
}
