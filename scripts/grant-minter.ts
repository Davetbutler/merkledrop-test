import { ethers } from "hardhat";
import { loadDeployment, isDeployed } from "./lib/deployment";

async function main() {
  const existing = loadDeployment();

  if (!existing?.token || !existing?.merkleDrop) {
    console.error("ERROR: deployment.json missing token or merkleDrop address. Run deploy-token and deploy-drop first.");
    process.exitCode = 1;
    return;
  }

  if (!(await isDeployed(existing.token)) || !(await isDeployed(existing.merkleDrop))) {
    console.error("ERROR: token or merkleDrop contract not found on-chain.");
    process.exitCode = 1;
    return;
  }

  const token = await ethers.getContractAt("NILToken", existing.token);
  console.log(`Setting ${existing.merkleDrop} as minter on ${existing.token}...`);
  const tx = await token.setMinter(existing.merkleDrop, true);
  await tx.wait();
  console.log("Minter granted");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
