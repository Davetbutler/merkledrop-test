import { ethers } from "ethers";

let wallet: ethers.Wallet | null = null;

export function initializeSigner(privateKey: string): void {
  wallet = new ethers.Wallet(privateKey);
}

export function getSignerAddress(): string {
  if (!wallet) throw new Error("Signer not initialized");
  return wallet.address;
}

export async function signAuthorization(
  chainId: bigint,
  contractAddress: string,
  index: number,
  cosmosAddressHash: string,
  amount: string,
  destination: string,
  deadline: number
): Promise<string> {
  if (!wallet) throw new Error("Signer not initialized");

  const messageHash = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint256", "address", "uint256", "bytes32", "uint256", "address", "uint256"],
      [chainId, contractAddress, index, cosmosAddressHash, amount, destination, deadline]
    )
  );

  return wallet.signMessage(ethers.getBytes(messageHash));
}
