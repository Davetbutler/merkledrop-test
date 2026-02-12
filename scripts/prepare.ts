import { network } from "hardhat";
import { execSync } from "child_process";
import { existsSync } from "fs";
import { merkleOutputPath } from "./lib/deployment";

const SNAPSHOT_PATH = `snapshot-balances.${network.name}.json`;

async function main() {
  const isFork = network.name === "dev";
  console.log(`=== Prepare Pipeline${isFork ? " (fork)" : ""} ===\n`);

  // --- stage 1: snapshot (resumable) ---
  console.log("--- Stage 1: Snapshot ---");

  if (existsSync(SNAPSHOT_PATH)) {
    console.log(`${SNAPSHOT_PATH} exists, skipping snapshot`);
  } else {
    console.log("fetching snapshot from Nillion chain...");
    const envArgs: string[] = [];
    if (process.env.NILLION_API_URL) {
      envArgs.push(`--api ${process.env.NILLION_API_URL}`);
    }
    if (process.env.SNAPSHOT_HEIGHT) {
      envArgs.push(`--height ${process.env.SNAPSHOT_HEIGHT}`);
    }
    envArgs.push(`--output ${SNAPSHOT_PATH}`);
    execSync(`npx ts-node scripts/parse-snapshot.ts ${envArgs.join(" ")}`, {
      stdio: "inherit",
    });
    if (!existsSync(SNAPSHOT_PATH)) {
      throw new Error(`expected ${SNAPSHOT_PATH} after snapshot, but file not found`);
    }
  }

  // --- stage 2: merkle tree (resumable) ---
  console.log("\n--- Stage 2: Merkle Tree ---");

  const merklePath = merkleOutputPath();
  if (existsSync(merklePath)) {
    console.log(`${merklePath} exists, skipping merkle generation`);
  } else {
    console.log("generating merkle tree...");
    execSync(
      `npx ts-node scripts/generate-merkle-tree.ts ${SNAPSHOT_PATH}${isFork ? " --include-test-address" : ""} --output ${merklePath}`,
      { stdio: "inherit" }
    );
    if (!existsSync(merklePath)) {
      throw new Error(`expected ${merklePath} after generation, but file not found`);
    }
  }

  console.log("\n=== Prepare Complete ===");
  console.log(`Output: ${merklePath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
