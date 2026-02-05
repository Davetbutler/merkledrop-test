# Nilchain Drop

Token airdrop from Cosmos (Nillion) to EVM using merkle proofs with backend authorization.

## Overview

Users claim tokens by:
1. Connecting Keplr wallet to prove Cosmos address ownership
2. Signing an authorization message with Keplr
3. Backend verifies the signature and issues an EVM-compatible authorization
4. User submits claim transaction with merkle proof + backend signature

## Architecture

```
┌─────────────┐    ┌─────────────────┐    ┌──────────────┐
│  Frontend   │───▶│ Backend Service │───▶│ EVM Contract │
│  (Next.js)  │    │  (TypeScript)   │    │ (MerkleDrop) │
└─────────────┘    └─────────────────┘    └──────────────┘
```

## Local Development

### Prerequisites

- Node.js 20+
- Docker (optional, for containerized deployment)
- Foundry (`anvil` for local chain)

### Quick Start

```bash
# install dependencies
npm install
cd frontend && npm install && cd ..
cd backend && npm install && cd ..

# terminal 1: start local chain
npm run anvil

# terminal 2: initialize everything (generates signer, merkle tree, deploys contracts, writes backend/.env)
npm run init:anvil

# terminal 3: start backend
npm run backend

# terminal 4: start frontend
npm run frontend
```

Open http://localhost:3000 and connect MetaMask to anvil (chain ID 31337).

### Testing with Keplr

Import the test mnemonic into Keplr:
```
test test test test test test test test test test test junk
```

This derives to `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` which is pre-configured in the mock snapshot.

## Docker Deployment

### Full Docker Setup (anvil + backend + frontend)

```bash
# run init container (starts anvil, deploys contracts, generates config files)
docker compose --profile init up init

# start all services
docker compose up --build
```

The init container will:
1. Start anvil and wait for it to be healthy
2. Generate backend signer
3. Generate merkle tree
4. Deploy contracts
5. Write `deployment.json`, `merkle-output.json`, and `backend/.env`

### Local Development with Docker

```bash
# terminal 1: start local chain
npm run anvil

# terminal 2: initialize, then run both services
npm run init:anvil
npm run docker:dev
```

This builds and runs both frontend and backend containers.

### Using Pre-built Images

```bash
# configure environment
cp .env.example .env
# edit .env with required values

# pull and run
docker compose up -d
```

### Building Locally

```bash
# configure environment
cp .env.example .env
# edit .env

# build and run local images
docker compose up -d --build
```

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `BACKEND_PRIVATE_KEY` | Private key for backend signer (no 0x prefix) | required |
| `MERKLE_DROP_ADDRESS` | Deployed MerkleDrop contract address | required |
| `CHAIN_ID` | EVM chain ID | `31337` |
| `AUTHORIZATION_TTL` | Backend signature validity (seconds) | `300` |
| `NEXT_PUBLIC_BACKEND_URL` | Backend URL for frontend | `http://localhost:3001` |
| `BACKEND_IMAGE` | Backend Docker image | `ghcr.io/01builders/nillion-merkledrop-backend:latest` |
| `FRONTEND_IMAGE` | Frontend Docker image | `ghcr.io/01builders/nillion-merkledrop-frontend:latest` |

### Required Files

The following files must exist before running:
- `merkle-output.json` - Generated merkle tree data
- `deployment.json` - Contract deployment info

## Scripts

| Script | Description |
|--------|-------------|
| `npm run init:anvil` | Initialize everything: generate signer, merkle tree, deploy, configure backend |
| `npm run init:sepolia` | Same as above but for Sepolia testnet |
| `npm run compile` | Compile Solidity contracts |
| `npm test` | Run contract tests |
| `npm run generate-merkle` | Generate merkle tree from snapshot |
| `npm run generate-signer` | Generate new backend signer keypair |
| `npm run deploy:anvil` | Deploy to local anvil chain |
| `npm run deploy:sepolia` | Deploy to Sepolia testnet |

## Project Structure

```
├── contracts/           # solidity contracts
├── scripts/
│   ├── types.ts
│   ├── mock-snapshot.ts
│   ├── generate-merkle-tree.ts
│   ├── generate-signer.ts
│   └── deploy.ts
├── backend/             # authorization service
│   └── src/
│       ├── index.ts
│       ├── routes/
│       └── lib/
├── frontend/            # next.js claim UI
├── test/                # contract tests
├── docker-compose.yml
└── .github/workflows/   # CI/CD
```

## Claim Flow

1. User connects Keplr wallet
2. Frontend checks eligibility via backend API
3. User connects MetaMask for destination address
4. User signs ADR-036 message with Keplr
5. Backend verifies Cosmos signature, returns EVM authorization
6. User submits claim transaction with merkle proof + backend signature
7. Contract verifies proof and backend signature, mints tokens

## Security

- Backend signature includes deadline to prevent replay
- Destination address is bound in both Cosmos and EVM signatures
- On-chain `claimed[index]` mapping prevents double claims
- Trusted signer can be rotated via `setTrustedSigner()`
