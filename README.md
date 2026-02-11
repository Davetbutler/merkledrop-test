# Nilchain Drop

Token airdrop from Cosmos (Nillion) to EVM using merkle proofs with trustless on-chain signature verification.

## Prerequisites

- [Node.js](https://nodejs.org/) (v20+)
- [Docker](https://www.docker.com/) (for containerized deployment)
- [Keplr](https://www.keplr.app/) browser extension (for claiming)
- An EVM wallet (e.g. MetaMask, Rabby) for receiving tokens

### Wallet setup for local anvil testing

**Keplr** — import this mnemonic:
```
test test test test test test test test test test test junk
```
This derives to `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` which is included in the dev merkle tree. The Nillion testnet chain is auto-suggested to Keplr by the frontend.

**EVM wallet** — import the same mnemonic so the account has ETH for gas, and add a custom network with:
- RPC URL: `http://127.0.0.1:8545`
- Chain ID: `31337`
- Currency: `ETH`

After claiming, verify the token balance:
```bash
ADDRESS=0x... npm run verify-claim:anvil
```

## Setup

### 1. Install dependencies

```bash
npm install
cd frontend && npm install && cd ..
```

### 2. Generate snapshot

Fetch on-chain balances (bank + staking + unbonding) from a Nillion node via RPC.
A genesis export would be preferable but is currently broken due to a miswiring in
nillchain, so balances are fetched through paginated REST queries instead.

```bash
npm run create-snapshot
```

This queries the Nillion API and writes `snapshot-balances.json`.

### 3. Generate merkle trees

```bash
npm run generate-merkle
```

This produces:
- `deployments/anvil/merkle-output.json` — dev tree (includes test wallet)
- `deployments/sepolia/merkle-output.json` — prod tree

### 4. Deploy and run

**Docker (anvil):**
```bash
npm run docker:dev
```

**Docker (sepolia):**
```bash
SEPOLIA_RPC_URL=<url> PRIVATE_KEY=<key> npm run docker:sepolia
```

**Local development (without Docker):**
```bash
# terminal 1
npm run anvil

# terminal 2
npm run init:anvil

# terminal 3
npm run frontend
```

Open http://localhost:3000

## Mainnet Deployment

Run the full pipeline (snapshot, merkle tree, contract deploy, minter grant) in a single command:

```bash
MAINNET_RPC_URL=<url> PRIVATE_KEY=<key> NIL_TOKEN_ADDRESS=0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47 \
  npm run deploy:mainnet
```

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

## Deployment Artifacts

Generated files live in `deployments/<network>/` (gitignored):

```
deployments/
  anvil/
    deployment.json       # contract addresses, chain config
    merkle-output.json    # dev variant (includes test wallet)
  sepolia/
    deployment.json
    merkle-output.json    # prod variant
  mainnet/
    deployment.json
    merkle-output.json
```

The frontend needs two files per network:
- **`deployment.json`** — contract addresses, chain ID, merkle root
- **`merkle-output.json`** — merkle root + proofs array (~265 MB)

The frontend API routes search for these in order:
1. `public/data/` (Docker volume mount)
2. `../deployments/anvil/` (local dev)
3. `../deployments/sepolia/`
4. `../deployments/mainnet/`

## Environment Variables

See `.env.example`:

| Variable | Description | Used by |
|----------|-------------|---------|
| `SEPOLIA_RPC_URL` | Sepolia JSON-RPC endpoint | hardhat |
| `PRIVATE_KEY` | Deployer private key | hardhat |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | Sepolia RPC for frontend | wagmi |
| `FRONTEND_IMAGE` | Custom frontend Docker image | docker-compose |
