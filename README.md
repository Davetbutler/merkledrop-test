# Nilchain Drop

Token airdrop from Cosmos (Nillion) to EVM using merkle proofs with trustless on-chain signature verification.

## Prerequisites

- [Node.js](https://nodejs.org/) (v20+)
- [Docker](https://www.docker.com/) (for containerized deployment)
- [Foundry](https://book.getfoundry.sh/) (`anvil` for local fork testing)
- [Keplr](https://www.keplr.app/) browser extension (for claiming)
- An EVM wallet (e.g. MetaMask, Rabby) for receiving tokens

## Setup

```bash
cp .env.example .env  # edit as needed, see comments for defaults
npm install
cd frontend && npm install && cd ..
```

## Workflows

### Fork (local dev / testing)

Runs an anvil fork of mainnet, deploys the MerkleDrop contract, and starts the frontend.

**Docker (recommended):**
```bash
# with .env containing MAINNET_RPC_URL
docker compose up --build

# or inline
MAINNET_RPC_URL=https://ethereum-rpc.publicnode.com docker compose up --build
```

**Manual (without Docker):**
```bash
# terminal 1: start anvil fork
npm run anvil:fork

# terminal 2: prepare + deploy

# generate snapshot and merkle tree
npm run prepare:mainnet-fork

# deploy contract
npm run deploy:mainnet-fork

# terminal 3: start frontend
npm run frontend:mainnet-fork
```

Open http://localhost:3000

#### Wallet setup for fork testing

**Keplr** - import this mnemonic:
```
test test test test test test test test test test test junk
```
This derives to `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` which is included in the test merkle tree. The Nillion chain is auto-suggested to Keplr by the frontend.

**EVM wallet** — import the same mnemonic so the account has ETH for gas, and add a custom network with:
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH`

After claiming, verify the token balance (uses the default anvil account):
```bash
npm run verify-claim:mainnet-fork
```

### Mainnet (production)

The pipeline has two steps: **prepare** (snapshot + merkle tree) and **deploy** (contract + fund).

Configure credentials in `.env` (see `.env.example`):

> Note: the account associated with the PRIVATE_KEY must have enough NIL to fund the contract.

```bash
MAINNET_RPC_URL=<url>
PRIVATE_KEY=<key>
```

Then run:
```bash
# step 1: prepare (no private key needed)
# generate snapshot and merkle tree
npm run prepare:mainnet

# step 2: deploy (needs private key + ETH)
npm run deploy:mainnet
```

The NIL token address (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`) is hardcoded in the deploy script.

#### Dry run

Validate the full pipeline without sending any on-chain transactions:

```bash
# prepare runs normally (snapshot + merkle)
npm run prepare:mainnet-fork

# deploy simulates stages 3b–3c
DRY_RUN=1 npm run deploy:mainnet-fork   # against a local fork
npm run deploy:mainnet:dry-run           # against mainnet (read-only)
```

The prepare step runs normally. In deploy, stages 3b–3c (contract deploy, token transfer) are simulated — the script logs constructor args, estimated gas, and balance checks without submitting transactions.

Each stage is resumable — delete the output file to re-run that stage:

| Stage | Output file | Re-run by deleting |
|-------|-------------|--------------------|
| Snapshot | `snapshot-balances.json` | re-fetch from Nillion chain |
| Merkle | `deployments/mainnet/merkle-output.json` | regenerate tree |
| Deploy | `deployments/mainnet/deployment.json` | redeploy contracts |

Notes:
- Units: snapshot and merkle amounts use `unil` (1 NIL = 1,000,000 unil). The NIL ERC20 on Ethereum is expected to have 6 decimals. The deploy script warns if token `decimals()` != 6 — ensure units align before funding.
- Credentials: `deploy:mainnet` requires `PRIVATE_KEY`. The script fails early with a clear error if no signer is configured.
- Bech32 prefix: the on-chain verifier expects `nillion` addresses. If the Cosmos HRP changes, the contract must be redeployed with the new prefix.

### Standalone scripts

These can be run independently of the deploy pipeline:

```bash
# fetch snapshot from Nillion chain
npm run create-snapshot

# generate merkle tree from a snapshot file
npm run generate-merkle -- snapshot-balances.json --output out.json
```

## Deployment Artifacts

Generated files live in `deployments/<network>/` (gitignored):

```
deployments/
  mainnet/
    deployment.json       # contract addresses, chain config
    merkle-output.json    # merkle root + proofs
  mainnet-fork/
    deployment.json
    merkle-output.json
```

The frontend needs two files per network:
- **`deployment.json`** — contract addresses, chain ID, merkle root
- **`merkle-output.json`** — merkle root + proofs array

The frontend API routes search for these in order:
1. `public/data/` (Docker volume mount)
2. `../deployments/<NEXT_PUBLIC_NETWORK>/` (local dev via env var)

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `MAINNET_RPC_URL` | fork + mainnet | Ethereum mainnet JSON-RPC endpoint |
| `PRIVATE_KEY` | mainnet only | Deployer private key (must hold NIL + ETH) |
| `NILLION_API_URL` | no | Nillion REST API (default: `https://nillion-api.polkachu.com`) |
| `SNAPSHOT_HEIGHT` | no | Pin snapshot to a specific block height |
| `DRY_RUN` | no | Simulate stages 3b–3c without sending transactions |
| `FRONTEND_IMAGE` | no | Custom frontend Docker image |
| `NEXT_PUBLIC_NETWORK` | no | Set by `npm run frontend` / `frontend:mainnet-fork` — tells the frontend which `deployments/<network>/` to read |
