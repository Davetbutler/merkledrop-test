import { ethers, network } from "hardhat";
import type { Contract, Signer } from "ethers";
import { existsSync, readFileSync, copyFileSync, mkdirSync } from "fs";
import { MerkleOutput } from "./types";
import {
  BECH32_PREFIX,
  loadDeployment,
  saveDeployment,
  isDeployed,
  merkleOutputPath,
  networkDir,
  validateNetwork,
} from "./lib/deployment";

const MAINNET_NIL_TOKEN = "0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47";

function resolveTokenAddress(): string {
  if (process.env.NIL_TOKEN_ADDRESS) return process.env.NIL_TOKEN_ADDRESS;

  if (network.name === "mainnet" || network.name === "dev") {
    return MAINNET_NIL_TOKEN;
  }

  // check for token in existing deployment (e.g. sepolia test token)
  const existing = loadDeployment();
  if (existing?.token) return existing.token;

  throw new Error(
    `no token address configured for network "${network.name}". ` +
    `set NIL_TOKEN_ADDRESS env var or deploy a test token first:\n` +
    `  npx hardhat run scripts/deploy-test-token.ts --network ${network.name}`,
  );
}

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];

function loadMerkleOutputOrThrow(): MerkleOutput {
  const path = merkleOutputPath();
  if (!existsSync(path)) {
    throw new Error(
      `${path} not found — run prepare first:\n  npx hardhat run scripts/prepare.ts --network ${network.name}`,
    );
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

async function getDeployerAndToken(tokenAddress: string) {
  const tokenCode = await ethers.provider.getCode(tokenAddress);
  if (tokenCode === "0x") throw new Error(`no contract found at ${tokenAddress}`);

  const signers = await ethers.getSigners();
  if (signers.length === 0) throw new Error("no signer configured — set PRIVATE_KEY/env or hardhat config");

  const [deployer] = signers;
  const token = new ethers.Contract(tokenAddress, ERC20_ABI, deployer);
  return { deployer, token } as const;
}

async function logBalances(deployerAddress: string, token: Contract) {
  const ethBalance = await ethers.provider.getBalance(deployerAddress);
  if (ethBalance === 0n) throw new Error("deployer has no ETH — cannot pay for gas");
  console.log(`ETH balance: ${ethers.formatEther(ethBalance)}`);

  const nilBalance: bigint = await token.balanceOf(deployerAddress);
  console.log(`NIL balance: ${nilBalance}`);
  return nilBalance;
}

async function ensureDecimalsWarn(token: Contract) {
  try {
    const dec: number = await token.decimals();
    if (dec !== 6) {
      console.log(`WARNING: token decimals=${dec} (snapshot/amounts assume 6). Ensure units match.`);
    }
  } catch {
    // non-standard token ABI; skip decimals check
  }
}

async function reuseOrDeployMerkleDrop(
  existingAddress: string | undefined,
  merkleRoot: string,
  bech32Prefix: string,
  tokenAddress: string,
  operatorAddress: string,
  deployer: Signer,
  dryRun: boolean,
) {
  if (existingAddress && (await isDeployed(existingAddress))) {
    const existingDrop = await ethers.getContractAt("TrustlessMerkleClaim", existingAddress);
    const onChainRoot = await existingDrop.merkleRoot();
    if (onChainRoot !== merkleRoot) {
      throw new Error(
        `on-chain merkle root ${onChainRoot} doesn't match generated root ${merkleRoot}. delete ${networkDir()}/deployment.json to redeploy`,
      );
    }
    console.log(`TrustlessMerkleClaim (existing): ${existingAddress}`);
    return existingAddress;
  }

  if (dryRun) {
    console.log("[DRY RUN] Would deploy TrustlessMerkleClaim with:");
    console.log(`  token:        ${tokenAddress}`);
    console.log(`  merkleRoot:   ${merkleRoot}`);
    console.log(`  bech32Prefix: ${bech32Prefix}`);
    console.log(`  operator:     ${operatorAddress}`);
    const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
    const deployTx = await merkleDropFactory.getDeployTransaction(tokenAddress, merkleRoot, bech32Prefix, operatorAddress);
    const estimatedGas = await ethers.provider.estimateGas({ ...deployTx, from: await deployer.getAddress() });
    console.log(`  estimated gas: ${estimatedGas}`);
    return "0x" + "0".repeat(40);
  }

  const merkleDropFactory = (await ethers.getContractFactory("TrustlessMerkleClaim")).connect(deployer);
  const merkleDrop = await merkleDropFactory.deploy(tokenAddress, merkleRoot, bech32Prefix, operatorAddress);
  await merkleDrop.waitForDeployment();
  const address = await merkleDrop.getAddress();
  console.log(`TrustlessMerkleClaim (deployed): ${address}`);
  return address;
}

function copyFrontendData(merklePath: string) {
  const frontendDataDir = "frontend/public/data";
  mkdirSync(frontendDataDir, { recursive: true });
  copyFileSync(`${networkDir()}/deployment.json`, `${frontendDataDir}/deployment.json`);
  copyFileSync(merklePath, `${frontendDataDir}/merkle-output.json`);

  console.log("\nOutput files:");
  console.log(`  ${merklePath}`);
  console.log(`  ${networkDir()}/deployment.json`);
  console.log(`  ${frontendDataDir}/deployment.json`);
  console.log(`  ${frontendDataDir}/merkle-output.json`);
}

async function main() {
  const isFork = network.name === "dev";
  const dryRun = !!process.env.DRY_RUN;
  console.log(`=== Deploy Pipeline (${network.name})${isFork ? " (fork)" : ""}${dryRun ? " [DRY RUN]" : ""} ===\n`);
  if (dryRun) console.log("Dry-run mode: validation runs normally; deployment simulated.\n");

  const merklePath = merkleOutputPath();
  const merkleOutput = loadMerkleOutputOrThrow();
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  console.log("\n--- Stage 0: Validate Prerequisites ---");
  const chainId = await validateNetwork(isFork);

  const tokenAddress = resolveTokenAddress();
  const { deployer, token } = await getDeployerAndToken(tokenAddress);
  const deployerAddress = await deployer.getAddress();

  // resolve operator address: on mainnet require explicit OPERATOR_ADDRESS
  let operatorAddress: string;
  if (process.env.OPERATOR_ADDRESS) {
    operatorAddress = process.env.OPERATOR_ADDRESS;
    if (!ethers.isAddress(operatorAddress)) {
      throw new Error(`OPERATOR_ADDRESS is not a valid address: ${operatorAddress}`);
    }
  } else if (network.name === "mainnet") {
    throw new Error("OPERATOR_ADDRESS env var is required for mainnet deployment");
  } else {
    operatorAddress = deployerAddress;
  }

  console.log(`Deployer:  ${deployerAddress}`);
  console.log(`Operator:  ${operatorAddress}`);
  console.log(`Network:   ${network.name} (chain ${chainId})`);
  console.log(`NIL token: ${tokenAddress}`);

  await logBalances(deployerAddress, token);
  await ensureDecimalsWarn(token);

  console.log("\n--- Stage 3: Contract Deployment ---");
  console.log(`\nToken: ${tokenAddress}`);

  const existing = loadDeployment();
  const merkleDropAddress = await reuseOrDeployMerkleDrop(existing?.merkleDrop, merkleOutput.root, BECH32_PREFIX, tokenAddress, operatorAddress, deployer, dryRun);

  const totalClaimable = merkleOutput.proofs.reduce((sum, p) => sum + BigInt(p.amount), 0n);

  if (!dryRun) {
    saveDeployment({
      token: tokenAddress,
      merkleDrop: merkleDropAddress,
      bech32Prefix: BECH32_PREFIX,
      chainId: chainId.toString(),
      deployer: deployerAddress,
      operator: operatorAddress,
      totalClaimable: totalClaimable.toString(),
    });

    copyFrontendData(merklePath);
    console.log(`\n=== Deploy Complete (${network.name}) ===`);
    console.log("\nNext step: fund the contract with:");
    console.log(`  npx hardhat run scripts/fund.ts --network ${network.name}`);
  } else {
    console.log("\n=== Dry Run Complete — no transactions were sent ===");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
