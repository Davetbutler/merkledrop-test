import { network } from "hardhat";
import { execFileSync } from "child_process";
import { existsSync } from "fs";
import { merkleOutputPath } from "./lib/deployment";

const SNAPSHOT_PATH = `snapshot-balances.${network.name}.json`;

function npxCmd(): string {
  return process.platform === "win32" ? "npx.cmd" : "npx";
}

// snapshot fetches data from multiple chains and can take several minutes
const SUBPROCESS_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function runTsNode(script: string, args: string[]): void {
  execFileSync(npxCmd(), ["ts-node", script, ...args], { stdio: "inherit", timeout: SUBPROCESS_TIMEOUT_MS });
}

function ensureFileExists(path: string, message: string): void {
  if (!existsSync(path)) throw new Error(message);
}

function stageSnapshot(snapshotPath: string): void {
  console.log("--- Stage 1: Snapshot ---");
  if (existsSync(snapshotPath)) {
    console.log(`${snapshotPath} exists, skipping snapshot`);
    return;
  }

  console.log("fetching snapshot from Nillion chain...");
  const envArgs: string[] = [];
  if (process.env.NILLION_API_URL) envArgs.push("--api", process.env.NILLION_API_URL);
  if (process.env.SNAPSHOT_HEIGHT) envArgs.push("--height", process.env.SNAPSHOT_HEIGHT);
  envArgs.push("--output", snapshotPath);

  runTsNode("scripts/parse-snapshot.ts", envArgs);
  ensureFileExists(snapshotPath, `expected ${snapshotPath} after snapshot, but file not found`);
}

function stageAdjustOutflows(snapshotPath: string): void {
  console.log("\n--- Stage 1b: Adjust IBC Outflows ---");
  const args = [snapshotPath];
  if (process.env.NILLION_API_URL) args.push("--api", process.env.NILLION_API_URL);
  runTsNode("scripts/adjust-ibc-outflows.ts", args);
}

function stageMerkle(snapshotPath: string, merklePath: string, includeTestAddress: boolean): void {
  console.log("\n--- Stage 2: Merkle Tree ---");
  if (existsSync(merklePath)) {
    console.log(`${merklePath} exists, skipping merkle generation`);
    return;
  }

  console.log("generating merkle tree...");
  const genArgs = [
    snapshotPath,
    ...(includeTestAddress ? ["--include-test-address"] : []),
    "--output",
    merklePath,
  ];
  runTsNode("scripts/generate-merkle-tree.ts", genArgs);
  ensureFileExists(merklePath, `expected ${merklePath} after generation, but file not found`);
}

async function main() {
  const isFork = network.name === "dev";
  const isTestnet = network.name === "sepolia";
  console.log(`=== Prepare Pipeline (${network.name})${isFork ? " (fork)" : ""} ===\n`);

  stageSnapshot(SNAPSHOT_PATH);
  stageAdjustOutflows(SNAPSHOT_PATH);
  const merklePath = merkleOutputPath();
  // include test addresses on dev fork and testnets
  stageMerkle(SNAPSHOT_PATH, merklePath, isFork || isTestnet);

  console.log("\n=== Prepare Complete ===");
  console.log(`Output: ${merklePath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
