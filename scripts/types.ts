export interface SnapshotEntry {
  index: number;
  cosmosAddress: string; // bech32 address (e.g., "nillion1...")
  amount: string; // smallest denomination (unil)
}

export interface Snapshot {
  height: string;
  entries: SnapshotEntry[];
  outflowsAdjusted?: boolean;
}

export interface ClaimProof {
  index: number;
  cosmosAddress: string;
  cosmosAddressHash: string; // keccak256 of cosmosAddress, 0x-prefixed hex
  amount: string;
  proof: string[];
}

export interface MerkleOutput {
  root: string;
  proofs: ClaimProof[];
}
