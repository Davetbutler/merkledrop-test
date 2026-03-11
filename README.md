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
cp .env.example .env
npm install
cd frontend && npm install && cd ..
```

## Dev Flow (local Anvil fork)

No environment variables required. Uses Hardhat default signers and the mainnet NIL token on the fork.

```bash
# terminal 1: start anvil fork of mainnet
npm run anvil:fork

# terminal 2: prepare, deploy, fund
npm run prepare:dev
npm run deploy:dev
npm run fund:dev

# start frontend
npm run frontend:dev
```

Open http://localhost:3000

The prepare step adds test addresses to the merkle tree (these are **not** included in mainnet):
- `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` — single signer, 1000 NIL
- 2-of-3 multisig derived from Anvil mnemonic indices [1, 2, 3] — 500 NIL

**Dev wallets:**
- Import mnemonic: `test test test test test test test test test test test junk`
- Keplr: `nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja` is in the test Merkle tree (1000 NIL)
- Multisig test: 2-of-3 threshold from Anvil mnemonic indices [1, 2, 3] (500 NIL)
- MetaMask/Rabby: add RPC `http://127.0.0.1:8545`, Chain ID `31337`

**Verify a test claim:**
```bash
npm run verify-claim:dev
```

**Optional env vars:**
- `FORK_RPC_URL` — Anvil fork endpoint (default: `http://127.0.0.1:8545`)
- `MAINNET_RPC_URL` — used by `anvil:fork` to fork mainnet (default: `https://ethereum-rpc.publicnode.com`)
- `SNAPSHOT_HEIGHT` — pin snapshot to a specific block height

## Sepolia Flow (testnet)

**Required environment variables:**
- `PRIVATE_KEY` — deployer EOA private key; account must hold Sepolia ETH for gas

**Optional environment variables:**
- `SEPOLIA_RPC_URL` — Sepolia RPC endpoint (default: `https://ethereum-sepolia-rpc.publicnode.com`)
- `NIL_TOKEN_ADDRESS` — override token address if not using the deploy-test-token script
- `NILLION_API_URL` — Nillion REST API for snapshot (default: `https://nillion-api.polkachu.com`, i.e. mainnet)
- `SNAPSHOT_HEIGHT` — pin snapshot to a specific block height

```bash
# 1. deploy a stub NIL token (once, saves address to deployment.json)
npm run deploy:test-token:sepolia

# 2. snapshot from Nillion mainnet + generate merkle tree
#    (adds test addresses for dev wallets — not included in mainnet)
# NOTE: this can take some time, so to skip this step you can download an already generated snapshot.
# 
npm run prepare:sepolia
# OR download a pre-built merkle output instead of running the snapshot:
mkdir -p deployments/sepolia && curl -sL https://gist.githubusercontent.com/chatton/6c818a1898d810de5cf03fb1fcbc7f0d/raw/merkle-output.sepolia.json -o deployments/sepolia/merkle-output.sepolia.json

# 3. deploy MerkleClaim contract
npm run deploy:sepolia

# 4. mint test tokens and fund the contract (for mainnet, this will fund with real NIL tokens, nothing will be minted)
npm run fund:sepolia

# 5. start frontend
npm run frontend:sepolia
```

Open http://localhost:3000

The test token has a `mint()` function — the fund step auto-mints tokens as needed.

## Mainnet Flow

**Required environment variables:**
- `PRIVATE_KEY` — deployer EOA private key; account must hold both ETH (gas) and NIL (funding)
- `MAINNET_RPC_URL` — Ethereum mainnet RPC endpoint

**Optional environment variables:**
- `NILLION_API_URL` — Nillion REST API for snapshot (default: `https://nillion-api.polkachu.com`)
- `SNAPSHOT_HEIGHT` — pin snapshot to a specific block height
- `DRY_RUN=1` — simulate deploy without sending transactions

```bash
# 1. snapshot from Nillion mainnet + generate merkle tree
SNAPSHOT_HEIGHT=<block_height> npm run prepare:mainnet

# 2. deploy contract (or dry-run first)
npm run deploy:mainnet:dry-run   # validate without sending txs
npm run deploy:mainnet           # deploy for real

# 3. fund the contract with NIL
npm run fund:mainnet

# 4. build standalone frontend bundle
npm run bundle:frontend:mainnet
# output: dist-frontend/ (contains server.js, .next/static, public/data/*.json)
```

The mainnet NIL token (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`) is hardcoded. The deployer must already hold sufficient NIL — there is no minting.

**Frontend environment variables (Vercel / production):**
- `NEXT_PUBLIC_NETWORK` — must be set to `mainnet`
- `NEXT_PUBLIC_WC_PROJECT_ID` — WalletConnect project ID (optional, enables WalletConnect in wallet modal)
- `NEXT_PUBLIC_MAINNET_RPC_URL` — custom Ethereum RPC (optional, viem uses its default if unset)

The frontend does not require the Nillion chain to be running. Keplr operations (connect, sign) are handled locally with the user's stored keys. The Cosmos RPC/REST URLs (`NEXT_PUBLIC_COSMOS_RPC`, `NEXT_PUBLIC_COSMOS_REST`) are only passed to Keplr's `experimentalSuggestChain` so it can register the chain — they are not called by the frontend and default to mainnet values.

## Operations

- Pause claims: `npm run pause:mainnet` / `npm run pause:dev`
- Withdraw unclaimed tokens: `npm run withdraw:mainnet` / `npm run withdraw:dev`
- Verify a claim: `ADDRESS=0x... npm run verify-claim:mainnet`
- Top up ETH (dev only): `ADDRESS=0x... npm run topup-eth:dev`

## Artifact Layout

Each step produces files under `deployments/{network}/`. The deploy step copies what the frontend needs into `frontend/public/data/`.

```
deployments/{network}/
├── deployment.json                  # contract addresses, chain ID, deployer, funder
├── snapshot-balances.{network}.json # raw snapshot from Nillion chain
└── merkle-output.{network}.json    # merkle tree + proofs

frontend/public/data/               # copied by deploy step
├── deployment.json
└── merkle-output.json
```

To force a fresh redeploy, delete `deployments/{network}/deployment.json`. To re-fetch the snapshot, delete `snapshot-balances.{network}.json`.

## Notes
- NIL token uses 6 decimals. Snapshot units are `unil` (1 NIL = 1,000,000).
- Verifier expects bech32 `nillion` addresses; HRP changes require redeploy.
