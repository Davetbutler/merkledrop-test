import { expect } from "chai";
import { ethers } from "hardhat";
import { CosmosVerifierHarness } from "../typechain-types";
import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "bech32";
import { Secp256k1Wallet, makeSignDoc, serializeSignDoc } from "@cosmjs/amino";
import { fromHex, toBase64 } from "@cosmjs/encoding";
import {
  cosmosKeyPairFromPrivateKey,
  signAdr036Message,
  bytesToHex,
  hexToBytes,
  CosmosKeyPair,
  deriveMultisigAddress,
  sortPubkeysByAddress,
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

  describe("cross-check with @cosmjs/amino", function () {
    const PRIV_KEY_HEX = "0000000000000000000000000000000000000000000000000000000000000001";

    function cosmjsSignDoc(signer: string, message: string) {
      return makeSignDoc(
        [
          {
            type: "sign/MsgSignData",
            value: {
              signer,
              data: toBase64(new TextEncoder().encode(message)),
            },
          },
        ],
        { amount: [], gas: "0" },
        "",
        "",
        0,
        0,
      );
    }

    it("contract sign doc hash matches @cosmjs/amino serializeSignDoc hash", async function () {
      const wallet = await Secp256k1Wallet.fromKey(fromHex(PRIV_KEY_HEX), "nillion");
      const [account] = await wallet.getAccounts();

      const message = "cross-check test";
      const signDoc = cosmjsSignDoc(account.address, message);
      const canonicalBytes = serializeSignDoc(signDoc);
      const expectedHash = sha256(canonicalBytes);

      const contractHash = await harness.buildAdr036MessageHash(account.address, message);
      expect(contractHash.toLowerCase()).to.equal(bytesToHex(expectedHash).toLowerCase());
    });

    it("contract verifies signature produced by @cosmjs/amino wallet", async function () {
      const wallet = await Secp256k1Wallet.fromKey(fromHex(PRIV_KEY_HEX), "nillion");
      const [account] = await wallet.getAccounts();

      const message = "cosmjs wallet signature test";
      const signDoc = cosmjsSignDoc(account.address, message);
      const { signature: stdSig } = await wallet.signAmino(account.address, signDoc);

      // decode the base64 signature to raw bytes
      const sigBytes = Buffer.from(stdSig.signature, "base64");

      // get the message hash from the contract
      const messageHash = await harness.buildAdr036MessageHash(account.address, message);

      const valid = await harness.verifySignature(
        messageHash,
        bytesToHex(sigBytes),
        keyAx,
        keyAy,
      );
      expect(valid).to.be.true;
    });

    it("contract verifies @cosmjs/amino signature with 0x03-prefix key", async function () {
      const privKeyB = "0000000000000000000000000000000000000000000000000000000000000006";
      const wallet = await Secp256k1Wallet.fromKey(fromHex(privKeyB), "nillion");
      const [account] = await wallet.getAccounts();

      const message = "0x03 prefix cosmjs test";
      const signDoc = cosmjsSignDoc(account.address, message);
      const { signature: stdSig } = await wallet.signAmino(account.address, signDoc);

      const sigBytes = Buffer.from(stdSig.signature, "base64");
      const messageHash = await harness.buildAdr036MessageHash(account.address, message);

      const valid = await harness.verifySignature(
        messageHash,
        bytesToHex(sigBytes),
        keyBx,
        keyBy,
      );
      expect(valid).to.be.true;
    });
  });

  describe("deriveMultisigAddressBytes", function () {
    // key C: privkey = 2
    let keyC: CosmosKeyPair;

    before(function () {
      const privC = Uint8Array.from(Buffer.from(
        "0000000000000000000000000000000000000000000000000000000000000002",
        "hex"
      ));
      keyC = cosmosKeyPairFromPrivateKey(privC);
    });

    it("derives correct 2-of-3 multisig address (cross-validate JS vs contract)", async function () {
      const pubkeys = [keyA.compressedPublicKey, keyB.compressedPublicKey, keyC.compressedPublicKey];
      const threshold = 2;

      const { address: jsAddress, addressBytes: jsAddrBytes } = deriveMultisigAddress(pubkeys, threshold);

      const contractAddrBytes = await harness.deriveMultisigAddressBytes(
        pubkeys.map(bytesToHex),
        threshold
      );

      expect(contractAddrBytes.toLowerCase()).to.equal(bytesToHex(jsAddrBytes).toLowerCase());

      // also verify bech32 encoding round-trips
      const contractBech32 = await harness.toBech32("nillion", contractAddrBytes);
      expect(contractBech32).to.equal(jsAddress);
    });

    it("different key ordering produces different address", async function () {
      const pubkeysABC = [keyA.compressedPublicKey, keyB.compressedPublicKey, keyC.compressedPublicKey];
      const pubkeysBCA = [keyB.compressedPublicKey, keyC.compressedPublicKey, keyA.compressedPublicKey];

      const addrABC = await harness.deriveMultisigAddressBytes(
        pubkeysABC.map(bytesToHex),
        2
      );
      const addrBCA = await harness.deriveMultisigAddressBytes(
        pubkeysBCA.map(bytesToHex),
        2
      );

      expect(addrABC).to.not.equal(addrBCA);
    });

    it("handles 4+ keys", async function () {
      const privKeys = [
        "0000000000000000000000000000000000000000000000000000000000000001",
        "0000000000000000000000000000000000000000000000000000000000000002",
        "0000000000000000000000000000000000000000000000000000000000000003",
        "0000000000000000000000000000000000000000000000000000000000000006",
      ];
      const keys = privKeys.map(pk =>
        cosmosKeyPairFromPrivateKey(Uint8Array.from(Buffer.from(pk, "hex")))
      );
      const pubkeys = keys.map(k => k.compressedPublicKey);

      const { addressBytes: jsAddrBytes } = deriveMultisigAddress(pubkeys, 2);

      const contractAddrBytes = await harness.deriveMultisigAddressBytes(
        pubkeys.map(bytesToHex),
        2
      );

      expect(contractAddrBytes.toLowerCase()).to.equal(bytesToHex(jsAddrBytes).toLowerCase());
    });

    it("reverts on empty pubkeys", async function () {
      await expect(
        harness.deriveMultisigAddressBytes([], 1)
      ).to.be.revertedWithCustomError(harness, "EmptyPubkeys");
    });

    it("reverts on threshold=0", async function () {
      await expect(
        harness.deriveMultisigAddressBytes([bytesToHex(keyA.compressedPublicKey)], 0)
      ).to.be.revertedWithCustomError(harness, "InvalidThreshold");
    });

    it("reverts on threshold > numKeys", async function () {
      await expect(
        harness.deriveMultisigAddressBytes([bytesToHex(keyA.compressedPublicKey)], 2)
      ).to.be.revertedWithCustomError(harness, "InvalidThreshold");
    });

    it("reverts on invalid pubkey length", async function () {
      const shortKey = "0x" + "00".repeat(32);
      await expect(
        harness.deriveMultisigAddressBytes([shortKey], 1)
      ).to.be.revertedWithCustomError(harness, "InvalidPubkeyLength");
    });

    describe("sortPubkeysByAddress produces correct multisig address regardless of input order", function () {
      const realPubkeyHexes = [
        "033e3c6fb944dafb948113fe3b46a9c5c5a3e1f2d893b84256f5c95b065755135c", // user1
        "0345003443c49650e3dceb4c1cb28b55400e55399cba1ab4ce8d8204d8bb3409f5", // user2
        "02de94be24ff08f39b2bdfecb99432f0d79ed2eac1b471805893a1b862972393bd", // user3
      ];
      const expectedAddress = "nillion1p3qwl8ne09u5rdep6we6n2yc2q00wwnn5w94ur";

      // all 6 permutations of 3 keys
      const permutations = [
        [0, 1, 2], [0, 2, 1], [1, 0, 2],
        [1, 2, 0], [2, 0, 1], [2, 1, 0],
      ];

      for (const perm of permutations) {
        const labels = ["user1", "user2", "user3"];
        const permLabel = perm.map(i => labels[i]).join(", ");

        it(`input order [${permLabel}] produces ${expectedAddress}`, function () {
          const pubkeys = perm.map(i => hexToBytes(realPubkeyHexes[i]));
          const sorted = sortPubkeysByAddress(pubkeys);
          const { address } = deriveMultisigAddress(sorted, 2);
          expect(address).to.equal(expectedAddress);
        });
      }
    });

    describe("cross-validate against Go SDK vectors", function () {
      interface MultisigVector {
        compressedPubkeys: string[];
        threshold: number;
        address: string;
        aminoBytes: string;
      }
      interface Vectors {
        prefix: string;
        multisigs: MultisigVector[];
      }

      let vectors: Vectors;

      before(function () {
        vectors = require("./vectors/multisig-vectors.json");
      });

      it("all vectors match Go SDK addresses", async function () {
        for (const v of vectors.multisigs) {
          const pubkeys = v.compressedPubkeys.map(
            (hex) => Uint8Array.from(Buffer.from(hex, "hex"))
          );

          // validate TS helper
          const { address: tsAddress } = deriveMultisigAddress(pubkeys, v.threshold);
          expect(tsAddress).to.equal(v.address,
            `TS address mismatch for threshold=${v.threshold}, ${v.compressedPubkeys.length} keys`);

          // validate contract
          const contractAddrBytes = await harness.deriveMultisigAddressBytes(
            v.compressedPubkeys.map((h) => "0x" + h),
            v.threshold
          );
          const contractBech32 = await harness.toBech32(vectors.prefix, contractAddrBytes);
          expect(contractBech32).to.equal(v.address,
            `contract address mismatch for threshold=${v.threshold}, ${v.compressedPubkeys.length} keys`);
        }
      });
    });
  });
});
