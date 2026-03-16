# Mainnet Deployment Guide

Mainnet deployment is a two-party process between **01builders** (contract deployment) and **Nillion** (token minting + frontend hosting).

> **NB — VERIFY:** this document assumes the operator will be a **Gnosis Safe multisig** whose signers are EOAs, and that Nillion will deploy the frontend via **Vercel**. Confirm both assumptions with Nillion before proceeding.

The operator address is locked into the contract at deploy time and is the only address that can pause, unpause, and recover tokens. The deployer retains no privileges after deployment.

## Prerequisites

### 01builders
- Node.js v20+
- `PRIVATE_KEY` — deployer EOA private key (must hold ETH for gas)
- `MAINNET_RPC_URL` — Ethereum mainnet RPC endpoint
- `OPERATOR_ADDRESS` — Nillion's multisig address (provided by Nillion before deployment)

### Nillion
- A deployed Gnosis Safe multisig on Ethereum mainnet (this will be the `OPERATOR_ADDRESS`)
- Access to the NIL token contract's `mint(address,uint256)` function (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`)
- A Vercel account (or equivalent hosting) for the frontend

## Deployment Steps

### Step 1 — Nillion: provide operator address

Nillion deploys a Gnosis Safe multisig on Ethereum mainnet and provides the Safe address to 01builders. This address becomes the contract's `operator` and is the only address authorized to:
- pause/unpause claims
- recover unclaimed NIL tokens
- recover non-NIL ERC20 tokens accidentally sent to the contract

### Step 2 — 01builders: snapshot + merkle tree

Fetch the Nillion chain snapshot and generate the merkle tree.

```bash
SNAPSHOT_HEIGHT=<block_height> npm run prepare:mainnet
```

**Produces:**
- `snapshot-balances.mainnet.json` — raw balances from Nillion chain
- `deployments/mainnet/merkle-output.mainnet.json` — merkle tree with proofs for every claimable address

Pin `SNAPSHOT_HEIGHT` to a specific block to ensure reproducibility.

### Step 3 — 01builders: deploy contract

```bash
# validate without sending transactions
npm run deploy:mainnet:dry-run

# deploy
npm run deploy:mainnet
```

**Required env vars:**
| Variable | Description |
|----------|-------------|
| `PRIVATE_KEY` | deployer EOA private key |
| `MAINNET_RPC_URL` | Ethereum mainnet RPC |
| `OPERATOR_ADDRESS` | Nillion's multisig address |

**Optional env vars:**
| Variable | Description |
|----------|-------------|
| `DRY_RUN=1` | simulate without sending transactions |

The deploy script:
1. reads the merkle root from `deployments/mainnet/merkle-output.mainnet.json`
2. deploys `TrustlessMerkleClaim` with the NIL token (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`), merkle root, bech32 prefix `nillion`, and the operator address
3. writes `deployments/mainnet/deployment.json`
4. copies `deployment.json` and `merkle-output.json` into `frontend/public/data/`

**Produces:**
- `deployments/mainnet/deployment.json` — contract address, token address, chain ID, deployer, operator, totalClaimable

### Step 4 — 01builders: deliver artifacts to Nillion

Nillion needs two files for the frontend:
- `deployment.json`
- `merkle-output.json`

**Option A: Docker image** (recommended)

> Note: a docker image can be built for deployment which has this baked in if needed.

```bash
docker build -f Dockerfile.mainnet -t nillion-merkledrop:mainnet .
```


Send `deployments/mainnet/deployment.json` and `deployments/mainnet/merkle-output.mainnet.json` to Nillion directly.

### Step 5 — Nillion: mint tokens to the contract

Mint NIL tokens directly to the MerkleClaim contract address. The contract address and `totalClaimable` amount are in `deployment.json`.

Call `mint(address,uint256)` on the NIL token contract (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`):
- `address`: the `merkleDrop` address from `deployment.json`
- `uint256`: the `totalClaimable` value from `deployment.json`


### Step 6 — Nillion: deploy the frontend to Vercel

Place `deployment.json` and `merkle-output.json` in `frontend/public/data/` and deploy to Vercel. If using the Docker image, extract the files first (see Step 4).

**Required environment variables (set in Vercel):**
| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_NETWORK` | must be `mainnet` |

**Optional environment variables:**
| Variable | Description |
|----------|-------------|
| `NEXT_PUBLIC_MAINNET_RPC_URL` | custom Ethereum RPC (viem uses its default if unset) |

The Cosmos RPC/REST URLs (`NEXT_PUBLIC_COSMOS_RPC`, `NEXT_PUBLIC_COSMOS_REST`) are only passed to Keplr's `experimentalSuggestChain` — they are not called by the frontend and default to mainnet values.

## Post-Launch Operations

All post-launch operations are **operator-only**. The deployer has no privileges. All transactions must be proposed and confirmed through the Gnosis Safe UI ([app.safe.global](https://app.safe.global)) using the transaction builder.

### Using the Gnosis Safe Transaction Builder

1. Go to [app.safe.global](https://app.safe.global) and open your Safe
2. Navigate to **New Transaction > Transaction Builder**
3. Enter the `merkleDrop` address from `deployment.json` as the target
4. Paste the following ABI (covers all operator functions):

```json
[
  {
    "inputs": [],
    "name": "operator",
    "outputs": [{"internalType": "address", "name": "", "type": "address"}],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "pause",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "paused",
    "outputs": [{"internalType": "bool", "name": "", "type": "bool"}],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {"internalType": "address", "name": "erc20", "type": "address"},
      {"internalType": "address", "name": "to", "type": "address"},
      {"internalType": "uint256", "name": "amount", "type": "uint256"}
    ],
    "name": "recoverERC20",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "recoverUnclaimedTokens",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "unpause",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  }
]
```

5. Select the function from the dropdown, fill in any parameters, and create the transaction
6. The required number of Safe signers must confirm the transaction before it executes

### Pause claims

Pause all claims. This is a prerequisite for recovering unclaimed tokens.

**Via Gnosis Safe transaction builder:**
- target: the `merkleDrop` address from `deployment.json`
- function: `pause()`

### Unpause claims

**Via Gnosis Safe transaction builder:**
- target: the `merkleDrop` address
- function: `unpause()`

### Recover unclaimed NIL tokens

Sends all remaining NIL tokens from the MerkleClaim contract to the operator (multisig). The contract must be paused first.

**Via Gnosis Safe transaction builder** (two transactions):
1. `pause()` on the MerkleClaim contract (if not already paused)
2. `recoverUnclaimedTokens()` on the MerkleClaim contract

### Recover non-NIL ERC20 tokens

If someone accidentally sends a non-NIL ERC20 token to the contract, the operator can recover it.

**Via Gnosis Safe transaction builder:**
- target: the `merkleDrop` address
- function: `recoverERC20(address erc20, address to, uint256 amount)`

This function rejects calls with the NIL token address — use `recoverUnclaimedTokens()` for NIL.

## Artifact Summary

```
deployments/mainnet/
├── deployment.json                   # contract address, token, chain ID, operator, totalClaimable
├── snapshot-balances.mainnet.json    # raw snapshot from Nillion chain
└── merkle-output.mainnet.json       # merkle tree + proofs

frontend/public/data/                 # copied by deploy step, baked into Docker image
├── deployment.json
└── merkle-output.json
```

## Access Control Summary

| Action | Who can do it |
|--------|---------------|
| Deploy contract | 01builders (deployer EOA) |
| Mint tokens to contract | Nillion (via NIL token's mint function) |
| Pause / unpause claims | operator (Nillion multisig) |
| Recover unclaimed NIL | operator (Nillion multisig), requires paused |
| Recover non-NIL ERC20 | operator (Nillion multisig) |
| Claim tokens | any user with a valid merkle proof + Cosmos signature |

The deployer retains **no privileges** after deployment. All admin operations are gated to the operator address set in the constructor.

## Notes

- NIL token uses 6 decimals. Snapshot units are `unil` (1 NIL = 1,000,000 unil).
- The mainnet NIL token (`0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47`) is hardcoded in the deploy script.
- `recoverUnclaimedTokens()` sends all remaining NIL from the MerkleClaim contract to the operator address.
- The operator address is immutable — it cannot be changed after deployment. Ensure the correct multisig address is provided before deploying.
