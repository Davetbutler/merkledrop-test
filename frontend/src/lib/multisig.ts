import { sha256 } from "@noble/hashes/sha2.js";
import { bech32 } from "bech32";

const BECH32_PREFIX = "nillion";

// derives a cosmos multisig address from compressed pubkeys and threshold.
// replicates the amino encoding: 22C1F7E2 <varint innerLen> 08 <threshold> [12 26 EB5AE987 21 <key>]...
// address = sha256(amino_bytes)[:20]
export function deriveMultisigAddress(
  compressedPubkeys: Uint8Array[],
  threshold: number,
): string {
  if (threshold < 1 || threshold > compressedPubkeys.length || threshold >= 128) {
    throw new Error(`invalid threshold: ${threshold} (keys: ${compressedPubkeys.length})`);
  }
  const numKeys = compressedPubkeys.length;
  const innerLength = 2 + 40 * numKeys;

  let varintBytes: number[];
  if (innerLength < 128) {
    varintBytes = [innerLength];
  } else {
    varintBytes = [(innerLength & 0x7f) | 0x80, innerLength >> 7];
  }

  const parts: number[] = [0x22, 0xc1, 0xf7, 0xe2];
  parts.push(...varintBytes);
  parts.push(0x08, threshold);

  for (const key of compressedPubkeys) {
    parts.push(0x12, 0x26, 0xeb, 0x5a, 0xe9, 0x87, 0x21);
    parts.push(...key);
  }

  const buffer = Uint8Array.from(parts);
  const hash = sha256(buffer);
  const addressBytes = hash.slice(0, 20);

  const words = bech32.toWords(addressBytes);
  return bech32.encode(BECH32_PREFIX, words);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return "0x" + Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
}

export function isValidCompressedPubkey(hex: string): boolean {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length !== 66) return false;
  const prefix = clean.substring(0, 2);
  return prefix === "02" || prefix === "03";
}
