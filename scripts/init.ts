import { ethers } from "hardhat";
import { writeFileSync } from "fs";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, toUtf8Bytes } from "ethers";
import { mockSnapshot } from "./mock-snapshot";

const BECH32_PREFIX = "nillion";

async function main() {
  console.log("=== Trustless MerkleDrop Initialization ===\n");

  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  // step 1: generate merkle tree
  console.log("\n--- Step 1: Merkle Tree ---");
  const leaves = mockSnapshot.map((entry) => {
    const cosmosAddressHash = keccak256(toUtf8Bytes(entry.cosmosAddress));
    return [entry.index, cosmosAddressHash, entry.amount] as [number, string, string];
  });

  const tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);
  const merkleRoot = tree.root;
  console.log("Merkle root:", merkleRoot);

  const proofs = [];
  for (const [i, value] of tree.entries()) {
    const entry = mockSnapshot[i];
    proofs.push({
      index: value[0],
      cosmosAddress: entry.cosmosAddress,
      cosmosAddressHash: value[1],
      amount: value[2],
      proof: tree.getProof(i),
    });
  }

  writeFileSync("merkle-output.json", JSON.stringify({ root: merkleRoot, proofs }, null, 2));
  console.log("Written: merkle-output.json");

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
