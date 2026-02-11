import { ethers, network } from "hardhat";
import { loadDeployment, saveDeployment, isDeployed } from "./lib/deployment";

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId.toString();
  const existing = loadDeployment();

  // always deploy on anvil (fresh chain each time), reuse on other networks
  if (network.name !== "anvil" && existing?.token && await isDeployed(existing.token)) {
    console.log(`NILToken (existing): ${existing.token}`);
    return;
  }

  console.log("Deploying NILToken...");
  const tokenFactory = await ethers.getContractFactory("NILToken");
  const token = await tokenFactory.deploy();
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log(`NILToken (deployed): ${tokenAddress}`);

  saveDeployment({
    token: tokenAddress,
    merkleDrop: existing?.merkleDrop ?? "",
    merkleRoot: existing?.merkleRoot ?? "",
    bech32Prefix: existing?.bech32Prefix ?? "",
    chainId,
    deployer: deployer.address,
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
