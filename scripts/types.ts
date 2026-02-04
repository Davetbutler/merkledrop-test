// snapshot entry as it would come from parsing a cosmos genesis export
export interface SnapshotEntry {
  index: number;
  // secp256k1 compressed public key (33 bytes, hex encoded)
  pubkey: string;
  // total amount in smallest denomination (unil)
  amount: string;
}

// merkle proof data for a single claimant
export interface ClaimProof {
  index: number;
  pubkey: string;
  amount: string;
  proof: string[];
}

// full output from merkle tree generation
export interface MerkleOutput {
  root: string;
  proofs: ClaimProof[];
}
