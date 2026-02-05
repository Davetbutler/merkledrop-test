import { readFileSync, existsSync } from "fs";
import { join } from "path";

export interface ClaimProof {
  index: number;
  cosmosAddress: string;
  cosmosAddressHash: string;
  amount: string;
  proof: string[];
}

interface MerkleOutput {
  root: string;
  proofs: ClaimProof[];
}

let merkleData: MerkleOutput | null = null;
let claimsByAddress: Map<string, ClaimProof> | null = null;

export function loadMerkleData(): MerkleOutput {
  if (merkleData) return merkleData;

  const paths = [
    join(__dirname, "../../../merkle-output.json"),
    join(process.cwd(), "merkle-output.json"),
    join(process.cwd(), "../merkle-output.json"),
  ];

  for (const path of paths) {
    if (existsSync(path)) {
      const data = JSON.parse(readFileSync(path, "utf-8"));
      merkleData = data;
      return data;
    }
  }

  throw new Error("merkle-output.json not found");
}

export function getClaimByCosmosAddress(cosmosAddress: string): ClaimProof | undefined {
  if (!claimsByAddress) {
    const data = loadMerkleData();
    claimsByAddress = new Map();
    for (const proof of data.proofs) {
      claimsByAddress.set(proof.cosmosAddress.toLowerCase(), proof);
    }
  }
  return claimsByAddress.get(cosmosAddress.toLowerCase());
}

export function getMerkleRoot(): string {
  return loadMerkleData().root;
}
