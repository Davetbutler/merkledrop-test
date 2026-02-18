# Nillion MerkleDrop

Trustless EVM claiming for Nillion (NIL) balances using Merkle proofs and on-chain signature verification.

What this does:
- Take a snapshot from the Nillion chain, build a Merkle tree, and deploy the MerkleDrop contract with the root.
- Produce deployment artifacts the frontend uses to enable claiming.

## Prerequisites
- Node.js v20+
- Foundry (for local fork dev: `anvil`)
  - Install: `curl -L https://foundry.paradigm.xyz | bash` then `foundryup`
  - Verify: `anvil --version`

## Setup
```bash
cp .env.example .env  # fill MAINNET_RPC_URL/PRIVATE_KEY for mainnet deploy
npm install
cd frontend && npm install && cd ..
```

## Dev Flow (local fork)

```bash
# terminal 1: start anvil fork of mainnet
npm run anvil:fork

# terminal 2: prepare + deploy to fork
npm run prepare:dev
npm run deploy:dev

# start frontend
npm run frontend:dev
```
Open http://localhost:3000

Wallets for dev:
- Import mnemonic: "test test test test test test test test test test test junk"
- Cosmos: includes `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` in the test Merkle tree
- EVM: add RPC `http://127.0.0.1:8545`, Chain ID `31337`

Verify a test claim on dev:
```bash
npm run verify-claim:dev
```

## Mainnet Flow
Snapshot to be taken after the bridge is taken down:

1) Prepare once (creates snapshot + merkle proofs)
```bash
npm run prepare:mainnet
```

2) Deploy contract (and fund with NIL)
- Requires `.env` with `MAINNET_RPC_URL` and `PRIVATE_KEY` (account must have enough ETH for gas and NIL for funding).
```bash
npm run deploy:mainnet         # deploy + fund
npm run deploy:mainnet:dry-run # simulate without sending txs
```

Outputs (consumed by the frontend):
- `deployments/mainnet/merkle-output.mainnet.json`
- `deployments/mainnet/deployment.json`

3) Build frontend bundle (standalone server)
```bash
npm run bundle:frontend:mainnet
# Output: dist-frontend/ (contains server.js, .next/static, public/data/*.json)
```

## Operations
- Pause claims: `npm run pause:mainnet`
- Withdraw remainder: `npm run withdraw:mainnet`

## Environment
- Required (mainnet deploy):
  - `MAINNET_RPC_URL` — Ethereum RPC endpoint
  - `PRIVATE_KEY` — deployer EOA; must hold ETH (gas) and NIL (funding)
- Optional:
  - `NILLION_API_URL` — Nillion REST API for snapshot (default: https://nillion-api.polkachu.com)
  - `SNAPSHOT_HEIGHT` — pin snapshot to a specific block height; if unset, the prepare step queries the latest height once and uses it for all requests
  - `DRY_RUN=1` — simulate deploy steps without sending transactions
  - `FORK_RPC_URL` — dev fork RPC (default: http://127.0.0.1:8545)
  - `FRONTEND_IMAGE` — override Docker image used by `docker compose`
  - `NETWORK` — target network for `npm run bundle:frontend:*` (defaults to `mainnet` when not using the `:*` helpers)
  - `NEXT_PUBLIC_NETWORK` — set automatically by scripts; only needed if you run `frontend` builds manually
  - Pagination, retries, and backoff are fixed in code (limit=1000, retries=5, base backoff=200ms) to match typical Cosmos REST caps.

## Notes
- NIL token address is hardcoded in deploy (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`).
- Snapshot units are `unil` (1 NIL = 1,000,000). ERC20 `decimals()` must be 6.
- Verifier expects bech32 `nillion` addresses; HRP changes require redeploy.
