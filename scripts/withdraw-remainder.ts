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

  const contractOperator: string = await merkleDrop.operator();

  if (contractOperator === ethers.ZeroAddress) {
    throw new Error("no operator set on contract");
  }

  if (signerAddress.toLowerCase() !== contractOperator.toLowerCase()) {
    throw new Error(
      `signer ${signerAddress} is not the operator (${contractOperator}) — only the operator can withdraw`,
    );
  }

  console.log(`Signer: ${signerAddress} (operator)`);

  // ensure paused before recovering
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

  console.log(`Recovering ${contractBalance.toString()} tokens to operator...`);
  const tx = await merkleDrop.recoverUnclaimedTokens();
  const receipt = await tx.wait();
  console.log(`Recovered in tx: ${receipt?.hash}`);

  const remaining: bigint = await token.balanceOf(deployment.merkleDrop);
  console.log(`Contract remaining: ${remaining.toString()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
