import { ethers } from "hardhat";
import { readFileSync, writeFileSync } from "fs";
import { MerkleOutput } from "./types";

const BECH32_PREFIX = "nillion";

async function main() {
  console.log("=== Trustless MerkleDrop Initialization ===\n");

  // TODO: verify deployer is the intended address before production deployment.
  // the deployer becomes the contract owner (can pause/unpause the merkle drop).
  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  // step 1: read pre-generated merkle tree
  console.log("\n--- Step 1: Merkle Tree ---");
  const merkleOutput: MerkleOutput = JSON.parse(readFileSync("merkle-output.json", "utf-8"));
  const merkleRoot = merkleOutput.root;
  console.log("Merkle root:", merkleRoot);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  // step 2: deploy contracts
  console.log("\n--- Step 2: Deploy Contracts ---");

  const tokenFactory = await ethers.getContractFactory("NILToken");
  const token = await tokenFactory.deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("NILToken:", tokenAddress);

  const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleDrop");
  const merkleDrop = await merkleDropFactory.deploy(tokenAddress, merkleRoot, BECH32_PREFIX);
  await merkleDrop.waitForDeployment();
  const merkleDropAddress = await merkleDrop.getAddress();
  console.log("TrustlessMerkleDrop:", merkleDropAddress);

  await token.setMinter(merkleDropAddress, true);
  console.log("TrustlessMerkleDrop set as minter");

  // step 3: write deployment file
  console.log("\n--- Step 3: Deployment Config ---");
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();

  const deployment = {
    token: tokenAddress,
    merkleDrop: merkleDropAddress,
    merkleRoot,
    bech32Prefix: BECH32_PREFIX,
    chainId,
    deployer: deployer.address,
  };

  writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
  console.log("Written: deployment.json");

  console.log("\n=== Initialization Complete ===");
  console.log("\nThis is a trustless deployment - no backend required!");
  console.log("\nNext steps:");
  console.log("1. Start frontend: npm run frontend");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
