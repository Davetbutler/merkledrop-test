import { ethers } from "hardhat";

async function main() {
  const address = process.env.ADDRESS;
  const amountEth = process.env.AMOUNT_ETH || "1.0";

  if (!address) {
    throw new Error("Set ADDRESS=<0x...> to fund");
  }

  const [funder] = await ethers.getSigners();
  const provider = ethers.provider;

  const balance = await provider.getBalance(funder.address);
  console.log(`Funder ${funder.address} balance: ${ethers.formatEther(balance)} ETH`);

  const value = ethers.parseEther(amountEth);
  console.log(`Sending ${amountEth} ETH to ${address}...`);
  const tx = await funder.sendTransaction({ to: address as `0x${string}`, value });
  console.log(`Tx: ${tx.hash}`);
  await tx.wait();
  console.log("Done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

