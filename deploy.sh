#!/usr/bin/env bash
# Deploy FRAUDGRAPH: SAM stack (Lambda serving web app + API, HTTP API, S3, DynamoDB).
# Usage: ./deploy.sh [bedrock-model-id]
set -euo pipefail
cd "$(dirname "$0")"
STACK=${STACK:-fraudgraph}
REGION=${AWS_REGION:-ap-south-1}   # Mumbai
MODEL=${1:-}

PARAMS=()
[ -n "$MODEL" ] && PARAMS=(--parameter-overrides "BedrockModelId=$MODEL")

# bundle the web app into the Lambda package
rm -rf backend/src/static && mkdir -p backend/src/static
cp frontend/index.html frontend/app.js frontend/styles.css backend/src/static/

sam build
sam deploy --stack-name "$STACK" --region "$REGION" --resolve-s3 \
  --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  ${PARAMS[@]+"${PARAMS[@]}"}

echo "App: $(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='AppUrl'].OutputValue" --output text)"
