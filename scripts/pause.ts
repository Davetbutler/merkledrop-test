import { ethers, network } from "hardhat";
import { loadDeployment } from "./lib/deployment";

async function main() {
  const deployment = loadDeployment();
  if (!deployment) throw new Error("No deployment found for this network.");

  console.log(`Network: ${network.name}`);
  console.log(`MerkleDrop: ${deployment.merkleDrop}`);

  const [signer] = await ethers.getSigners();
  const merkleDrop = await ethers.getContractAt("TrustlessMerkleDrop", deployment.merkleDrop, signer);

  const isPaused: boolean = await merkleDrop.paused();
  if (isPaused) {
    console.log("Contract already paused.");
    return;
  }

  const tx = await merkleDrop.pause();
  const receipt = await tx.wait();
  console.log(`Paused in tx: ${receipt?.hash}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

