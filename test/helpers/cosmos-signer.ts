import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import * as secp256k1 from "@noble/secp256k1";
import { bech32 } from "bech32";

const BECH32_PREFIX = "nillion";

export interface CosmosKeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
  compressedPublicKey: Uint8Array;
  cosmosAddress: string;
  addressBytes: Uint8Array;
}

export interface CosmosSignature {
  signature: Uint8Array;
  pubkey: Uint8Array;
}

/// generates a new cosmos keypair
export function generateCosmosKeyPair(): CosmosKeyPair {
  const privateKey = secp256k1.utils.randomSecretKey();
  return cosmosKeyPairFromPrivateKey(privateKey);
}

/// creates a cosmos keypair from a private key
export function cosmosKeyPairFromPrivateKey(privateKey: Uint8Array): CosmosKeyPair {
  const publicKey = secp256k1.getPublicKey(privateKey, false); // uncompressed (65 bytes)
  const compressedPublicKey = secp256k1.getPublicKey(privateKey, true); // compressed (33 bytes)

  // derive cosmos address: ripemd160(sha256(compressedPubkey))
  const sha256Hash = sha256(compressedPublicKey);
  const addressBytes = ripemd160(sha256Hash);

  // encode as bech32
  const words = bech32.toWords(addressBytes);
  const cosmosAddress = bech32.encode(BECH32_PREFIX, words);

  return {
    privateKey,
    publicKey,
    compressedPublicKey,
    cosmosAddress,
    addressBytes,
  };
}

/// creates an ADR-036 sign doc
function makeAdr036SignDoc(signer: string, data: string): object {
  return {
    account_number: "0",
    chain_id: "",
    fee: {
      amount: [],
      gas: "0",
    },
    memo: "",
    msgs: [
      {
        type: "sign/MsgSignData",
        value: {
          data: Buffer.from(data, "utf-8").toString("base64"),
          signer: signer,
        },
      },
    ],
    sequence: "0",
  };
}

/// serializes the sign doc to bytes (sorted keys, no spaces)
/// this matches @cosmjs/amino serializeSignDoc
function serializeSignDoc(signDoc: object): Uint8Array {
  const sortedDoc = sortedJsonStringify(signDoc);
  const jsonString = JSON.stringify(sortedDoc);
  return new TextEncoder().encode(jsonString);
}

/// recursively sorts object keys for deterministic JSON
function sortedJsonStringify(obj: any): any {
  if (obj === null || typeof obj !== "object") {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(sortedJsonStringify);
  }
  const sorted: any = {};
  for (const key of Object.keys(obj).sort()) {
    sorted[key] = sortedJsonStringify(obj[key]);
  }
  return sorted;
}

/// signs a message using ADR-036 format
export async function signAdr036Message(
  keyPair: CosmosKeyPair,
  message: string
): Promise<CosmosSignature> {
  const signDoc = makeAdr036SignDoc(keyPair.cosmosAddress, message);
  const signBytes = serializeSignDoc(signDoc);
  const messageHash = sha256(signBytes);

  // sign with secp256k1
  // prehash: false because we already computed sha256
  // lowS: true for canonical signatures (required by some verifiers)
  const signature = await secp256k1.signAsync(messageHash, keyPair.privateKey, {
    prehash: false,
    lowS: true,
  });

  return {
    signature,
    pubkey: keyPair.compressedPublicKey,
  };
}

/// builds the claim message that must be signed
export function buildClaimMessage(
  cosmosAddress: string,
  destination: string,
  contractAddress: string,
  chainId: number | bigint,
): string {
  return `Claim NIL for ${cosmosAddress} to ${destination.toLowerCase()} on ${contractAddress.toLowerCase()} (chain ${chainId})`;
}

/// converts bytes to hex string
export function bytesToHex(bytes: Uint8Array): string {
  return "0x" + Buffer.from(bytes).toString("hex");
}

/// converts hex string to bytes
export function hexToBytes(hex: string): Uint8Array {
  const cleanHex = hex.startsWith("0x") ? hex.slice(2) : hex;
  return Uint8Array.from(Buffer.from(cleanHex, "hex"));
}

/// verifies a cosmos address matches a pubkey
export function verifyPubkeyMatchesAddress(
  compressedPubkey: Uint8Array,
  cosmosAddress: string
): boolean {
  const sha256Hash = sha256(compressedPubkey);
  const addressBytes = ripemd160(sha256Hash);
  const words = bech32.toWords(addressBytes);
  const derivedAddress = bech32.encode(BECH32_PREFIX, words);
  return derivedAddress.toLowerCase() === cosmosAddress.toLowerCase();
}

/// derives a cosmos multisig address from compressed pubkeys and threshold.
/// replicates the amino encoding: 22C1F7E2 08 <threshold> [12 26 EB5AE987 21 <key>]...
/// address = sha256(amino_bytes)[:20]
export function deriveMultisigAddress(
  compressedPubkeys: Uint8Array[],
  threshold: number,
  prefix: string = BECH32_PREFIX
): { address: string; addressBytes: Uint8Array } {
  const parts: number[] = [0x22, 0xc1, 0xf7, 0xe2];
  parts.push(0x08, threshold);

  // field 2: each pubkey
  for (const key of compressedPubkeys) {
    parts.push(0x12, 0x26, 0xeb, 0x5a, 0xe9, 0x87, 0x21);
    parts.push(...key);
  }

  const buffer = Uint8Array.from(parts);
  const hash = sha256(buffer);
  const addressBytes = hash.slice(0, 20);

  const words = bech32.toWords(addressBytes);
  const address = bech32.encode(prefix, words);

  return { address, addressBytes };
}

/// sorts compressed pubkeys by their cosmos address bytes (ascending).
/// this matches the cosmos SDK CLI default sort order used when creating multisig keys.
export function sortPubkeysByAddress(pubkeys: Uint8Array[]): Uint8Array[] {
  return [...pubkeys].sort((a, b) => {
    const addrA = ripemd160(sha256(a));
    const addrB = ripemd160(sha256(b));
    for (let i = 0; i < addrA.length; i++) {
      if (addrA[i] !== addrB[i]) return addrA[i] - addrB[i];
    }
    return 0;
  });
}

/// signs an ADR-036 message using the multisig address as the signer field.
/// individual signers sign on behalf of the multisig, so the signer in the sign doc
/// is the multisig address rather than the individual signer's address.
export async function signAdr036MessageAs(
  keyPair: CosmosKeyPair,
  signerAddress: string,
  message: string
): Promise<CosmosSignature> {
  const signDoc = makeAdr036SignDoc(signerAddress, message);
  const signBytes = serializeSignDoc(signDoc);
  const messageHash = sha256(signBytes);

  const signature = await secp256k1.signAsync(messageHash, keyPair.privateKey, {
    prehash: false,
    lowS: true,
  });

  return {
    signature,
    pubkey: keyPair.compressedPublicKey,
  };
}
