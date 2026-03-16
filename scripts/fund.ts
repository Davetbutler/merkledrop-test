import { ethers, network } from "hardhat";
import {
  loadDeployment,
  validateNetwork,
} from "./lib/deployment";

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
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

async function main() {
  const isFork = network.name === "dev";
  const isTestnet = network.name === "sepolia";
  console.log(`=== Fund MerkleClaim Contract${isFork ? " (fork)" : ""} ===\n`);

  await validateNetwork(isFork);

  const deployment = loadDeployment();
  if (!deployment) throw new Error("no deployment found — run deploy first");
  if (!deployment.totalClaimable) throw new Error("deployment.json missing totalClaimable — redeploy to populate it");

  const totalClaimable = BigInt(deployment.totalClaimable);
  const contractAddress = deployment.merkleDrop;

  const [signer] = await ethers.getSigners();
  const token = new ethers.Contract(deployment.token, ERC20_ABI, signer);

  console.log(`MerkleDrop: ${contractAddress}`);
  console.log(`Token:      ${deployment.token}`);

  const contractBalance: bigint = await token.balanceOf(contractAddress);
  console.log(`\nContract balance: ${contractBalance}`);
  console.log(`Total claimable:  ${totalClaimable}`);

  if (contractBalance >= totalClaimable) {
    console.log("Contract already fully funded, nothing to do.");
    return;
  }

  const needed = totalClaimable - contractBalance;
  console.log(`Needed:           ${needed}`);

  if (isFork) {
    // fork: set balance directly via storage manipulation
    console.log("Fork: setting contract balance via storage...");
    await setERC20Balance(deployment.token, contractAddress, totalClaimable);
  } else if (isTestnet) {
    // testnet: mint directly to the contract
    console.log("Testnet: minting test tokens to contract...");
    const mintTx = await token.mint(contractAddress, needed);
    await mintTx.wait();
    console.log(`Minted ${needed} tokens to ${contractAddress}`);
  } else {
    // mainnet: tokens must be minted externally (by Nillion via the token contract)
    throw new Error(
      `contract needs ${needed} more tokens.\n` +
      `on mainnet, tokens must be minted directly to the contract (${contractAddress}) via the token contract.`,
    );
  }

  const newBalance: bigint = await token.balanceOf(contractAddress);
  console.log(`\nContract balance: ${newBalance}`);
  console.log("\n=== Funding Complete ===");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
