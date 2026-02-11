import { ethers } from "hardhat";
import { loadDeployment } from "./lib/deployment";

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

  const token = await ethers.getContractAt("NILToken", deployment.token);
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
