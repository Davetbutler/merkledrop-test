import { expect } from "chai";
import { ethers } from "hardhat";
import { MerkleDrop, NILToken } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { Point } from "@noble/secp256k1";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("MerkleDrop", function () {
  let token: NILToken;
  let merkleDrop: MerkleDrop;
  let owner: SignerWithAddress;
  let claimer: SignerWithAddress;
  let merkleRoot: string;
  let tree: StandardMerkleTree<[number, string, string]>;

  const testPrivateKey = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
  let testPubkeyUncompressed: string;

  const testAmount = "1000000000";
  const testIndex = 0;

  before(async function () {
    [owner, claimer] = await ethers.getSigners();

    const wallet = new ethers.Wallet(testPrivateKey);
    const compressedPubkey = wallet.signingKey.compressedPublicKey;
    const point = Point.fromHex(compressedPubkey.slice(2));
    testPubkeyUncompressed = "0x" + point.toHex(false).slice(2);

    const leaves: [number, string, string][] = [
      [testIndex, testPubkeyUncompressed, testAmount],
      [1, "0x" + "ab".repeat(64), "500000000"],
      [2, "0x" + "cd".repeat(64), "2500000000"],
    ];

    tree = StandardMerkleTree.of(leaves, ["uint256", "bytes", "uint256"]);
    merkleRoot = tree.root;
  });

  beforeEach(async function () {
    const tokenFactory = await ethers.getContractFactory("NILToken");
    token = await tokenFactory.deploy() as unknown as NILToken;
    await token.waitForDeployment();

    const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
    merkleDrop = await merkleDropFactory.deploy(
      await token.getAddress(),
      merkleRoot
    ) as unknown as MerkleDrop;
    await merkleDrop.waitForDeployment();

    await token.setMinter(await merkleDrop.getAddress(), true);
  });

  describe("claim", function () {
    it("should mint tokens on valid claim", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, destination);
      const wallet = new ethers.Wallet(testPrivateKey);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      expect(await token.balanceOf(destination)).to.equal(0);

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, destination, signature)
      )
        .to.emit(merkleDrop, "Claimed")
        .withArgs(testIndex, destination, testAmount);

      expect(await merkleDrop.claimed(testIndex)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(testAmount);
    });

    it("should reject duplicate claims", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, destination);
      const wallet = new ethers.Wallet(testPrivateKey);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      await merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, destination, signature);

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, destination, signature)
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");
    });

    it("should reject invalid merkle proof", async function () {
      const badProof = [ethers.ZeroHash];
      const destination = claimer.address;

      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, destination);
      const wallet = new ethers.Wallet(testPrivateKey);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, badProof, destination, signature)
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject claim with wrong amount", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const wrongAmount = "9999999999";

      const wallet = new ethers.Wallet(testPrivateKey);
      const messageHash = await merkleDrop.getMessageHash(testIndex, wrongAmount, destination);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, wrongAmount, proof, destination, signature)
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject invalid signature", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const wrongWallet = ethers.Wallet.createRandom();
      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, destination);
      const badSignature = await wrongWallet.signMessage(ethers.getBytes(messageHash));

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, destination, badSignature)
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject claim with different destination than signed", async function () {
      const proof = tree.getProof(testIndex);
      const signedDestination = claimer.address;
      const attackerDestination = owner.address;

      const wallet = new ethers.Wallet(testPrivateKey);
      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, signedDestination);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, attackerDestination, signature)
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject when paused", async function () {
      await merkleDrop.pause();

      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const messageHash = await merkleDrop.getMessageHash(testIndex, testAmount, destination);
      const wallet = new ethers.Wallet(testPrivateKey);
      const signature = await wallet.signMessage(ethers.getBytes(messageHash));

      await expect(
        merkleDrop.claim(testIndex, testPubkeyUncompressed, testAmount, proof, destination, signature)
      ).to.be.revertedWithCustomError(merkleDrop, "EnforcedPause");
    });
  });

  describe("admin", function () {
    it("should allow owner to update merkle root", async function () {
      const newRoot = ethers.keccak256(ethers.toUtf8Bytes("new root"));
      await expect(merkleDrop.setMerkleRoot(newRoot))
        .to.emit(merkleDrop, "MerkleRootUpdated")
        .withArgs(merkleRoot, newRoot);

      expect(await merkleDrop.merkleRoot()).to.equal(newRoot);
    });

    it("should reject non-owner updating merkle root", async function () {
      const newRoot = ethers.keccak256(ethers.toUtf8Bytes("new root"));
      await expect(
        merkleDrop.connect(claimer).setMerkleRoot(newRoot)
      ).to.be.revertedWithCustomError(merkleDrop, "OwnableUnauthorizedAccount");
    });

    it("should allow owner to pause and unpause", async function () {
      await merkleDrop.pause();
      expect(await merkleDrop.paused()).to.be.true;

      await merkleDrop.unpause();
      expect(await merkleDrop.paused()).to.be.false;
    });
  });

  describe("pubkeyToAddress", function () {
    it("should derive correct address from pubkey", async function () {
      const wallet = new ethers.Wallet(testPrivateKey);
      const expectedAddress = wallet.address;

      const derivedAddress = await merkleDrop.pubkeyToAddress(testPubkeyUncompressed);
      expect(derivedAddress).to.equal(expectedAddress);
    });

    it("should reject invalid pubkey length", async function () {
      const shortPubkey = "0x" + "ab".repeat(32);
      await expect(merkleDrop.pubkeyToAddress(shortPubkey)).to.be.revertedWith("Invalid pubkey length");
    });
  });
});

describe("NILToken", function () {
  let token: NILToken;
  let owner: SignerWithAddress;
  let minter: SignerWithAddress;
  let user: SignerWithAddress;

  beforeEach(async function () {
    [owner, minter, user] = await ethers.getSigners();

    const factory = await ethers.getContractFactory("NILToken");
    token = await factory.deploy() as unknown as NILToken;
    await token.waitForDeployment();
  });

  it("should have correct name and symbol", async function () {
    expect(await token.name()).to.equal("Nillion");
    expect(await token.symbol()).to.equal("NIL");
  });

  it("should allow owner to set minter", async function () {
    await expect(token.setMinter(minter.address, true))
      .to.emit(token, "MinterUpdated")
      .withArgs(minter.address, true);

    expect(await token.minters(minter.address)).to.be.true;
  });

  it("should allow minter to mint tokens", async function () {
    await token.setMinter(minter.address, true);

    const amount = ethers.parseEther("100");
    await token.connect(minter).mint(user.address, amount);

    expect(await token.balanceOf(user.address)).to.equal(amount);
  });

  it("should reject mint from non-minter", async function () {
    const amount = ethers.parseEther("100");
    await expect(
      token.connect(user).mint(user.address, amount)
    ).to.be.revertedWithCustomError(token, "NotMinter");
  });

  it("should reject non-owner setting minter", async function () {
    await expect(
      token.connect(user).setMinter(minter.address, true)
    ).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });
});
