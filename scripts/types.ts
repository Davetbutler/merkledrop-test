export interface SnapshotEntry {
  index: number;
  pubkey: string; // secp256k1 compressed, 0x-prefixed hex
  amount: string; // smallest denomination (unil)
}

export interface ClaimProof {
  index: number;
  pubkey: string;
  amount: string;
  proof: string[];
}

export interface MerkleOutput {
  root: string;
  proofs: ClaimProof[];
}
