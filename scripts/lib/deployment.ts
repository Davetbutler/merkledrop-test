import { ethers, network } from "hardhat";
import { readFileSync, writeFileSync, existsSync } from "fs";

export const BECH32_PREFIX = "nillion";

export interface Deployment {
  token: string;
  merkleDrop: string;
  merkleRoot: string;
  bech32Prefix: string;
  chainId: string;
  deployer: string;
}

export function networkDeploymentPath(): string {
  return `${network.name}.deployment.json`;
}

export function loadDeployment(): Deployment | null {
  const path = networkDeploymentPath();
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return null;
  }
}

export function saveDeployment(deployment: Deployment): void {
  const networkPath = networkDeploymentPath();
  const json = JSON.stringify(deployment, null, 2);
  writeFileSync(networkPath, json);
  writeFileSync("deployment.json", json);
  console.log(`Written: ${networkPath}, deployment.json`);
}

export async function isDeployed(address: string): Promise<boolean> {
  if (!address) return false;
  const code = await ethers.provider.getCode(address);
  return code !== "0x";
}
