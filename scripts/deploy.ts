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
} from "./lib/deployment";

const DEFAULT_NIL_TOKEN = "0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
];

// common storage slots for ERC20 _balances mapping
const BALANCE_SLOT_CANDIDATES = [
  // OZ ERC20Upgradeable v5 (ERC-7201 namespaced storage)
  "0x52c63247e1f47db19d5ce0460030c497f067ca4cebf71ba98eeadabe20bace00",
  // OZ ERC20 (non-upgradeable) — slot 0
  ethers.zeroPadValue("0x00", 32),
  // OZ ERC20Upgradeable v4 — slot 51
  ethers.zeroPadValue("0x33", 32),
];

// probes common storage layouts and sets the ERC20 balance for `account`.
// only works on a local fork (hardhat_setStorageAt must be available).
async function setERC20Balance(tokenAddress: string, account: string, amount: bigint): Promise<void> {
  const tokenContract = new ethers.Contract(
    tokenAddress,
    ["function balanceOf(address) view returns (uint256)"],
    ethers.provider,
  );

  for (const baseSlot of BALANCE_SLOT_CANDIDATES) {
    const slot = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [account, baseSlot]),
    );

    const before = await ethers.provider.getStorage(tokenAddress, slot);
    const value = ethers.zeroPadValue(ethers.toBeHex(amount), 32);
    await ethers.provider.send("hardhat_setStorageAt", [tokenAddress, slot, value]);

    const balance: bigint = await tokenContract.balanceOf(account);
    if (balance === amount) {
      console.log(`Set ${account} balance to ${amount} (storage slot base: ${baseSlot.slice(0, 10)}...)`);
      return;
    }

    // restore and try next candidate
    await ethers.provider.send("hardhat_setStorageAt", [tokenAddress, slot, before]);
  }

  throw new Error("could not find ERC20 balance storage slot — the token may use a non-standard layout");
}

type DeployContext = {
  isFork: boolean;
  dryRun: boolean;
  chainId: bigint;
  deployer: Signer;
  deployerAddress: string;
  token: Contract;
  tokenAddress: string;
  nilBalance: bigint;
  merkleOutput: MerkleOutput;
};

function loadMerkleOutputOrThrow(): MerkleOutput {
  const path = merkleOutputPath();
  if (!existsSync(path)) {
    throw new Error(
      `${path} not found — run prepare first:\n  npx hardhat run scripts/prepare.ts --network ${network.name}`,
    );
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

async function validateNetwork(isFork: boolean): Promise<bigint> {
  const chainId = (await ethers.provider.getNetwork()).chainId;
  if (chainId !== 1n && !isFork) {
    throw new Error(`expected mainnet (chain ID 1), got chain ID ${chainId}. run with mainnet network`);
  }
  return chainId;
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
  deployer: Signer,
  dryRun: boolean,
) {
  if (existingAddress && (await isDeployed(existingAddress))) {
    const existingDrop = await ethers.getContractAt("TrustlessMerkleDrop", existingAddress);
    const onChainRoot = await existingDrop.merkleRoot();
    if (onChainRoot !== merkleRoot) {
      throw new Error(
        `on-chain merkle root ${onChainRoot} doesn't match generated root ${merkleRoot}. delete ${networkDir()}/deployment.json to redeploy`,
      );
    }
    console.log(`TrustlessMerkleDrop (existing): ${existingAddress}`);
    return existingAddress;
  }

  if (dryRun) {
    console.log("[DRY RUN] Would deploy TrustlessMerkleDrop with:");
    console.log(`  token:        ${DEFAULT_NIL_TOKEN}`);
    console.log(`  merkleRoot:   ${merkleRoot}`);
    console.log(`  bech32Prefix: ${bech32Prefix}`);
    const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleDrop");
    const deployTx = await merkleDropFactory.getDeployTransaction(DEFAULT_NIL_TOKEN, merkleRoot, bech32Prefix);
    const estimatedGas = await ethers.provider.estimateGas({ ...deployTx, from: await deployer.getAddress() });
    console.log(`  estimated gas: ${estimatedGas}`);
    return "0x" + "0".repeat(40);
  }

  const merkleDropFactory = (await ethers.getContractFactory("TrustlessMerkleDrop")).connect(deployer);
  const merkleDrop = await merkleDropFactory.deploy(DEFAULT_NIL_TOKEN, merkleRoot, bech32Prefix);
  await merkleDrop.waitForDeployment();
  const address = await merkleDrop.getAddress();
  console.log(`TrustlessMerkleDrop (deployed): ${address}`);
  return address;
}

function totalClaimableAmount(merkle: MerkleOutput): bigint {
  return merkle.proofs.reduce((sum, p) => sum + BigInt(p.amount), 0n);
}

async function fundIfNeeded(
  token: Contract,
  merkleDropAddress: string,
  totalClaimable: bigint,
  deployerAddress: string,
  isFork: boolean,
  nilBalance: bigint,
) {
  const contractBalance: bigint = await token.balanceOf(merkleDropAddress);
  if (contractBalance >= totalClaimable) {
    console.log(`Contract already funded (${contractBalance} >= ${totalClaimable}), skipping`);
    return;
  }

  const needed = totalClaimable - contractBalance;
  if (isFork && nilBalance < needed) {
    console.log("Fork: deployer has insufficient NIL, setting balance via storage...");
    await setERC20Balance(await token.getAddress(), deployerAddress, needed);
  } else if (nilBalance < needed) {
    throw new Error(`deployer has ${nilBalance} NIL but needs ${needed} to fund the contract`);
  }

  const tx = await token.transfer(merkleDropAddress, needed);
  await tx.wait();
  console.log(`Transferred ${needed} NIL to ${merkleDropAddress}`);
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
  console.log(`=== Mainnet Deploy Pipeline${isFork ? " (fork)" : ""}${dryRun ? " [DRY RUN]" : ""} ===\n`);
  if (dryRun) console.log("Dry-run mode: validation runs normally; deployment/funding simulated.\n");

  const merklePath = merkleOutputPath();
  const merkleOutput = loadMerkleOutputOrThrow();
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  console.log("\n--- Stage 0: Validate Prerequisites ---");
  const chainId = await validateNetwork(isFork);

  const tokenAddress = DEFAULT_NIL_TOKEN;
  const { deployer, token } = await getDeployerAndToken(tokenAddress);
  const deployerAddress = await deployer.getAddress();

  console.log(`Deployer:  ${deployerAddress}`);
  console.log(`Network:   ${network.name} (chain ${chainId})`);
  console.log(`NIL token: ${tokenAddress}`);

  const nilBalance = await logBalances(deployerAddress, token);
  await ensureDecimalsWarn(token);

  console.log("\n--- Stage 3: Contract Deployment ---");
  console.log(`\nToken: ${tokenAddress} (existing mainnet token)`);
  console.log("\n--- Stage 3b: MerkleDrop ---");

  const existing = loadDeployment();
  const merkleDropAddress = await reuseOrDeployMerkleDrop(existing?.merkleDrop, merkleOutput.root, BECH32_PREFIX, deployer, dryRun);

  if (!dryRun) {
    saveDeployment({
      token: tokenAddress,
      merkleDrop: merkleDropAddress,
      merkleRoot: merkleOutput.root,
      bech32Prefix: BECH32_PREFIX,
      chainId: chainId.toString(),
      deployer: deployerAddress,
    });
  }

  console.log("\n--- Stage 3c: Fund Contract ---");
  const totalClaimable = totalClaimableAmount(merkleOutput);

  if (dryRun) {
    console.log("[DRY RUN] Would transfer NIL to MerkleDrop contract:");
    console.log(`  total claimable: ${totalClaimable}`);
    console.log(`  deployer NIL balance: ${nilBalance}`);
    if (nilBalance >= totalClaimable) console.log("  deployer has sufficient balance");
    else console.log(`  WARNING: deployer is short by ${totalClaimable - nilBalance} NIL`);
  } else {
    await fundIfNeeded(token, merkleDropAddress, totalClaimable, deployerAddress, isFork, nilBalance);
  }

  if (dryRun) {
    console.log("\n=== Dry Run Complete — no transactions were sent ===");
  } else {
    copyFrontendData(merklePath);
    console.log("\n=== Mainnet Deploy Complete ===");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
