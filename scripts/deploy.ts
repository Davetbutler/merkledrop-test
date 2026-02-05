import { ethers } from "hardhat";
import { writeFileSync, existsSync } from "fs";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying with account:", deployer.address);

  if (!existsSync("merkle-output.json")) {
    console.error("merkle-output.json not found. Run 'npm run generate-merkle' first.");
    process.exit(1);
  }

  const merkleOutput = await import("../merkle-output.json");
  const merkleRoot = merkleOutput.root;
  console.log("Merkle root:", merkleRoot);

  // for local development, use the deployer as the trusted signer
  // in production, this should be a separate backend signing key
  const trustedSigner = process.env.TRUSTED_SIGNER || deployer.address;
  console.log("Trusted signer:", trustedSigner);

  // deploy token
  const tokenFactory = await ethers.getContractFactory("NILToken");
  const token = await tokenFactory.deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("NILToken deployed to:", tokenAddress);

  // deploy merkle drop
  const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
  const merkleDrop = await merkleDropFactory.deploy(tokenAddress, merkleRoot, trustedSigner);
  await merkleDrop.waitForDeployment();
  const merkleDropAddress = await merkleDrop.getAddress();
  console.log("MerkleDrop deployed to:", merkleDropAddress);

  // set merkle drop as minter
  await token.setMinter(merkleDropAddress, true);
  console.log("MerkleDrop set as minter on NILToken");

  const deployment = {
    token: tokenAddress,
    merkleDrop: merkleDropAddress,
    merkleRoot,
    trustedSigner,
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
