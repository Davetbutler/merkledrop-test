import { expect } from "chai";
import { ethers } from "hardhat";
import { CosmosVerifierHarness } from "../typechain-types";
import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "bech32";
import {
  cosmosKeyPairFromPrivateKey,
  signAdr036Message,
  bytesToHex,
  CosmosKeyPair,
} from "./helpers/cosmos-signer";

describe("CosmosVerifier", function () {
  let harness: CosmosVerifierHarness;

  // key A: privkey = 1, compressed prefix 0x02
  let keyA: CosmosKeyPair;
  // key B: privkey = 6, compressed prefix 0x03
  let keyB: CosmosKeyPair;

  let keyAx: string;
  let keyAy: string;
  let keyBx: string;
  let keyBy: string;

  before(async function () {
    const privA = Uint8Array.from(Buffer.from(
      "0000000000000000000000000000000000000000000000000000000000000001",
      "hex"
    ));
    const privB = Uint8Array.from(Buffer.from(
      "0000000000000000000000000000000000000000000000000000000000000006",
      "hex"
    ));

    keyA = cosmosKeyPairFromPrivateKey(privA);
    keyB = cosmosKeyPairFromPrivateKey(privB);

    // extract x, y from uncompressed pubkeys (skip 0x04 prefix byte)
    keyAx = bytesToHex(keyA.publicKey.slice(1, 33));
    keyAy = bytesToHex(keyA.publicKey.slice(33, 65));
    keyBx = bytesToHex(keyB.publicKey.slice(1, 33));
    keyBy = bytesToHex(keyB.publicKey.slice(33, 65));

    const factory = await ethers.getContractFactory("CosmosVerifierHarness");
    harness = (await factory.deploy()) as unknown as CosmosVerifierHarness;
    await harness.waitForDeployment();
  });

  describe("decompressPubkey", function () {
    it("decompresses 0x02-prefix key to correct (x, y)", async function () {
      const [x, y] = await harness.decompressPubkey(bytesToHex(keyA.compressedPublicKey));
      expect("0x" + x.toString(16).padStart(64, "0")).to.equal(keyAx);
      expect("0x" + y.toString(16).padStart(64, "0")).to.equal(keyAy);
    });

    it("decompresses 0x03-prefix key to correct (x, y)", async function () {
      const [x, y] = await harness.decompressPubkey(bytesToHex(keyB.compressedPublicKey));
      expect("0x" + x.toString(16).padStart(64, "0")).to.equal(keyBx);
      expect("0x" + y.toString(16).padStart(64, "0")).to.equal(keyBy);
    });

    it("reverts on invalid length (32 bytes)", async function () {
      const short = "0x" + "00".repeat(32);
      await expect(harness.decompressPubkey(short))
        .to.be.revertedWithCustomError(harness, "InvalidPubkeyLength");
    });

    it("reverts on invalid prefix (0x04)", async function () {
      const badPrefix = "0x04" + "00".repeat(32);
      await expect(harness.decompressPubkey(badPrefix))
        .to.be.revertedWithCustomError(harness, "InvalidPubkeyPrefix");
    });
  });

  describe("deriveCosmosAddressBytes", function () {
    it("produces correct 20-byte address from known pubkey", async function () {
      const addr = await harness.deriveCosmosAddressBytes(bytesToHex(keyA.compressedPublicKey));
      expect(addr.toLowerCase()).to.equal(bytesToHex(keyA.addressBytes).toLowerCase());
    });

    it("produces different address for different pubkey", async function () {
      const addrA = await harness.deriveCosmosAddressBytes(bytesToHex(keyA.compressedPublicKey));
      const addrB = await harness.deriveCosmosAddressBytes(bytesToHex(keyB.compressedPublicKey));
      expect(addrA).to.not.equal(addrB);
    });
  });

  describe("toBech32", function () {
    it("encodes known address to expected bech32 string", async function () {
      const result = await harness.toBech32("nillion", keyA.addressBytes);
      expect(result).to.equal(keyA.cosmosAddress);
    });

    it("works with different prefix", async function () {
      const prefix = "cosmos";
      const result = await harness.toBech32(prefix, keyA.addressBytes);

      // cross-check with JS bech32 lib
      const words = bech32.toWords(keyA.addressBytes);
      const expected = bech32.encode(prefix, words);
      expect(result).to.equal(expected);
    });
  });

  describe("buildAdr036MessageHash", function () {
    function referenceHash(signer: string, message: string): string {
      const dataBase64 = Buffer.from(message).toString("base64");
      const signDoc =
        '{"account_number":"0","chain_id":"","fee":{"amount":[],"gas":"0"},"memo":"","msgs":[{"type":"sign/MsgSignData","value":{"data":"' +
        dataBase64 +
        '","signer":"' +
        signer +
        '"}}],"sequence":"0"}';
      const hash = sha256(new TextEncoder().encode(signDoc));
      return bytesToHex(hash);
    }

    it("matches JS-side SHA256 of the serialized sign doc", async function () {
      const signer = keyA.cosmosAddress;
      const message = "test message";
      const expected = referenceHash(signer, message);
      const result = await harness.buildAdr036MessageHash(signer, message);
      expect(result.toLowerCase()).to.equal(expected.toLowerCase());
    });

    it("produces different hash for different messages", async function () {
      const signer = keyA.cosmosAddress;
      const hash1 = await harness.buildAdr036MessageHash(signer, "message one");
      const hash2 = await harness.buildAdr036MessageHash(signer, "message two");
      expect(hash1).to.not.equal(hash2);
    });

    it("produces different hash for different signers", async function () {
      const message = "same message";
      const hash1 = await harness.buildAdr036MessageHash(keyA.cosmosAddress, message);
      const hash2 = await harness.buildAdr036MessageHash(keyB.cosmosAddress, message);
      expect(hash1).to.not.equal(hash2);
    });
  });

  describe("verifySignature", function () {
    let messageHash: string;
    let signature: Uint8Array;

    before(async function () {
      const message = "test message";
      const hashResult = await harness.buildAdr036MessageHash(keyA.cosmosAddress, message);
      messageHash = hashResult;

      const sig = await signAdr036Message(keyA, message);
      signature = sig.signature;
    });

    it("returns true for valid signature", async function () {
      const result = await harness.verifySignature(
        messageHash,
        bytesToHex(signature),
        keyAx,
        keyAy
      );
      expect(result).to.be.true;
    });

    it("returns false for tampered signature", async function () {
      // flip a byte in the signature
      const tampered = new Uint8Array(signature);
      tampered[0] ^= 0xff;
      const result = await harness.verifySignature(
        messageHash,
        bytesToHex(tampered),
        keyAx,
        keyAy
      );
      expect(result).to.be.false;
    });

    it("returns false for wrong pubkey", async function () {
      const result = await harness.verifySignature(
        messageHash,
        bytesToHex(signature),
        keyBx,
        keyBy
      );
      expect(result).to.be.false;
    });

    it("returns false for wrong message hash", async function () {
      const wrongHash = ethers.keccak256("0x1234");
      const result = await harness.verifySignature(
        wrongHash,
        bytesToHex(signature),
        keyAx,
        keyAy
      );
      expect(result).to.be.false;
    });
  });

  describe("end-to-end: pubkey -> address -> verify", function () {
    it("full pipeline: decompress -> derive address -> toBech32 -> hash message -> verify sig", async function () {
      const compressed = bytesToHex(keyA.compressedPublicKey);

      // decompress
      const [x, y] = await harness.decompressPubkey(compressed);

      // derive address
      const addrBytes = await harness.deriveCosmosAddressBytes(compressed);

      // encode to bech32
      const bech32Addr = await harness.toBech32("nillion", addrBytes);
      expect(bech32Addr).to.equal(keyA.cosmosAddress);

      // sign a message and verify
      const message = "end-to-end test";
      const sig = await signAdr036Message(keyA, message);
      const messageHash = await harness.buildAdr036MessageHash(bech32Addr, message);

      const valid = await harness.verifySignature(
        messageHash,
        bytesToHex(sig.signature),
        x,
        y
      );
      expect(valid).to.be.true;
    });

    it("different pubkeys produce different addresses", async function () {
      const addrA = await harness.deriveCosmosAddressBytes(bytesToHex(keyA.compressedPublicKey));
      const addrB = await harness.deriveCosmosAddressBytes(bytesToHex(keyB.compressedPublicKey));

      const bech32A = await harness.toBech32("nillion", addrA);
      const bech32B = await harness.toBech32("nillion", addrB);

      expect(bech32A).to.equal(keyA.cosmosAddress);
      expect(bech32B).to.equal(keyB.cosmosAddress);
      expect(bech32A).to.not.equal(bech32B);
    });
  });
});
