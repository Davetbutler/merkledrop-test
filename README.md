# Nilchain Drop

Token airdrop from Cosmos (Nillion) to EVM using merkle proofs with trustless on-chain signature verification.

This repo contains tooling to generate a snapshot of balances in the Nillion chain, generate a merkle tree from it,
and deploy the MerkleDrop contract with the merkle root created.

## Prerequisites

- [Node.js](https://nodejs.org/) (v20+)
- [Foundry](https://book.getfoundry.sh/) (`anvil` for local dev)

## Setup

```bash
cp .env.example .env  # see comments for defaults
npm install
cd frontend && npm install && cd ..
```

## Dev (local fork testing)

Runs an anvil fork of mainnet, deploys the MerkleDrop contract, and starts the frontend.

### Docker

```bash
docker compose up --build
```

### Manual

```bash
# terminal 1: start anvil fork
npm run anvil:fork

# terminal 2: prepare + deploy
npm run prepare:dev
npm run deploy:dev

# terminal 3: start frontend
npm run frontend:dev
```

Open http://localhost:3000

### Wallet setup

Import this mnemonic into both Keplr and your EVM wallet:
```
test test test test test test test test test test test junk
```

This derives to `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` which is included in the test merkle tree.

For the EVM wallet, add a custom network: RPC `http://127.0.0.1:8545`, Chain ID `31337`.

After claiming, verify the token balance:
```bash
npm run verify-claim:dev
```

## Mainnet

The pipeline has three phases: **prepare** (snapshot + merkle tree), **deploy** (contract + fund), and **build frontend**.

### 1. Prepare

Fetches the Nillion chain snapshot and generates the merkle tree. No private key needed.

```bash
npm run prepare:mainnet
```

### 2. Deploy

Deploys the MerkleDrop contract and funds it with NIL tokens.

Requires `MAINNET_RPC_URL` and `PRIVATE_KEY` in `.env` — the deployer account must hold enough NIL and ETH. See `.env.example` for all options.

```bash
npm run deploy:mainnet
```

To simulate without sending transactions:
```bash
npm run deploy:mainnet:dry-run
```

Each stage is resumable — delete the output file to re-run that stage:

| Stage | Output file | Re-run by deleting |
|-------|-------------|---------------------|
| Snapshot | `snapshot-balances.mainnet.json` | re-fetch from Nillion chain |
| Merkle | `deployments/mainnet/merkle-output.mainnet.json` | regenerate tree |
| Deploy | `deployments/mainnet/deployment.json` | redeploy contract |

### 3. Build frontend

The deploy script copies `deployment.json` and `merkle-output.json` into `frontend/public/data/`. The frontend reads from this directory at runtime.

Build and serve the frontend with the mainnet wagmi config:

```bash
cd frontend
NEXT_PUBLIC_NETWORK=mainnet npm run build
node .next/standalone/server.js
```

`NEXT_PUBLIC_NETWORK` controls the wagmi chain configuration (`mainnet` or `dev`). It must be set at **build time** — Next.js inlines `NEXT_PUBLIC_*` variables during the build.

The build produces a standalone Node.js server (via `output: "standalone"` in `next.config.ts`). Deploy the `.next/standalone/` directory and copy `.next/static/` and `public/` alongside it. See the [Next.js standalone docs](https://nextjs.org/docs/app/api-reference/config/next-config-js/output#automatically-copying-traced-files) for details.

### Notes

- The NIL token address (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`) is hardcoded in the deploy script.
- Snapshot amounts use `unil` (1 NIL = 1,000,000 unil). The NIL ERC20 has 6 decimals — the deploy script warns if `decimals()` != 6.
- The on-chain verifier expects `nillion` bech32 addresses. If the Cosmos HRP changes, the contract must be redeployed.
