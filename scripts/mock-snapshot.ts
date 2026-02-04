import { SnapshotEntry } from "./types.js";

// mock snapshot data for testing
// in production, this would be parsed from nilchaind export output
export const mockSnapshot: SnapshotEntry[] = [
  {
    index: 0,
    // compressed secp256k1 pubkey (33 bytes, hex)
    pubkey: "02a1633cafcc01ebfb6d78e39f687a1f0995c62fc95f51ead10a02ee0be551b5dc",
    amount: "1000000000", // 1000 NIL (assuming 6 decimals)
  },
  {
    index: 1,
    pubkey: "03b9e72dfd423bcf95b3801ac93f4392be5ff22143f9980eb78b3a860c4843bfd0",
    amount: "500000000", // 500 NIL
  },
  {
    index: 2,
    pubkey: "02d7924d4f7d43ea965a465ae3095ff41131e5946f3c85f79e44adbcf8e27e080e",
    amount: "2500000000", // 2500 NIL
  },
  {
    index: 3,
    pubkey: "03aeb52a5c8ec1e1c4e3f6f7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8",
    amount: "100000000", // 100 NIL
  },
  {
    index: 4,
    pubkey: "021234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef12",
    amount: "750000000", // 750 NIL
  },
];
