import { ethers, network } from "hardhat";
import { loadDeployment, saveDeployment } from "./lib/deployment";

async function main() {
  if (network.name === "mainnet") {
    throw new Error("deploy-test-token is not intended for mainnet");
  }

  const [deployer] = await ethers.getSigners();
  console.log(`Deploying NILToken stub on ${network.name} with ${await deployer.getAddress()}`);

  const factory = await ethers.getContractFactory("NILToken");
  const token = await factory.deploy();
  await token.waitForDeployment();

  const address = await token.getAddress();
  console.log(`NILToken deployed: ${address}`);

  const existing = loadDeployment();
  saveDeployment({
    token: address,
    merkleDrop: existing?.merkleDrop ?? "",
    bech32Prefix: existing?.bech32Prefix ?? "nillion",
    chainId: existing?.chainId ?? (await ethers.provider.getNetwork()).chainId.toString(),
    deployer: existing?.deployer ?? await deployer.getAddress(),
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
