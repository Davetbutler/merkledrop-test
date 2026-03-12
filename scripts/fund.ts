import { ethers, network } from "hardhat";
import { existsSync, readFileSync } from "fs";
import { MerkleOutput } from "./types";
import {
  loadDeployment,
  saveDeployment,
  merkleOutputPath,
  validateNetwork,
} from "./lib/deployment";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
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

function loadMerkleOutputOrThrow(): MerkleOutput {
  const path = merkleOutputPath();
  if (!existsSync(path)) {
    throw new Error(
      `${path} not found — run prepare first:\n  npx hardhat run scripts/prepare.ts --network ${network.name}`,
    );
  }
  return JSON.parse(readFileSync(path, "utf-8"));
}

function totalClaimableAmount(merkle: MerkleOutput): bigint {
  return merkle.proofs.reduce((sum, p) => sum + BigInt(p.amount), 0n);
}

async function main() {
  const isFork = network.name === "dev";
  console.log(`=== Fund MerkleClaim Contract${isFork ? " (fork)" : ""} ===\n`);

  await validateNetwork(isFork);

  const deployment = loadDeployment();
  if (!deployment) throw new Error("no deployment found — run deploy first");

  const merkleOutput = loadMerkleOutputOrThrow();
  const totalClaimable = totalClaimableAmount(merkleOutput);

  const [funder] = await ethers.getSigners();
  const funderAddress = await funder.getAddress();
  const token = new ethers.Contract(deployment.token, ERC20_ABI, funder);
  const merkleDropBase = await ethers.getContractAt("TrustlessMerkleClaim", deployment.merkleDrop);
  const merkleDrop = merkleDropBase.connect(funder);

  console.log(`MerkleDrop: ${deployment.merkleDrop}`);
  console.log(`Token:      ${deployment.token}`);
  console.log(`Funder:     ${funderAddress}`);

  const contractBalance: bigint = await token.balanceOf(deployment.merkleDrop);
  console.log(`\nContract balance: ${contractBalance}`);
  console.log(`Total claimable:  ${totalClaimable}`);

  if (contractBalance >= totalClaimable) {
    console.log("Contract already fully funded, nothing to do.");
    return;
  }

  const needed = totalClaimable - contractBalance;
  console.log(`Needed:           ${needed}`);

  let funderBalance: bigint = await token.balanceOf(funderAddress);
  const isTestnet = network.name === "sepolia";

  if (isFork && funderBalance < needed) {
    console.log("Fork: funder has insufficient NIL, setting balance via storage...");
    await setERC20Balance(deployment.token, funderAddress, needed);
    funderBalance = needed;
  } else if (isTestnet && funderBalance < needed) {
    console.log("Testnet: minting test tokens to funder...");
    const mintTx = await token.mint(funderAddress, needed - funderBalance);
    await mintTx.wait();
    funderBalance = await token.balanceOf(funderAddress);
    console.log(`Minted. Funder balance: ${funderBalance}`);
  } else if (funderBalance < needed) {
    throw new Error(`funder has ${funderBalance} NIL but needs ${needed}`);
  }

  console.log(`\nApproving ${needed} NIL for contract...`);
  const approveTx = await token.approve(deployment.merkleDrop, needed);
  await approveTx.wait();

  console.log(`Calling fund(${needed})...`);
  const fundTx = await merkleDrop.fund(needed);
  await fundTx.wait();

  // verify
  const onChainFunder: string = await merkleDrop.funder();
  const newBalance: bigint = await token.balanceOf(deployment.merkleDrop);
  console.log(`\nOn-chain funder: ${onChainFunder}`);
  console.log(`Contract balance: ${newBalance}`);

  if (onChainFunder.toLowerCase() !== funderAddress.toLowerCase()) {
    throw new Error(`funder mismatch: expected ${funderAddress}, got ${onChainFunder}`);
  }

  // update deployment with funder
  saveDeployment({ ...deployment, funder: funderAddress });
  console.log("\n=== Funding Complete ===");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
