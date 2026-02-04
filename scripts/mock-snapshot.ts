import { Point } from "@noble/secp256k1";
import { SnapshotEntry } from "./types";

function decompressPubkey(compressed: string): string {
  const hex = compressed.replace("0x", "");
  const point = Point.fromHex(hex);
  const uncompressed = point.toHex(false);
  return "0x" + uncompressed.slice(2);
}

const compressedPubkeys = [
  // index 0: anvil account #0 for local testing
  "0x038318535b54105d4a7aae60c08fc45f9687181b4fdfc625bd1a753fa7397fed75",
  "0x03035d6e388a1e3efd5c1990ced07e1777b3d9db480734e52cf3d50ddae43226a4",
  "0x03b4ab547aa3a02fb56fe0bb97092ab75fd8ca644c78a703c4f7ff902e9213edd0",
  "0x02a1633cafcc01ebfb6d78e39f687a1f0995c62fc95f51ead10a02ee0be551b5dc",
  "0x03b9e72dfd423bcf95b3801ac93f4392be5ff22143f9980eb78b3a860c4843bfd0",
];

export const mockSnapshot: SnapshotEntry[] = compressedPubkeys.map((compressed, i) => ({
  index: i,
  pubkey: decompressPubkey(compressed),
  amount: ["1000000000", "500000000", "2500000000", "100000000", "750000000"][i],
}));
