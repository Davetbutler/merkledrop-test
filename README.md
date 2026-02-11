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
```

The frontend serves merkle data via an API route that reads `merkle-output.json` from
disk. This file is ~265 MB and must be available on the filesystem at runtime.

## Environment Variables

See `.env.example`:

| Variable | Description | Used by |
|----------|-------------|---------|
| `SEPOLIA_RPC_URL` | Sepolia JSON-RPC endpoint | hardhat |
| `PRIVATE_KEY` | Deployer private key | hardhat |
| `NEXT_PUBLIC_SEPOLIA_RPC_URL` | Sepolia RPC for frontend | wagmi |
| `FRONTEND_IMAGE` | Custom frontend Docker image | docker-compose |
