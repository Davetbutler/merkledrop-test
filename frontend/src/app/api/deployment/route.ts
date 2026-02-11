import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

function deploymentPath(): string | null {
  const network = process.env.NEXT_PUBLIC_NETWORK;
  if (network) {
    const path = join(process.cwd(), "..", "deployments", network, "deployment.json");
    return existsSync(path) ? path : null;
  }

  // docker: shared volume mounted at public/data/
  const dockerPath = join(process.cwd(), "public", "data", "deployment.json");
  return existsSync(dockerPath) ? dockerPath : null;
}

export async function GET() {
  const path = deploymentPath();
  if (!path) {
    const network = process.env.NEXT_PUBLIC_NETWORK;
    const hint = network
      ? `deployments/${network}/deployment.json not found. Run the deploy script first.`
      : "Set NEXT_PUBLIC_NETWORK (e.g. anvil, sepolia, mainnet-fork) or mount via Docker volume.";
    return NextResponse.json({ error: `Deployment configuration not found. ${hint}` }, { status: 404 });
  }

  const data = JSON.parse(readFileSync(path, "utf-8"));
  return NextResponse.json(data);
}
