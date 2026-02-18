import { ethers, network } from "hardhat";
import { loadDeployment } from "./lib/deployment";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
];

async function main() {
  const deployment = loadDeployment();
  if (!deployment) throw new Error("No deployment found for this network.");

  console.log(`Network: ${network.name}`);
  console.log(`MerkleDrop: ${deployment.merkleDrop}`);
  console.log(`Token: ${deployment.token}`);

  const [signer] = await ethers.getSigners();
  const signerAddress = await signer.getAddress();

  const token = new ethers.Contract(deployment.token, ERC20_ABI, signer);
  const merkleDrop = await ethers.getContractAt("TrustlessMerkleClaim", deployment.merkleDrop, signer);

  // Ensure paused before recovering
  const isPaused: boolean = await merkleDrop.paused();
  if (!isPaused) {
    console.log("Not paused; pausing first...");
    await (await merkleDrop.pause()).wait();
  }

  const contractBalance: bigint = await token.balanceOf(deployment.merkleDrop);
  if (contractBalance === 0n) {
    console.log("No remaining tokens to withdraw.");
    return;
  }

  const before = await token.balanceOf(signerAddress);
  console.log(`Withdrawing ${contractBalance.toString()} to ${signerAddress}...`);
  const tx = await merkleDrop.recoverUnclaimedTokens(signerAddress, contractBalance);
  const receipt = await tx.wait();
  console.log(`Withdrawn in tx: ${receipt?.hash}`);

  const after = await token.balanceOf(signerAddress);
  const remaining: bigint = await token.balanceOf(deployment.merkleDrop);
  console.log(`Deployer balance delta: ${(after - before).toString()}`);
  console.log(`Contract remaining: ${remaining.toString()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
