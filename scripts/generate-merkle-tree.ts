import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { keccak256, toUtf8Bytes } from "ethers";
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { dirname } from "path";
import { MerkleOutput, ClaimProof, SnapshotEntry } from "./types";

// derived from anvil mnemonic "test test test test test test test test test test test junk"
// using cosmos derivation path m/44'/118'/0'/0/0
const TEST_ADDRESS = "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja";
const TEST_AMOUNT = "1000000000"; // 1000 NIL

type LeafValue = [number, string, string];

function parseArgs(): { snapshotPath: string; includeTestAddress: boolean; outputPath: string } {
  let snapshotPath: string | null = null;
  let includeTestAddress = false;
  let outputPath = "merkle-output.json";

  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i];
    if (arg === "--include-test-address") {
      includeTestAddress = true;
    } else if (arg === "--output" && i + 1 < process.argv.length) {
      outputPath = process.argv[++i];
    } else if (!arg.startsWith("--")) {
      snapshotPath = arg;
    }
  }

  if (!snapshotPath) {
    console.error("Usage: npx ts-node scripts/generate-merkle-tree.ts <snapshot.json> [--include-test-address] [--output <path>]");
    process.exit(1);
  }

  return { snapshotPath, includeTestAddress, outputPath };
}

function loadSnapshot(snapshotPath: string): SnapshotEntry[] {
  console.log(`loading snapshot from ${snapshotPath}...`);
  const raw = JSON.parse(readFileSync(snapshotPath, "utf-8"));
  return Array.isArray(raw) ? raw : raw.entries;
}

function generateMerkleTree(snapshot: SnapshotEntry[]): MerkleOutput {
  console.log(`processing ${snapshot.length} snapshot entries...\n`);

  const leaves: LeafValue[] = snapshot.map((entry) => {
    const cosmosAddressHash = keccak256(toUtf8Bytes(entry.cosmosAddress));
    return [entry.index, cosmosAddressHash, entry.amount];
  });

  const tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);

  console.log("Merkle Root:", tree.root);
  console.log("");

  const proofs: ClaimProof[] = [];
  for (const [i, value] of tree.entries()) {
    const proof = tree.getProof(i);
    const entry = snapshot[i];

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

const { snapshotPath, includeTestAddress, outputPath } = parseArgs();
const snapshot = loadSnapshot(snapshotPath);

if (includeTestAddress) {
  const existing = snapshot.find((e) => e.cosmosAddress === TEST_ADDRESS);
  if (existing) {
    console.log(`test address already in snapshot at index ${existing.index}, skipping\n`);
  } else {
    snapshot.push({
      index: snapshot.length,
      cosmosAddress: TEST_ADDRESS,
      amount: TEST_AMOUNT,
    });
    console.log(`appended test address ${TEST_ADDRESS} (${TEST_AMOUNT} unil)\n`);
  }
}

const output = generateMerkleTree(snapshot);

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(output, null, 2));

console.log(`Generated proofs for ${output.proofs.length} entries`);
console.log(`Output written to ${outputPath}`);
