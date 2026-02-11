import { ethers, network } from "hardhat";
import { readFileSync } from "fs";
import { MerkleOutput } from "./types";
import { BECH32_PREFIX, loadDeployment, saveDeployment, isDeployed, merkleOutputPath } from "./lib/deployment";

async function main() {
  console.log("=== Trustless MerkleDrop Initialization ===\n");

  const [deployer] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Network: ${network.name} (chain ${chainId})`);

  const existing = loadDeployment();

  // phase 1: deploy token
  // always deploy on anvil (fresh chain), reuse on other networks
  console.log("\n--- Phase 1: Deploy Token ---");
  let tokenAddress: string;

  if (network.name !== "anvil" && existing?.token && await isDeployed(existing.token)) {
    tokenAddress = existing.token;
    console.log(`NILToken (existing): ${tokenAddress}`);
  } else {
    const tokenFactory = await ethers.getContractFactory("NILToken");
    const token = await tokenFactory.deploy();
    await token.waitForDeployment();
    tokenAddress = await token.getAddress();
    console.log(`NILToken (deployed): ${tokenAddress}`);
  }

  // phase 2: deploy merkle drop (always deploy fresh in init)
  console.log("\n--- Phase 2: Deploy MerkleDrop ---");
  const merkleOutput: MerkleOutput = JSON.parse(readFileSync(merkleOutputPath(), "utf-8"));
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleDrop");
  const merkleDrop = await merkleDropFactory.deploy(tokenAddress, merkleOutput.root, BECH32_PREFIX);
  await merkleDrop.waitForDeployment();
  const merkleDropAddress = await merkleDrop.getAddress();
  console.log(`TrustlessMerkleDrop (deployed): ${merkleDropAddress}`);

  // phase 3: fund contract
  console.log("\n--- Phase 3: Fund Contract ---");
  const token = await ethers.getContractAt("NILToken", tokenAddress);
  const minterRole = await token.MINTER_ROLE();
  await token.grantRole(minterRole, deployer.address);
  const totalClaimable = merkleOutput.proofs.reduce(
    (sum, p) => sum + BigInt(p.amount), 0n
  );
  await token.mint(merkleDropAddress, totalClaimable);
  await token.revokeRole(minterRole, deployer.address);
  console.log(`Funded ${merkleDropAddress} with ${totalClaimable} tokens`);

  // write deployment config
  saveDeployment({
    token: tokenAddress,
    merkleDrop: merkleDropAddress,
    merkleRoot: merkleOutput.root,
    bech32Prefix: BECH32_PREFIX,
    chainId,
    deployer: deployer.address,
  });

  console.log("\n=== Initialization Complete ===");
  console.log("\nNext steps:");
  console.log("1. Start frontend: npm run frontend");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
