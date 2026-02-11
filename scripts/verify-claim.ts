import { ethers } from "hardhat";
import { loadDeployment } from "./lib/deployment";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
];

async function main() {
  const address = process.env.ADDRESS;
  if (!address) {
    console.error("Usage: ADDRESS=0x... npx hardhat run scripts/verify-claim.ts --network <network>");
    process.exit(1);
  }

  const deployment = loadDeployment();
  if (!deployment) {
    console.error("No deployment found for this network.");
    process.exit(1);
  }

  const token = new ethers.Contract(deployment.token, ERC20_ABI, ethers.provider);
  const balance = await token.balanceOf(address);

  console.log(`Token:   ${deployment.token}`);
  console.log(`Address: ${address}`);
  console.log(`Balance: ${balance.toString()} (${(Number(balance) / 1e6).toLocaleString()} NIL)`);

  if (balance > 0n) {
    console.log("\nTokens received.");
  } else {
    console.log("\nNo tokens found at this address.");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
