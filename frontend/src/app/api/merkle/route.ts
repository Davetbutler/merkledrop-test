import { NextRequest, NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

interface ClaimProof {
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

let cached: MerkleOutput | null = null;

function loadMerkleData(): MerkleOutput | null {
  if (cached) return cached;

  // docker: shared volume mounted at public/data/
  // local dev: scan per-network deployment directories
  const paths = [
    join(process.cwd(), "public", "data", "merkle-output.json"),
    join(process.cwd(), "..", "deployments", "anvil", "merkle-output.json"),
    join(process.cwd(), "..", "deployments", "sepolia", "merkle-output.json"),
    join(process.cwd(), "..", "deployments", "mainnet", "merkle-output.json"),
  ];

  for (const path of paths) {
    if (existsSync(path)) {
      cached = JSON.parse(readFileSync(path, "utf-8"));
      return cached;
    }
  }

  return null;
}

export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address");

  const data = loadMerkleData();
  if (!data) {
    return NextResponse.json(
      { error: "Merkle data not found" },
      { status: 404 }
    );
  }

  if (!address) {
    // return just the root, not the full proofs array
    return NextResponse.json({ root: data.root, totalProofs: data.proofs.length });
  }

  const proof = data.proofs.find(
    (p) => p.cosmosAddress.toLowerCase() === address.toLowerCase()
  );

  if (!proof) {
    return NextResponse.json(
      { error: "Address not eligible" },
      { status: 404 }
    );
  }

  return NextResponse.json(proof);
}
