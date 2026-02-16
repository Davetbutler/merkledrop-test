import { execFileSync } from "child_process";
import { existsSync, mkdirSync, rmSync, cpSync, readFileSync, writeFileSync } from "fs";
import { join, dirname } from "path";

// Configurable network: defaults to mainnet
const NETWORK = process.env.NETWORK || process.env.NEXT_PUBLIC_NETWORK || "mainnet";

function run(cmd: string, args: string[], cwd?: string, env?: NodeJS.ProcessEnv) {
  execFileSync(cmd, args, {
    stdio: "inherit",
    cwd,
    env: { ...process.env, ...env },
  });
}

function ensureDir(p: string) {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function main() {
  console.log(`=== Building frontend bundle (network=${NETWORK}) ===`);

  // 1) Ensure frontend has required data files in public/data/
  const deployDir = join("deployments", NETWORK);
  const merkleSrc = join(deployDir, `merkle-output.${NETWORK}.json`);
  const deploymentSrc = join(deployDir, "deployment.json");
  const publicDataDir = join("frontend", "public", "data");
  ensureDir(publicDataDir);

  if (!existsSync(merkleSrc)) {
    throw new Error(`Missing ${merkleSrc}. Run prepare/deploy for network=${NETWORK}.`);
  }
  if (!existsSync(deploymentSrc)) {
    throw new Error(`Missing ${deploymentSrc}. Run deploy for network=${NETWORK}.`);
  }

  const merkleDst = join(publicDataDir, `merkle-output.${NETWORK}.json`);
  const deploymentDst = join(publicDataDir, "deployment.json");
  console.log("Copying deployment data to frontend/public/data/");
  cpSync(merkleSrc, merkleDst, { recursive: false });
  cpSync(deploymentSrc, deploymentDst, { recursive: false });

  // 2) Build frontend with proper NEXT_PUBLIC_NETWORK
  console.log("Building Next.js frontend (standalone)...");
  run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], join("frontend"), {
    NEXT_PUBLIC_NETWORK: NETWORK,
  });

  // 3) Assemble deployable bundle into dist-frontend/
  const distDir = join("dist-frontend");
  if (existsSync(distDir)) {
    console.log("Cleaning existing dist-frontend/");
    rmSync(distDir, { recursive: true, force: true });
  }
  ensureDir(distDir);

  const standaloneDir = join("frontend", ".next", "standalone");
  const staticDir = join("frontend", ".next", "static");
  const publicDir = join("frontend", "public");

  if (!existsSync(join(standaloneDir, "server.js"))) {
    throw new Error("Expected frontend/.next/standalone/server.js after build");
  }
  if (!existsSync(staticDir)) {
    throw new Error("Expected frontend/.next/static after build");
  }

  console.log("Copying standalone server...");
  // Copy entire standalone tree to dist-frontend/
  cpSync(standaloneDir, distDir, { recursive: true });

  console.log("Copying .next/static ...");
  ensureDir(join(distDir, ".next"));
  cpSync(staticDir, join(distDir, ".next", "static"), { recursive: true });

  console.log("Copying public/ (including data files)...");
  cpSync(publicDir, join(distDir, "public"), { recursive: true });

  // 4) Create a README with run instructions
  const readme = `Frontend bundle for ${NETWORK}\n\nRun:\n  cd dist-frontend\n  node server.js\n\nLayout:\n  server.js\n  .next/static/\n  public/ (contains data/*.json)\n`;
  writeFileSync(join(distDir, "README.txt"), readme);

  console.log("=== Bundle ready: dist-frontend/ ===");
}

main();

