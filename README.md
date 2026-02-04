# nillion-merkledrop

Token migration from Cosmos (nilchain) to EVM using on-chain merkle claims.

## Overview

Users can claim their tokens by:
1. Proving ownership of their Cosmos address (via signature)
2. Providing a merkle proof of their allocation

The contract verifies both the signature and merkle proof on-chain before minting tokens.

## Setup

```bash
npm install
```

## Scripts

### Compile contracts

```bash
npm run compile
```

### Generate merkle tree

Generates the merkle root and proofs from snapshot data.

```bash
npm run generate-merkle
```

This outputs `merkle-output.json` containing:
- `root`: the merkle root to deploy with the contract
- `proofs`: array of claim proofs for each address

### Run tests

```bash
npm test
```

## Project Structure

```
├── contracts/           # solidity contracts
├── scripts/
│   ├── types.ts         # typescript type definitions
│   ├── mock-snapshot.ts # mock data for testing
│   └── generate-merkle-tree.ts
├── test/                # contract tests
└── merkle-output.json   # generated (gitignored)
```

## How the Merkle Tree Works

1. Each claimant is a leaf: `hash(index, pubkey, amount)`
2. Leaves are paired and hashed up to a single root
3. Only the root (32 bytes) is stored on-chain
4. To claim, users provide their data + a proof (sibling hashes)
5. The contract recomputes the root and verifies it matches

## Claim Flow

1. User connects Cosmos wallet (Keplr) + EVM wallet
2. Frontend looks up their proof from `merkle-output.json`
3. User signs a message with their Cosmos wallet
4. User submits claim tx with: signature, pubkey, amount, proof
5. Contract verifies signature + proof, mints tokens
