import { ethers } from "hardhat";
import { writeFileSync, existsSync } from "fs";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying with account:", deployer.address);

  // read merkle root from generated file
  if (!existsSync("merkle-output.json")) {
    console.error("merkle-output.json not found. Run 'npm run generate-merkle' first.");
    process.exit(1);
  }

  const merkleOutput = await import("../merkle-output.json");
  const merkleRoot = merkleOutput.root;
  console.log("Merkle root:", merkleRoot);

  const factory = await ethers.getContractFactory("MerkleDrop");
  const contract = await factory.deploy(merkleRoot);
  await contract.waitForDeployment();

  const address = await contract.getAddress();
  console.log("MerkleDrop deployed to:", address);

  // write deployment info for frontend
  const deployment = {
    address,
    merkleRoot,
    chainId: (await ethers.provider.getNetwork()).chainId.toString(),
    deployer: deployer.address,
  };

  writeFileSync("deployment.json", JSON.stringify(deployment, null, 2));
  console.log("Deployment info written to deployment.json");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
