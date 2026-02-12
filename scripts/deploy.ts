import { ethers, network } from "hardhat";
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
  const isFork = network.name === "dev";
  const dryRun = !!process.env.DRY_RUN;
  console.log(`=== Mainnet Deploy Pipeline${isFork ? " (fork)" : ""}${dryRun ? " [DRY RUN]" : ""} ===\n`);
  if (dryRun) {
    console.log("Dry-run mode: validation runs normally; stages 3b–3c will be simulated.\n");
  }

  // --- load merkle output (must exist — run prepare first) ---
  const merklePath = merkleOutputPath();
  if (!existsSync(merklePath)) {
    throw new Error(
      `${merklePath} not found — run prepare first:\n` +
        `  npx hardhat run scripts/prepare.ts --network ${network.name}`
    );
  }

  const merkleOutput: MerkleOutput = JSON.parse(readFileSync(merklePath, "utf-8"));
  console.log(`Merkle root: ${merkleOutput.root}`);
  console.log(`Proofs: ${merkleOutput.proofs.length} entries`);

  // --- stage 0: validate prerequisites ---
  console.log("\n--- Stage 0: Validate Prerequisites ---");

  const chainId = (await ethers.provider.getNetwork()).chainId;
  if (chainId !== 1n && !isFork) {
    throw new Error(
      `expected mainnet (chain ID 1), got chain ID ${chainId}. ` +
        `run with: npx hardhat run scripts/deploy.ts --network mainnet`
    );
  }

  const nilTokenAddress = DEFAULT_NIL_TOKEN;

  const tokenCode = await ethers.provider.getCode(nilTokenAddress);
  if (tokenCode === "0x") {
    throw new Error(`no contract found at ${nilTokenAddress}`);
  }

  const signers = await ethers.getSigners();
  if (signers.length === 0) {
    throw new Error(
      "no signer configured — set PRIVATE_KEY in env or hardhat network config"
    );
  }
  const [deployer] = signers;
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

  // optional sanity: warn if token decimals are not 6 (expected for NIL vs unil 1e6)
  try {
    const dec: number = await token.decimals();
    if (dec !== 6) {
      console.log(
        `WARNING: token decimals=${dec} (snapshot/amounts assume 6). Ensure units match.`,
      );
    }
  } catch {
    // non-standard token ABI; skip decimals check
  }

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
  } else if (dryRun) {
    console.log("[DRY RUN] Would deploy TrustlessMerkleDrop with:");
    console.log(`  token:        ${nilTokenAddress}`);
    console.log(`  merkleRoot:   ${merkleOutput.root}`);
    console.log(`  bech32Prefix: ${BECH32_PREFIX}`);
    const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleDrop");
    const deployTx = await merkleDropFactory.getDeployTransaction(
      nilTokenAddress,
      merkleOutput.root,
      BECH32_PREFIX,
    );
    const estimatedGas = await ethers.provider.estimateGas({
      ...deployTx,
      from: deployer.address,
    });
    console.log(`  estimated gas: ${estimatedGas}`);
    merkleDropAddress = "0x" + "0".repeat(40);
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

  if (!dryRun) {
    // save deployment before funding so address isn't lost if transfer fails
    saveDeployment({
      token: nilTokenAddress,
      merkleDrop: merkleDropAddress,
      merkleRoot: merkleOutput.root,
      bech32Prefix: BECH32_PREFIX,
      chainId: chainId.toString(),
      deployer: deployer.address,
    });
  }

  // 3c: fund the contract with NIL tokens
  console.log("\n--- Stage 3c: Fund Contract ---");
  const totalClaimable = merkleOutput.proofs.reduce(
    (sum, p) => sum + BigInt(p.amount), 0n
  );

  if (dryRun) {
    console.log("[DRY RUN] Would transfer NIL to MerkleDrop contract:");
    console.log(`  total claimable: ${totalClaimable}`);
    console.log(`  deployer NIL balance: ${nilBalance}`);
    if (nilBalance >= totalClaimable) {
      console.log("  deployer has sufficient balance");
    } else {
      console.log(`  WARNING: deployer is short by ${totalClaimable - nilBalance} NIL`);
    }
  } else {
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
  }

  if (dryRun) {
    console.log("\n=== Dry Run Complete — no transactions were sent ===");
  } else {
    // copy deployment data to frontend public/data/ for serving
    const frontendDataDir = "frontend/public/data";
    mkdirSync(frontendDataDir, { recursive: true });
    copyFileSync(`${networkDir()}/deployment.json`, `${frontendDataDir}/deployment.json`);
    copyFileSync(merkleOutputPath(), `${frontendDataDir}/merkle-output.json`);

    console.log("\n=== Mainnet Deploy Complete ===");
    console.log("\nOutput files:");
    console.log(`  ${merkleOutputPath()}`);
    console.log(`  ${networkDir()}/deployment.json`);
    console.log(`  ${frontendDataDir}/deployment.json`);
    console.log(`  ${frontendDataDir}/merkle-output.json`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
