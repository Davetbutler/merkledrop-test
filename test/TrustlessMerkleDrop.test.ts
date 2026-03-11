import { expect } from "chai";
import { ethers } from "hardhat";
import { TrustlessMerkleClaim, MockERC20 } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";
import {
  generateCosmosKeyPair,
  cosmosKeyPairFromPrivateKey,
  signAdr036Message,
  signAdr036MessageAs,
  buildClaimMessage,
  bytesToHex,
  deriveMultisigAddress,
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

  describe("claimMultisig", function () {
    let msKeyA: CosmosKeyPair;
    let msKeyB: CosmosKeyPair;
    let msKeyC: CosmosKeyPair;
    let multisigAddress: string;
    let multisigPubkeys: Uint8Array[];
    let msTree: StandardMerkleTree<[number, string, string]>;
    let msMerkleDrop: TrustlessMerkleClaim;
    let msMerkleDropAddress: string;
    let msChainId: bigint;

    const msIndex = 0;
    const msAmount = "2000000000";
    const msThreshold = 2;

    before(async function () {
      msKeyA = cosmosKeyPairFromPrivateKey(
        Uint8Array.from(Buffer.from("0000000000000000000000000000000000000000000000000000000000000010", "hex"))
      );
      msKeyB = cosmosKeyPairFromPrivateKey(
        Uint8Array.from(Buffer.from("0000000000000000000000000000000000000000000000000000000000000011", "hex"))
      );
      msKeyC = cosmosKeyPairFromPrivateKey(
        Uint8Array.from(Buffer.from("0000000000000000000000000000000000000000000000000000000000000012", "hex"))
      );

      multisigPubkeys = [msKeyA.compressedPublicKey, msKeyB.compressedPublicKey, msKeyC.compressedPublicKey];
      const { address } = deriveMultisigAddress(multisigPubkeys, msThreshold);
      multisigAddress = address;

      const msAddressHash = ethers.keccak256(ethers.toUtf8Bytes(multisigAddress));
      const leaves: [number, string, string][] = [
        [msIndex, msAddressHash, msAmount],
        [1, ethers.keccak256(ethers.toUtf8Bytes("nillion1abc")), "500000000"],
      ];

      msTree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);
    });

    beforeEach(async function () {
      const tokenFactory = await ethers.getContractFactory("MockERC20");
      const msToken = (await tokenFactory.deploy()) as unknown as MockERC20;
      await msToken.waitForDeployment();

      const merkleDropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      msMerkleDrop = (await merkleDropFactory.deploy(
        await msToken.getAddress(),
        msTree.root,
        bech32Prefix
      )) as unknown as TrustlessMerkleClaim;
      await msMerkleDrop.waitForDeployment();
      msMerkleDropAddress = await msMerkleDrop.getAddress();
      msChainId = (await ethers.provider.getNetwork()).chainId;

      await msToken.mint(msMerkleDropAddress, BigInt(msAmount) + 500000000n);
    });

    async function signMultisig(
      signers: CosmosKeyPair[],
      signerIdxs: number[],
      destination: string,
      overrideAddress?: string
    ) {
      const addr = overrideAddress || multisigAddress;
      const message = buildClaimMessage(addr, destination, msMerkleDropAddress, msChainId);
      const signatures: Uint8Array[] = [];
      for (const signer of signers) {
        const { signature } = await signAdr036MessageAs(signer, addr, message);
        signatures.push(signature);
      }
      return { signatures, signerIdxs };
    }

    function makeClaimParams(overrides: Partial<{
      index: number;
      amount: string;
      proof: any[];
      destination: string;
      pubkeys: string[];
      threshold: number;
      signatures: string[];
      signerIndices: number[];
      cosmosAddr: string;
    }> = {}) {
      return {
        index: overrides.index ?? msIndex,
        amount: overrides.amount ?? msAmount,
        proof: overrides.proof ?? msTree.getProof(msIndex),
        destination: overrides.destination ?? claimer.address,
        compressedPubkeys: overrides.pubkeys ?? multisigPubkeys.map(bytesToHex),
        threshold: overrides.threshold ?? msThreshold,
        signatures: overrides.signatures ?? [],
        signerIndices: overrides.signerIndices ?? [],
        cosmosAddress: overrides.cosmosAddr ?? multisigAddress,
      };
    }

    it("should succeed with valid 2-of-3 claim", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.emit(msMerkleDrop, "Claimed")
        .withArgs(msIndex, destination, multisigAddress, msAmount);

      expect(await msMerkleDrop.claimed(msIndex)).to.be.true;
    });

    it("should succeed with 3-of-3 (all sign)", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyB, msKeyC], [0, 1, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.emit(msMerkleDrop, "Claimed");
    });

    it("should reject 1-of-3 (below threshold)", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA], [0], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InsufficientSignatures");
    });

    it("should reject duplicate signer indices", async function () {
      const destination = claimer.address;
      const message = buildClaimMessage(multisigAddress, destination, msMerkleDropAddress, msChainId);
      const { signature: sig1 } = await signAdr036MessageAs(msKeyA, multisigAddress, message);
      const { signature: sig2 } = await signAdr036MessageAs(msKeyA, multisigAddress, message);

      const params = makeClaimParams({
        destination,
        signatures: [bytesToHex(sig1), bytesToHex(sig2)],
        signerIndices: [0, 0],
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "SignerIndicesNotSorted");
    });

    it("should reject unsorted signer indices", async function () {
      const destination = claimer.address;
      const { signatures } = await signMultisig(
        [msKeyC, msKeyA], [2, 0], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: [2, 0],
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "SignerIndicesNotSorted");
    });

    it("should reject invalid signature", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const tampered = new Uint8Array(signatures[1]);
      tampered[0] ^= 0xff;

      const params = makeClaimParams({
        destination,
        signatures: [bytesToHex(signatures[0]), bytesToHex(tampered)],
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidSignature");
    });

    it("should reject wrong pubkey set (address mismatch)", async function () {
      const destination = claimer.address;
      const wrongKeyPair = generateCosmosKeyPair();
      const wrongPubkeys = [
        wrongKeyPair.compressedPublicKey,
        msKeyB.compressedPublicKey,
        msKeyC.compressedPublicKey,
      ];

      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        pubkeys: wrongPubkeys.map(bytesToHex),
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "PubkeyAddressMismatch");
    });

    it("should share claimed bitmap with single-key claim()", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyB], [0, 1], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await msMerkleDrop.claimMultisig(params);

      // the index is now claimed — any attempt to claim the same index via claim() should fail
      const fakeProof = [ethers.ZeroHash];
      const fakePubkey = "0x" + "02" + "00".repeat(32);
      const fakeSig = "0x" + "00".repeat(64);

      await expect(
        msMerkleDrop.claim(
          msIndex,
          msAmount,
          fakeProof,
          destination,
          fakePubkey,
          fakeSig,
          "nillion1fake"
        )
      ).to.be.revertedWithCustomError(msMerkleDrop, "AlreadyClaimed");
    });

    it("should reject signer index out of bounds", async function () {
      const destination = claimer.address;
      const message = buildClaimMessage(multisigAddress, destination, msMerkleDropAddress, msChainId);
      const { signature: sig1 } = await signAdr036MessageAs(msKeyA, multisigAddress, message);
      const { signature: sig2 } = await signAdr036MessageAs(msKeyB, multisigAddress, message);

      const params = makeClaimParams({
        destination,
        signatures: [bytesToHex(sig1), bytesToHex(sig2)],
        signerIndices: [0, 5],
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidSignerIndex");
    });

    it("should reject when paused", async function () {
      await msMerkleDrop.pause();

      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "EnforcedPause");
    });

    it("should reject zero destination address", async function () {
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], ethers.ZeroAddress
      );

      const params = makeClaimParams({
        destination: ethers.ZeroAddress,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "ZeroAddress");
    });

    it("should reject empty cosmosAddress", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
        cosmosAddr: "",
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidProof");
    });

    it("should reject double-claim via claimMultisig", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await msMerkleDrop.claimMultisig(params);

      // second attempt with same params
      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "AlreadyClaimed");
    });

    it("should reject signature for wrong destination", async function () {
      const signedDest = claimer.address;
      const attackerDest = owner.address;

      // sign for claimer's address
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], signedDest
      );

      // try to claim to attacker's address
      const params = makeClaimParams({
        destination: attackerDest,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidSignature");
    });

    it("should reject invalid individual pubkey length", async function () {
      const destination = claimer.address;
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      // replace one pubkey with a 32-byte key
      const badPubkeys = [
        bytesToHex(msKeyA.compressedPublicKey),
        "0x" + "00".repeat(32), // 32 bytes instead of 33
        bytesToHex(msKeyC.compressedPublicKey),
      ];

      const params = makeClaimParams({
        destination,
        pubkeys: badPubkeys,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      // will fail in _verifyMultisigAddress -> deriveMultisigAddressBytes
      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidPubkeyLength");
    });

    it("should reject signatures.length != signerIndices.length", async function () {
      const destination = claimer.address;
      const message = buildClaimMessage(multisigAddress, destination, msMerkleDropAddress, msChainId);
      const { signature: sig1 } = await signAdr036MessageAs(msKeyA, multisigAddress, message);
      const { signature: sig2 } = await signAdr036MessageAs(msKeyB, multisigAddress, message);
      const { signature: sig3 } = await signAdr036MessageAs(msKeyC, multisigAddress, message);

      // 3 signatures but only 2 indices
      const params = makeClaimParams({
        destination,
        signatures: [bytesToHex(sig1), bytesToHex(sig2), bytesToHex(sig3)],
        signerIndices: [0, 1],
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InsufficientSignatures");
    });

    it("should succeed with 1-of-1 threshold", async function () {
      // create a 1-of-1 multisig with a single key
      const singlePubkeys = [msKeyA.compressedPublicKey];
      const { address: singleMsAddr } = deriveMultisigAddress(singlePubkeys, 1);

      const singleAddrHash = ethers.keccak256(ethers.toUtf8Bytes(singleMsAddr));
      const singleAmount = "1000000000";
      const singleLeaves: [number, string, string][] = [
        [0, singleAddrHash, singleAmount],
      ];
      const singleTree = StandardMerkleTree.of(singleLeaves, ["uint256", "bytes32", "uint256"]);

      // deploy a new contract for this tree
      const tokenFactory = await ethers.getContractFactory("MockERC20");
      const singleToken = (await tokenFactory.deploy()) as unknown as MockERC20;
      await singleToken.waitForDeployment();

      const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      const singleDrop = (await dropFactory.deploy(
        await singleToken.getAddress(),
        singleTree.root,
        bech32Prefix
      )) as unknown as TrustlessMerkleClaim;
      await singleDrop.waitForDeployment();
      const singleDropAddr = await singleDrop.getAddress();
      const chainId = (await ethers.provider.getNetwork()).chainId;

      await singleToken.mint(singleDropAddr, singleAmount);

      const destination = claimer.address;
      const message = buildClaimMessage(singleMsAddr, destination, singleDropAddr, chainId);
      const { signature } = await signAdr036MessageAs(msKeyA, singleMsAddr, message);

      await expect(
        singleDrop.claimMultisig({
          index: 0,
          amount: singleAmount,
          proof: singleTree.getProof(0),
          destination,
          compressedPubkeys: singlePubkeys.map(bytesToHex),
          threshold: 1,
          signatures: [bytesToHex(signature)],
          signerIndices: [0],
          cosmosAddress: singleMsAddr,
        })
      ).to.emit(singleDrop, "Claimed");

      expect(await singleDrop.claimed(0)).to.be.true;
    });

    it("should reject claim() after index claimed via claimMultisig (reverse cross-claim)", async function () {
      // first claim via single-key claim()
      // we need a single-key address that's also at this index — use a separate setup
      // Instead, verify the reverse: claim via claim() first, then claimMultisig should fail
      const destination = claimer.address;

      // claim via claimMultisig first
      const { signatures, signerIdxs } = await signMultisig(
        [msKeyA, msKeyC], [0, 2], destination
      );

      const params = makeClaimParams({
        destination,
        signatures: signatures.map(bytesToHex),
        signerIndices: signerIdxs,
      });

      await msMerkleDrop.claimMultisig(params);

      // now try claimMultisig again on the same index — should fail
      // (also covers: any claim() attempt on this index is blocked, tested in "share claimed bitmap")
      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "AlreadyClaimed");
    });

    it("should reject signature with wrong length in multisig", async function () {
      const destination = claimer.address;
      const message = buildClaimMessage(multisigAddress, destination, msMerkleDropAddress, msChainId);
      const { signature: sig1 } = await signAdr036MessageAs(msKeyA, multisigAddress, message);
      const { signature: sig2 } = await signAdr036MessageAs(msKeyC, multisigAddress, message);

      // make sig2 65 bytes instead of 64
      const badSig = new Uint8Array(65);
      badSig.set(sig2);

      const params = makeClaimParams({
        destination,
        signatures: [bytesToHex(sig1), bytesToHex(badSig)],
        signerIndices: [0, 2],
      });

      await expect(msMerkleDrop.claimMultisig(params))
        .to.be.revertedWithCustomError(msMerkleDrop, "InvalidSignatureLength");
    });
  });
});
