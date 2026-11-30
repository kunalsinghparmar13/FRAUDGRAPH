#!/usr/bin/env bash
# Deploy FRAUDGRAPH: SAM stack (Lambda, HTTP API, S3, DynamoDB, CloudFront) + upload frontend.
# Usage: ./deploy.sh [bedrock-model-id]
set -euo pipefail
cd "$(dirname "$0")"
STACK=${STACK:-fraudgraph}
REGION=${AWS_REGION:-ap-south-1}   # Mumbai
MODEL=${1:-}

sam build
sam deploy --stack-name "$STACK" --region "$REGION" --resolve-s3 \
  --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides "BedrockModelId=$MODEL"

out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }

aws s3 sync frontend "s3://$(out SiteBucketName)" --delete --region "$REGION"
aws cloudfront create-invalidation --distribution-id "$(out DistributionId)" --paths "/*" >/dev/null
echo "App: $(out AppUrl)"
