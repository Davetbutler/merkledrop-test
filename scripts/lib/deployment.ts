import { ethers, network } from "hardhat";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";

export const BECH32_PREFIX = "nillion";

export interface Deployment {
  token: string;
  merkleDrop: string;
  merkleRoot: string;
  bech32Prefix: string;
  chainId: string;
  deployer: string;
}

export function networkDir(): string {
  return `deployments/${network.name}`;
}

export function networkDeploymentPath(): string {
  return `${networkDir()}/deployment.json`;
}

export function merkleOutputPath(): string {
  return `${networkDir()}/merkle-output.${network.name}.json`;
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
  const dir = networkDir();
  mkdirSync(dir, { recursive: true });
  const path = networkDeploymentPath();
  const json = JSON.stringify(deployment, null, 2);
  writeFileSync(path, json);
  console.log(`Written: ${path}`);
}

export async function isDeployed(address: string): Promise<boolean> {
  if (!address) return false;
  const code = await ethers.provider.getCode(address);
  return code !== "0x";
}
