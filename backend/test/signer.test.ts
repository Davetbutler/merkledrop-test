import { initializeSigner, getSignerAddress, signAuthorization } from "../src/lib/signer";
import { ethers } from "ethers";

describe("signer", () => {
  const testPrivateKey = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  const expectedAddress = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

  beforeEach(() => {
    // re-initialize before each test to ensure clean state
    initializeSigner(testPrivateKey);
  });

  describe("initializeSigner", () => {
    it("should initialize with valid private key", () => {
      expect(() => initializeSigner(testPrivateKey)).not.toThrow();
    });

    it("should throw with invalid private key", () => {
      expect(() => initializeSigner("invalid")).toThrow();
    });
  });

  describe("getSignerAddress", () => {
    it("should return correct address", () => {
      const address = getSignerAddress();
      expect(address).toBe(expectedAddress);
    });

    it("should return checksummed address", () => {
      const address = getSignerAddress();
      expect(address).toBe(ethers.getAddress(address));
    });
  });

  describe("signAuthorization", () => {
    const chainId = 31337n;
    const contractAddress = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
    const index = 0;
    const cosmosAddressHash = ethers.keccak256(ethers.toUtf8Bytes("nillion1test"));
    const amount = "1000000000";
    const destination = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    const deadline = Math.floor(Date.now() / 1000) + 300;

    it("should produce valid EIP-191 signature", async () => {
      const signature = await signAuthorization(
        chainId,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      expect(signature).toMatch(/^0x[a-fA-F0-9]{130}$/);
    });

    it("should produce signature recoverable to signer address", async () => {
      const signature = await signAuthorization(
        chainId,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      // reconstruct the message hash
      const messageHash = ethers.keccak256(
        ethers.AbiCoder.defaultAbiCoder().encode(
          ["uint256", "address", "uint256", "bytes32", "uint256", "address", "uint256"],
          [chainId, contractAddress, index, cosmosAddressHash, amount, destination, deadline]
        )
      );

      // recover signer from EIP-191 signed message
      const recoveredAddress = ethers.verifyMessage(ethers.getBytes(messageHash), signature);
      expect(recoveredAddress).toBe(expectedAddress);
    });

    it("should produce different signatures for different parameters", async () => {
      const sig1 = await signAuthorization(
        chainId,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      const sig2 = await signAuthorization(
        chainId,
        contractAddress,
        index + 1, // different index
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      expect(sig1).not.toBe(sig2);
    });

    it("should produce different signatures for different chain IDs", async () => {
      const sig1 = await signAuthorization(
        31337n,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      const sig2 = await signAuthorization(
        1n, // mainnet
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        destination,
        deadline
      );

      expect(sig1).not.toBe(sig2);
    });

    it("should produce different signatures for different destinations", async () => {
      const sig1 = await signAuthorization(
        chainId,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
        deadline
      );

      const sig2 = await signAuthorization(
        chainId,
        contractAddress,
        index,
        cosmosAddressHash,
        amount,
        "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
        deadline
      );

      expect(sig1).not.toBe(sig2);
    });
  });
});
