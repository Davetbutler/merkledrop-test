import { ethers } from "hardhat";
import { writeFileSync } from "fs";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, toUtf8Bytes } from "ethers";
import { mockSnapshot } from "./mock-snapshot";

async function main() {
  console.log("=== Nilchain Drop Initialization ===\n");

  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  // step 1: generate backend signer
  console.log("\n--- Step 1: Backend Signer ---");
  let signerPrivateKey: string;
  let signerAddress: string;

  if (process.env.BACKEND_PRIVATE_KEY) {
    signerPrivateKey = process.env.BACKEND_PRIVATE_KEY;
    const wallet = new ethers.Wallet(signerPrivateKey);
    signerAddress = wallet.address;
    console.log("Using existing signer from BACKEND_PRIVATE_KEY:", signerAddress);
  } else {
    const wallet = ethers.Wallet.createRandom();
    signerPrivateKey = wallet.privateKey.slice(2);
    signerAddress = wallet.address;
    console.log("Generated new signer:", signerAddress);
  }

  // step 2: generate merkle tree
  console.log("\n--- Step 2: Merkle Tree ---");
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

  // step 3: deploy contracts
  console.log("\n--- Step 3: Deploy Contracts ---");

  const tokenFactory = await ethers.getContractFactory("NILToken");
  const token = await tokenFactory.deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("NILToken:", tokenAddress);

  const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
  const merkleDrop = await merkleDropFactory.deploy(tokenAddress, merkleRoot, signerAddress);
  await merkleDrop.waitForDeployment();
  const merkleDropAddress = await merkleDrop.getAddress();
  console.log("MerkleDrop:", merkleDropAddress);

  await token.setMinter(merkleDropAddress, true);
  console.log("MerkleDrop set as minter");

  // step 4: write deployment file
  console.log("\n--- Step 4: Deployment Config ---");
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();

  const deployment = {
    token: tokenAddress,
    merkleDrop: merkleDropAddress,
    merkleRoot,
    trustedSigner: signerAddress,
    chainId,
    deployer: deployer.address,
  };

  writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
  console.log("Written: deployment.json");

  // step 5: output backend .env
  console.log("\n--- Backend .env Configuration ---");
  console.log(`BACKEND_PRIVATE_KEY=${signerPrivateKey}`);
  console.log(`MERKLE_DROP_ADDRESS=${merkleDropAddress}`);
  console.log(`CHAIN_ID=${chainId}`);

  // write backend .env (always overwrite to match deployment)
  const backendEnvPath = "backend/.env";
  const envContent = `BACKEND_PRIVATE_KEY=${signerPrivateKey}
MERKLE_DROP_ADDRESS=${merkleDropAddress}
CHAIN_ID=${chainId}
AUTHORIZATION_TTL=300
`;
  writeFileSync(backendEnvPath, envContent);
  console.log("\nWritten: backend/.env");

  console.log("\n=== Initialization Complete ===");
  console.log("\nNext steps:");
  console.log("1. Start backend: npm run backend");
  console.log("2. Start frontend: npm run frontend");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
