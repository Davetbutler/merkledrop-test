import { pubkeyToCosmosAddress, verifyAdr036Signature, isValidCosmosAddress } from "../src/lib/cosmos";
import { Secp256k1, sha256 } from "@cosmjs/crypto";
import { toBase64, fromHex } from "@cosmjs/encoding";
import { serializeSignDoc, StdSignDoc } from "@cosmjs/amino";

describe("cosmos", () => {
  // test keypair
  const testPrivateKey = fromHex("ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");

  let testPubkey: Uint8Array;
  let testCosmosAddress: string;

  beforeAll(async () => {
    // derive pubkey from private key
    const keypair = await Secp256k1.makeKeypair(testPrivateKey);
    testPubkey = Secp256k1.compressPubkey(keypair.pubkey);
    // derive the actual cosmos address from this pubkey
    testCosmosAddress = pubkeyToCosmosAddress(testPubkey);
  });

  describe("pubkeyToCosmosAddress", () => {
    it("should derive cosmos address with nillion prefix", () => {
      const address = pubkeyToCosmosAddress(testPubkey);
      expect(address.startsWith("nillion1")).toBe(true);
      expect(address.length).toBe(46); // nillion bech32 address length
    });

    it("should derive consistent address for same pubkey", () => {
      const address1 = pubkeyToCosmosAddress(testPubkey);
      const address2 = pubkeyToCosmosAddress(testPubkey);
      expect(address1).toBe(address2);
    });

    it("should derive different addresses for different pubkeys", async () => {
      const otherPrivateKey = fromHex("59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
      const otherKeypair = await Secp256k1.makeKeypair(otherPrivateKey);
      const otherPubkey = Secp256k1.compressPubkey(otherKeypair.pubkey);

      const address1 = pubkeyToCosmosAddress(testPubkey);
      const address2 = pubkeyToCosmosAddress(otherPubkey);

      expect(address1).not.toBe(address2);
      expect(address2.startsWith("nillion1")).toBe(true);
    });
  });

  describe("isValidCosmosAddress", () => {
    it("should accept valid nillion address", () => {
      expect(isValidCosmosAddress(testCosmosAddress)).toBe(true);
      // address from mock snapshot
      expect(isValidCosmosAddress("nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja")).toBe(true);
    });

    it("should reject address with wrong prefix", () => {
      expect(isValidCosmosAddress("cosmos1qg5ega6dykkxc307y25pecuufrjkxkaggkkxc7")).toBe(false);
      expect(isValidCosmosAddress("osmo15yk64u7zc9g9k2yr2wmzeva5qgwxps6ye73u6c")).toBe(false);
    });

    it("should reject invalid bech32", () => {
      expect(isValidCosmosAddress("nillion1invalid")).toBe(false);
      expect(isValidCosmosAddress("not-an-address")).toBe(false);
      expect(isValidCosmosAddress("")).toBe(false);
    });

    it("should reject too short address data", () => {
      // valid bech32 encoding but data too short (not 20 bytes)
      expect(isValidCosmosAddress("nillion1qqqq40nn7z")).toBe(false);
    });
  });

  describe("verifyAdr036Signature", () => {
    async function signAdr036Message(privateKey: Uint8Array, signer: string, message: string): Promise<{ signature: string; pubkey: string }> {
      const keypair = await Secp256k1.makeKeypair(privateKey);
      const pubkey = Secp256k1.compressPubkey(keypair.pubkey);

      const signDoc: StdSignDoc = {
        chain_id: "",
        account_number: "0",
        sequence: "0",
        fee: {
          gas: "0",
          amount: [],
        },
        msgs: [
          {
            type: "sign/MsgSignData",
            value: {
              signer: signer,
              data: Buffer.from(message, "utf-8").toString("base64"),
            },
          },
        ],
        memo: "",
      };

      const signBytes = serializeSignDoc(signDoc);
      const messageHash = sha256(signBytes);
      const sig = await Secp256k1.createSignature(messageHash, privateKey);
      const sigBytes = new Uint8Array([...sig.r(32), ...sig.s(32)]);

      return {
        signature: toBase64(sigBytes),
        pubkey: toBase64(pubkey),
      };
    }

    it("should verify valid ADR-036 signature", async () => {
      const message = "Test message for signing";
      const { signature, pubkey } = await signAdr036Message(testPrivateKey, testCosmosAddress, message);

      const isValid = await verifyAdr036Signature(testCosmosAddress, message, signature, pubkey);
      expect(isValid).toBe(true);
    });

    it("should reject signature for wrong message", async () => {
      const message = "Original message";
      const { signature, pubkey } = await signAdr036Message(testPrivateKey, testCosmosAddress, message);

      const isValid = await verifyAdr036Signature(testCosmosAddress, "Different message", signature, pubkey);
      expect(isValid).toBe(false);
    });

    it("should reject when pubkey does not derive to claimed address", async () => {
      const message = "Test message";
      const { signature, pubkey } = await signAdr036Message(testPrivateKey, testCosmosAddress, message);

      // use address from mock snapshot (different from what testPubkey derives to)
      const wrongAddress = "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja";
      const isValid = await verifyAdr036Signature(wrongAddress, message, signature, pubkey);
      expect(isValid).toBe(false);
    });

    it("should reject invalid signature bytes", async () => {
      const message = "Test message";
      const invalidSignature = toBase64(new Uint8Array(64)); // all zeros

      const isValid = await verifyAdr036Signature(testCosmosAddress, message, invalidSignature, toBase64(testPubkey));
      expect(isValid).toBe(false);
    });

    it("should reject invalid pubkey format", async () => {
      const message = "Test message";
      const { signature } = await signAdr036Message(testPrivateKey, testCosmosAddress, message);

      const isValid = await verifyAdr036Signature(testCosmosAddress, message, signature, "not-base64!");
      expect(isValid).toBe(false);
    });
  });
});
