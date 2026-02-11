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

# terminal 2: deploy contracts
NIL_TOKEN_ADDRESS=0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47 npm run deploy:mainnet-fork

# terminal 3: start frontend
NEXT_PUBLIC_NETWORK=mainnet-fork npm run frontend
```

Open http://localhost:3000

#### Wallet setup for fork testing

**Keplr** — import this mnemonic:
```
test test test test test test test test test test test junk
```
This derives to `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` which is included in the fork merkle tree. The Nillion chain is auto-suggested to Keplr by the frontend.

**EVM wallet** — import the same mnemonic so the account has ETH for gas, and add a custom network with:
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH`

After claiming, verify the token balance:
```bash
ADDRESS=0x... npm run verify-claim:mainnet-fork
```

### Mainnet (production)

Run the full pipeline (snapshot, merkle tree, contract deploy, fund) in a single command:

```bash
MAINNET_RPC_URL=<url> PRIVATE_KEY=<key> npm run deploy:mainnet
```

The NIL token address (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`) is hardcoded in the deploy script.

Each stage is resumable — delete the output file to re-run that stage:

| Stage | Output file | Re-run by deleting |
|-------|-------------|--------------------|
| Snapshot | `snapshot-balances.json` | re-fetch from Nillion chain |
| Merkle | `deployments/mainnet/merkle-output.json` | regenerate tree |
| Deploy | `deployments/mainnet/deployment.json` | redeploy contracts |

After completion, verify:
```bash
ADDRESS=0x... npm run verify-claim:mainnet
```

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
| `FRONTEND_IMAGE` | no | Custom frontend Docker image |
| `NEXT_PUBLIC_NETWORK` | local dev | Network for frontend (`mainnet-fork` or `mainnet`) |
