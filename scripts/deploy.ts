import { ethers, network } from "hardhat";
import { execSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { MerkleOutput } from "./types";
import {
  BECH32_PREFIX,
  loadDeployment,
  saveDeployment,
  isDeployed,
  merkleOutputPath,
  networkDir,
} from "./lib/deployment";

const SNAPSHOT_PATH = "snapshot-balances.json";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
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

/// probes common storage layouts and sets the ERC20 balance for `account`.
/// only works on a local fork (hardhat_setStorageAt must be available).
async function setERC20Balance(
  tokenAddress: string,
  account: string,
  amount: bigint,
): Promise<void> {
  const tokenContract = new ethers.Contract(
    tokenAddress,
    ["function balanceOf(address) view returns (uint256)"],
    ethers.provider,
  );

  for (const baseSlot of BALANCE_SLOT_CANDIDATES) {
    const slot = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "bytes32"],
        [account, baseSlot],
      ),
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

  throw new Error(
    "could not find ERC20 balance storage slot — the token may use a non-standard layout",
  );
}

async function main() {
  const isFork = network.name === "mainnet-fork";
  console.log(`=== Mainnet Deploy Pipeline${isFork ? " (fork)" : ""} ===\n`);

  // --- stage 0: validate prerequisites ---
  console.log("--- Stage 0: Validate Prerequisites ---");

  const chainId = (await ethers.provider.getNetwork()).chainId;
  if (chainId !== 1n && !isFork) {
    throw new Error(
      `expected mainnet (chain ID 1), got chain ID ${chainId}. ` +
        `run with: npx hardhat run scripts/deploy.ts --network mainnet`
    );
  }

  const nilTokenAddress = process.env.NIL_TOKEN_ADDRESS;
  if (!nilTokenAddress) {
    throw new Error("NIL_TOKEN_ADDRESS env var is required (mainnet NIL token address)");
  }

  const tokenCode = await ethers.provider.getCode(nilTokenAddress);
  if (tokenCode === "0x") {
    throw new Error(`no contract found at NIL_TOKEN_ADDRESS=${nilTokenAddress}`);
  }

  const [deployer] = await ethers.getSigners();
  console.log(`Deployer:  ${deployer.address}`);
  console.log(`Network:   ${network.name} (chain ${chainId})`);
  console.log(`NIL token: ${nilTokenAddress}`);

  const ethBalance = await ethers.provider.getBalance(deployer.address);
  if (ethBalance === 0n) {
    throw new Error(`deployer has no ETH — cannot pay for gas`);
  }
  console.log(`ETH balance: ${ethers.formatEther(ethBalance)}`);

  const token = new ethers.Contract(nilTokenAddress, ERC20_ABI, deployer);
  const nilBalance: bigint = await token.balanceOf(deployer.address);
  console.log(`NIL balance: ${nilBalance}`);

  // --- stage 1: snapshot (resumable) ---
  console.log("\n--- Stage 1: Snapshot ---");

  if (existsSync(SNAPSHOT_PATH)) {
    console.log(`${SNAPSHOT_PATH} exists, skipping snapshot`);
  } else {
    console.log("fetching snapshot from Nillion chain...");
    const envArgs: string[] = [];
    if (process.env.NILLION_API_URL) {
      envArgs.push(`--api ${process.env.NILLION_API_URL}`);
    }
    if (process.env.SNAPSHOT_HEIGHT) {
      envArgs.push(`--height ${process.env.SNAPSHOT_HEIGHT}`);
    }
    execSync(`npx ts-node scripts/parse-snapshot.ts ${envArgs.join(" ")}`, {
      stdio: "inherit",
    });
    if (!existsSync(SNAPSHOT_PATH)) {
      throw new Error(`expected ${SNAPSHOT_PATH} after snapshot, but file not found`);
    }
  }

  // --- stage 2: merkle tree (resumable) ---
  console.log("\n--- Stage 2: Merkle Tree ---");

  const merklePath = merkleOutputPath();
  if (existsSync(merklePath)) {
    console.log(`${merklePath} exists, skipping merkle generation`);
  } else {
    console.log("generating merkle tree...");
    execSync(
      `npx ts-node scripts/generate-merkle-tree.ts ${SNAPSHOT_PATH}${isFork ? " --include-test-address" : ""} --output ${merklePath}`,
      { stdio: "inherit" }
    );
    if (!existsSync(merklePath)) {
      throw new Error(`expected ${merklePath} after generation, but file not found`);
    }
  }

  const merkleOutput: MerkleOutput = JSON.parse(readFileSync(merklePath, "utf-8"));
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  // --- stage 3: contract deployment (resumable) ---
  console.log("\n--- Stage 3: Contract Deployment ---");

  const existing = loadDeployment();

  // 3a: token — use existing mainnet token (validated in stage 0)
  console.log(`\nToken: ${nilTokenAddress} (existing mainnet token)`);

  // 3b: merkleDrop — reuse if deployed and merkle root matches
  console.log("\n--- Stage 3b: MerkleDrop ---");
  let merkleDropAddress: string;

  if (existing?.merkleDrop && (await isDeployed(existing.merkleDrop))) {
    const existingDrop = await ethers.getContractAt(
      "TrustlessMerkleDrop",
      existing.merkleDrop
    );
    const onChainRoot = await existingDrop.merkleRoot();
    if (onChainRoot !== merkleOutput.root) {
      throw new Error(
        `on-chain merkle root ${onChainRoot} doesn't match generated root ${merkleOutput.root}. ` +
          `delete ${networkDir()}/deployment.json to redeploy`
      );
    }
    merkleDropAddress = existing.merkleDrop;
    console.log(`TrustlessMerkleDrop (existing): ${merkleDropAddress}`);
  } else {
    const merkleDropFactory = (
      await ethers.getContractFactory("TrustlessMerkleDrop")
    ).connect(deployer);
    const merkleDrop = await merkleDropFactory.deploy(
      nilTokenAddress,
      merkleOutput.root,
      BECH32_PREFIX
    );
    await merkleDrop.waitForDeployment();
    merkleDropAddress = await merkleDrop.getAddress();
    console.log(`TrustlessMerkleDrop (deployed): ${merkleDropAddress}`);
  }

  // save deployment before funding so address isn't lost if transfer fails
  saveDeployment({
    token: nilTokenAddress,
    merkleDrop: merkleDropAddress,
    merkleRoot: merkleOutput.root,
    bech32Prefix: BECH32_PREFIX,
    chainId: chainId.toString(),
    deployer: deployer.address,
  });

  // 3c: fund the contract with NIL tokens
  console.log("\n--- Stage 3c: Fund Contract ---");
  const totalClaimable = merkleOutput.proofs.reduce(
    (sum, p) => sum + BigInt(p.amount), 0n
  );
  const contractBalance: bigint = await token.balanceOf(merkleDropAddress);

  if (contractBalance >= totalClaimable) {
    console.log(`Contract already funded (${contractBalance} >= ${totalClaimable}), skipping`);
  } else {
    const needed = totalClaimable - contractBalance;

    // on fork, give deployer tokens via storage manipulation if needed
    if (isFork && nilBalance < needed) {
      console.log("Fork: deployer has insufficient NIL, setting balance via storage...");
      await setERC20Balance(nilTokenAddress, deployer.address, needed);
    } else if (nilBalance < needed) {
      throw new Error(
        `deployer has ${nilBalance} NIL but needs ${needed} to fund the contract`
      );
    }

    const tx = await token.transfer(merkleDropAddress, needed);
    await tx.wait();
    console.log(`Transferred ${needed} NIL to ${merkleDropAddress}`);
  }

  console.log("\n=== Mainnet Deploy Complete ===");
  console.log("\nOutput files:");
  console.log(`  ${merkleOutputPath()}`);
  console.log(`  ${networkDir()}/deployment.json`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
