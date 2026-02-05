#!/bin/sh
set -e

echo "=== Nilchain Drop Init Container ==="

# wait for anvil to be reachable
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

echo "Running init script..."
npx hardhat run scripts/init.ts --network anvil

# copy outputs to mounted volume
cp deployment.json merkle-output.json /app/output/
if [ -f backend/.env ]; then
  cp backend/.env /app/output/backend/.env
fi

echo "Init complete"
