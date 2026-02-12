#!/bin/sh
set -e

NETWORK="${NETWORK:-dev}"
DEPLOY_DIR="deployments/${NETWORK}"

echo "=== Nilchain Drop Init Container (network: $NETWORK) ==="

echo "Waiting for RPC at http://anvil:8545..."
for i in $(seq 1 30); do
  if curl -sf -X POST -H "Content-Type: application/json" \
    --data '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
    http://anvil:8545 > /dev/null 2>&1; then
    echo "RPC is ready"
    break
  fi
  echo "Attempt $i failed, retrying..."
  sleep 1
done

# small delay for anvil to stabilize
sleep 2

echo "Running prepare pipeline..."
npx hardhat run scripts/prepare.ts --network "$NETWORK"

echo "Running deploy pipeline..."
npx hardhat run scripts/deploy.ts --network "$NETWORK"

# copy results to shared volume for frontend
cp "$DEPLOY_DIR/deployment.json" /app/shared/
cp "$DEPLOY_DIR"/merkle-output.*.json /app/shared/merkle-output.json

echo "Init complete"
