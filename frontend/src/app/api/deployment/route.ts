import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

export async function GET() {
  // docker: shared volume mounted at public/data/
  // local dev: scan per-network deployment directories
  const paths = [
    join(process.cwd(), "public", "data", "deployment.json"),
    join(process.cwd(), "..", "deployments", "anvil", "deployment.json"),
    join(process.cwd(), "..", "deployments", "sepolia", "deployment.json"),
    join(process.cwd(), "..", "deployments", "mainnet", "deployment.json"),
  ];

  for (const path of paths) {
    if (existsSync(path)) {
      const data = JSON.parse(readFileSync(path, "utf-8"));
      return NextResponse.json(data);
    }
  }

  return NextResponse.json(
    { error: "Deployment configuration not found" },
    { status: 404 }
  );
}
