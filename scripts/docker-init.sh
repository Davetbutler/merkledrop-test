#!/bin/sh
set -e

NETWORK="${NETWORK:-anvil}"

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

# use dev merkle output (includes test wallet) on anvil, prod otherwise
if [ "$NETWORK" = "anvil" ] && [ -f /app/output/merkle-output-dev.json ]; then
  echo "Using dev merkle output (test wallet eligible)"
  ln -sf /app/output/merkle-output-dev.json /app/merkle-output.json
elif [ -f /app/output/merkle-output.json ]; then
  ln -sf /app/output/merkle-output.json /app/merkle-output.json
else
  echo "ERROR: merkle-output.json not found. Run 'npm run generate-merkle' first."
  exit 1
fi

echo "Running init script..."
npx hardhat run scripts/init.ts --network "$NETWORK"

# copy deployment configs to mounted volume
cp deployment.json /app/output/
cp "${NETWORK}.deployment.json" /app/output/ 2>/dev/null || true

echo "Init complete"
