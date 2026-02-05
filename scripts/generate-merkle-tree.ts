import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, toUtf8Bytes } from "ethers";
import { writeFileSync } from "fs";
import { mockSnapshot } from "./mock-snapshot";
import { MerkleOutput, ClaimProof } from "./types";

type LeafValue = [number, string, string];

function generateMerkleTree(): MerkleOutput {
  console.log(`Processing ${mockSnapshot.length} snapshot entries...\n`);

  const leaves: LeafValue[] = mockSnapshot.map((entry) => {
    const cosmosAddressHash = keccak256(toUtf8Bytes(entry.cosmosAddress));
    return [entry.index, cosmosAddressHash, entry.amount];
  });

  const tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);

  console.log("Merkle Root:", tree.root);
  console.log("");

  const proofs: ClaimProof[] = [];
  for (const [i, value] of tree.entries()) {
    const proof = tree.getProof(i);
    const entry = mockSnapshot[i];

    proofs.push({
      index: value[0] as number,
      cosmosAddress: entry.cosmosAddress,
      cosmosAddressHash: value[1] as string,
      amount: value[2] as string,
      proof,
    });

    if (i === 0) {
      console.log("Example proof for first entry:");
      console.log(`  index: ${value[0]}`);
      console.log(`  cosmosAddress: ${entry.cosmosAddress}`);
      console.log(`  cosmosAddressHash: ${value[1]}`);
      console.log(`  amount: ${value[2]}`);
      console.log(`  proof: [${proof.length} hashes]`);
      console.log("");
    }
  }

  return { root: tree.root, proofs };
}

const output = generateMerkleTree();

writeFileSync("merkle-output.json", JSON.stringify(output, null, 2));

console.log(`Generated proofs for ${output.proofs.length} entries`);
console.log("Output written to merkle-output.json");
