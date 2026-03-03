import { expect } from "chai";
import { ethers } from "hardhat";
import { TrustlessMerkleClaim, MockERC20 } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  generateCosmosKeyPair,
  signAdr036Message,
  buildClaimMessage,
  bytesToHex,
  CosmosKeyPair,
} from "./helpers/cosmos-signer";

describe("TrustlessMerkleClaim", function () {
  let token: MockERC20;
  let merkleDrop: TrustlessMerkleClaim;
  let owner: SignerWithAddress;
  let claimer: SignerWithAddress;
  let merkleRoot: string;
  let tree: StandardMerkleTree<[number, string, string]>;

  let testKeyPair: CosmosKeyPair;
  let testCosmosAddressHash: string;
  let merkleDropAddress: string;
  let networkChainId: bigint;
  const testAmount = "1000000000";
  const testIndex = 0;
  const bech32Prefix = "nillion";

  before(async function () {
    [owner, claimer] = await ethers.getSigners();

    // generate a test cosmos keypair
    testKeyPair = generateCosmosKeyPair();
    testCosmosAddressHash = ethers.keccak256(ethers.toUtf8Bytes(testKeyPair.cosmosAddress));

    // create merkle tree with the test cosmos address
    const leaves: [number, string, string][] = [
      [testIndex, testCosmosAddressHash, testAmount],
      [1, ethers.keccak256(ethers.toUtf8Bytes("nillion1abc")), "500000000"],
      [2, ethers.keccak256(ethers.toUtf8Bytes("nillion1def")), "2500000000"],
    ];

    tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);
    merkleRoot = tree.root;
  });

  beforeEach(async function () {
    const tokenFactory = await ethers.getContractFactory("MockERC20");
    token = (await tokenFactory.deploy()) as unknown as MockERC20;
    await token.waitForDeployment();

    const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
    merkleDrop = (await merkleDropFactory.deploy(
      await token.getAddress(),
      merkleRoot,
      bech32Prefix
    )) as unknown as TrustlessMerkleClaim;
    await merkleDrop.waitForDeployment();
    merkleDropAddress = await merkleDrop.getAddress();
    networkChainId = (await ethers.provider.getNetwork()).chainId;

    // mint tokens to the contract (simulates pre-funding)
    const totalClaimable = BigInt(testAmount) + 500000000n + 2500000000n;
    await token.mint(merkleDropAddress, totalClaimable);
  });

  describe("claim", function () {
    it("should mint tokens on valid claim with cosmos signature", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      // build and sign the claim message
      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      expect(await token.balanceOf(destination)).to.equal(0);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      )
        .to.emit(merkleDrop, "Claimed")
        .withArgs(testIndex, destination, testKeyPair.cosmosAddress, testAmount);

      expect(await merkleDrop.claimed(testIndex)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(testAmount);
    });

    it("should reject duplicate claims", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await merkleDrop.claim(
        testIndex,
        testAmount,
        proof,
        destination,
        bytesToHex(pubkey),
        bytesToHex(signature),
        testKeyPair.cosmosAddress
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");
    });

    it("should reject invalid merkle proof", async function () {
      const badProof = [ethers.ZeroHash];
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          badProof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject claim with wrong amount", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const wrongAmount = "9999999999";

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          wrongAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject mismatched pubkey and cosmos address", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      // generate a different keypair
      const differentKeyPair = generateCosmosKeyPair();

      // use the test keypair's address but different pubkey
      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature } = await signAdr036Message(differentKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(differentKeyPair.compressedPublicKey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress // claiming as testKeyPair but providing different pubkey
        )
      ).to.be.revertedWithCustomError(merkleDrop, "PubkeyAddressMismatch");
    });

    it("should reject invalid signature", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      // sign with a different keypair
      const differentKeyPair = generateCosmosKeyPair();
      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature } = await signAdr036Message(differentKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(testKeyPair.compressedPublicKey),
          bytesToHex(signature), // signature from different keypair
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject theft attempt when attacker signs victim claim", async function () {
      const proof = tree.getProof(testIndex);
      const attackerDestination = owner.address;

      // victim leaf in tree belongs to testKeyPair.cosmosAddress
      // attacker signs that message with a different private key
      const attackerKeyPair = generateCosmosKeyPair();
      const message = buildClaimMessage(
        testKeyPair.cosmosAddress,
        attackerDestination,
        merkleDropAddress,
        networkChainId
      );
      const { signature: attackerSignature } = await signAdr036Message(attackerKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          attackerDestination,
          bytesToHex(testKeyPair.compressedPublicKey),
          bytesToHex(attackerSignature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject signature for different destination", async function () {
      const proof = tree.getProof(testIndex);
      const signedDestination = claimer.address;
      const attackerDestination = owner.address;

      // sign for the claimer's address
      const message = buildClaimMessage(testKeyPair.cosmosAddress, signedDestination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      // try to claim to attacker's address
      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          attackerDestination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject when paused", async function () {
      await merkleDrop.pause();

      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "EnforcedPause");
    });

    it("should reject zero destination address", async function () {
      const proof = tree.getProof(testIndex);

      const message = buildClaimMessage(testKeyPair.cosmosAddress, ethers.ZeroAddress, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          ethers.ZeroAddress,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAddress");
    });

    it("should reject invalid pubkey length", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature } = await signAdr036Message(testKeyPair, message);

      // use invalid pubkey length (32 bytes instead of 33)
      const invalidPubkey = "0x" + "00".repeat(32);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          invalidPubkey,
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidPubkeyLength");
    });

    it("should reject invalid signature length", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { pubkey } = await signAdr036Message(testKeyPair, message);

      // use invalid signature length (63 bytes instead of 64)
      const invalidSignature = "0x" + "00".repeat(63);

      await expect(
        merkleDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          invalidSignature,
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignatureLength");
    });
  });

  describe("constructor validation", function () {
    it("should reject zero token address", async function () {
      const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      await expect(
        merkleDropFactory.deploy(ethers.ZeroAddress, merkleRoot, bech32Prefix)
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAddress");
    });

    it("should reject zero merkle root", async function () {
      const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      await expect(
        merkleDropFactory.deploy(await token.getAddress(), ethers.ZeroHash, bech32Prefix)
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroMerkleRoot");
    });

    it("should reject empty bech32 prefix", async function () {
      const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      await expect(
        merkleDropFactory.deploy(await token.getAddress(), merkleRoot, "")
      ).to.be.revertedWithCustomError(merkleDrop, "EmptyPrefix");
    });

    it("should set immutable merkle root", async function () {
      expect(await merkleDrop.merkleRoot()).to.equal(merkleRoot);
    });
  });

  describe("admin", function () {
    it("should allow owner to pause and unpause", async function () {
      await merkleDrop.pause();
      expect(await merkleDrop.paused()).to.be.true;

      await merkleDrop.unpause();
      expect(await merkleDrop.paused()).to.be.false;
    });
  });

  describe("multiple claims", function () {
    it("should allow claiming different indices", async function () {
      const proof0 = tree.getProof(testIndex);
      const destination = claimer.address;

      const message0 = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature: sig0, pubkey: pub0 } = await signAdr036Message(testKeyPair, message0);

      await merkleDrop.claim(
        testIndex,
        testAmount,
        proof0,
        destination,
        bytesToHex(pub0),
        bytesToHex(sig0),
        testKeyPair.cosmosAddress
      );

      expect(await merkleDrop.claimed(testIndex)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(testAmount);
    });

    it("should fail when contract has insufficient balance", async function () {
      // deploy a new merkleDrop with no funding
      const emptyDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      const emptyDrop = (await emptyDropFactory.deploy(
        await token.getAddress(),
        merkleRoot,
        bech32Prefix
      )) as unknown as TrustlessMerkleClaim;
      await emptyDrop.waitForDeployment();
      const emptyDropAddress = await emptyDrop.getAddress();
      const emptyDropChainId = (await ethers.provider.getNetwork()).chainId;

      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, emptyDropAddress, emptyDropChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await expect(
        emptyDrop.claim(
          testIndex,
          testAmount,
          proof,
          destination,
          bytesToHex(pubkey),
          bytesToHex(signature),
          testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(token, "ERC20InsufficientBalance");
    });
  });

  describe("double-claim prevention", function () {
    it("should reject re-claim to a different EVM address", async function () {
      const proof = tree.getProof(testIndex);

      // claim to claimer's address
      const message1 = buildClaimMessage(testKeyPair.cosmosAddress, claimer.address, merkleDropAddress, networkChainId);
      const { signature: sig1, pubkey: pub1 } = await signAdr036Message(testKeyPair, message1);

      await merkleDrop.claim(
        testIndex, testAmount, proof, claimer.address,
        bytesToHex(pub1), bytesToHex(sig1), testKeyPair.cosmosAddress
      );

      // re-sign for owner's address and try again
      const message2 = buildClaimMessage(testKeyPair.cosmosAddress, owner.address, merkleDropAddress, networkChainId);
      const { signature: sig2, pubkey: pub2 } = await signAdr036Message(testKeyPair, message2);

      await expect(
        merkleDrop.claim(
          testIndex, testAmount, proof, owner.address,
          bytesToHex(pub2), bytesToHex(sig2), testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");
    });

    it("should reject claim from different sender after index is claimed", async function () {
      const proof = tree.getProof(testIndex);

      // owner claims
      const message = buildClaimMessage(testKeyPair.cosmosAddress, claimer.address, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await merkleDrop.connect(owner).claim(
        testIndex, testAmount, proof, claimer.address,
        bytesToHex(pubkey), bytesToHex(signature), testKeyPair.cosmosAddress
      );

      // claimer tries the same claim from a different tx sender
      await expect(
        merkleDrop.connect(claimer).claim(
          testIndex, testAmount, proof, claimer.address,
          bytesToHex(pubkey), bytesToHex(signature), testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");
    });

    it("should track claimed status correctly across full flow", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      expect(await merkleDrop.claimed(testIndex)).to.be.false;

      const message = buildClaimMessage(testKeyPair.cosmosAddress, destination, merkleDropAddress, networkChainId);
      const { signature, pubkey } = await signAdr036Message(testKeyPair, message);

      await merkleDrop.claim(
        testIndex, testAmount, proof, destination,
        bytesToHex(pubkey), bytesToHex(signature), testKeyPair.cosmosAddress
      );

      expect(await merkleDrop.claimed(testIndex)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(testAmount);

      // second attempt with identical args
      await expect(
        merkleDrop.claim(
          testIndex, testAmount, proof, destination,
          bytesToHex(pubkey), bytesToHex(signature), testKeyPair.cosmosAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");

      // balance should not have changed
      expect(await token.balanceOf(destination)).to.equal(testAmount);
    });
  });
});
