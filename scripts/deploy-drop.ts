import { ethers } from "hardhat";
import { readFileSync } from "fs";
import { MerkleOutput } from "./types";
import { BECH32_PREFIX, loadDeployment, saveDeployment, isDeployed, merkleOutputPath } from "./lib/deployment";

async function main() {
  const reuse = process.argv.includes("--reuse");
  const [deployer] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();
  const existing = loadDeployment();

  if (!existing?.token) {
    console.error("ERROR: no token address found. Run deploy-token first.");
    process.exitCode = 1;
    return;
  }

  if (!(await isDeployed(existing.token))) {
    console.error(`ERROR: no contract at token address ${existing.token}`);
    process.exitCode = 1;
    return;
  }

  if (reuse && existing.merkleDrop && await isDeployed(existing.merkleDrop)) {
    console.log(`TrustlessMerkleDrop (existing): ${existing.merkleDrop}`);
    return;
  }

  const merkleOutput: MerkleOutput = JSON.parse(readFileSync(merkleOutputPath(), "utf-8"));
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  console.log("Deploying TrustlessMerkleDrop...");
  const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleDrop");
  const merkleDrop = await merkleDropFactory.deploy(existing.token, merkleOutput.root, BECH32_PREFIX);
  await merkleDrop.waitForDeployment();
  const merkleDropAddress = await merkleDrop.getAddress();
  console.log(`TrustlessMerkleDrop (deployed): ${merkleDropAddress}`);

  saveDeployment({
    ...existing,
    merkleDrop: merkleDropAddress,
    merkleRoot: merkleOutput.root,
    bech32Prefix: BECH32_PREFIX,
    chainId,
    deployer: deployer.address,
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
