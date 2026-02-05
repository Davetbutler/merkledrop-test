import { SnapshotEntry } from "./types";

// sample nillion cosmos addresses for testing
// first address derived from anvil mnemonic: "test test test test test test test test test test test junk"
// using cosmos derivation path m/44'/118'/0'/0/0
const cosmosAddresses = [
  "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja",
  "nillion1qypqxpq9qcrsszg2pvxq6rs0zqg3yyc5lzv7xu",
  "nillion1qqqsyqcyq5rqwzqfpg9scrgwpugpzysnzs23v9",
  "nillion1qvpsxqcrqvpsxqcrqvpsxqcrqvps3xhmywa6hl",
  "nillion1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqnrql8a",
];

export const mockSnapshot: SnapshotEntry[] = cosmosAddresses.map((addr, i) => ({
  index: i,
  cosmosAddress: addr,
  amount: ["1000000000", "500000000", "2500000000", "100000000", "750000000"][i],
}));
