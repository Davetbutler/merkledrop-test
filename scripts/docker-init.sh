#!/bin/sh
set -e

NETWORK="${NETWORK:-anvil}"
DEPLOY_DIR="deployments/${NETWORK}"

echo "=== Nilchain Drop Init Container (network: $NETWORK) ==="

if [ "$NETWORK" = "anvil" ]; then
  echo "Waiting for anvil at http://anvil:8545..."
  for i in $(seq 1 30); do
    if curl -sf -X POST -H "Content-Type: application/json" \
      --data '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
      http://anvil:8545 > /dev/null 2>&1; then
      echo "Anvil is ready"
      break
    fi
    echo "Attempt $i failed, retrying..."
    sleep 1
  done

  # small delay for anvil to stabilize
  sleep 2
fi

# stage merkle input into the network deployment directory
mkdir -p "$DEPLOY_DIR"
if [ -f /app/merkle-input/merkle-output.json ]; then
  cp /app/merkle-input/merkle-output.json "$DEPLOY_DIR/merkle-output.json"
  echo "Staged merkle-output.json into $DEPLOY_DIR"
else
  echo "ERROR: merkle-output.json not found at /app/merkle-input/. Run 'npm run generate-merkle' first."
  exit 1
fi

echo "Running init script..."
npx hardhat run scripts/init.ts --network "$NETWORK"

# copy results to shared volume for frontend
cp "$DEPLOY_DIR/deployment.json" /app/shared/
cp "$DEPLOY_DIR/merkle-output.json" /app/shared/

echo "Init complete"
