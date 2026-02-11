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

  let path: string | undefined;

  const network = process.env.NEXT_PUBLIC_NETWORK;
  if (network) {
    const candidate = join(process.cwd(), "..", "deployments", network, "merkle-output.json");
    if (existsSync(candidate)) path = candidate;
  } else {
    // docker: shared volume mounted at public/data/
    const dockerPath = join(process.cwd(), "public", "data", "merkle-output.json");
    if (existsSync(dockerPath)) path = dockerPath;
  }

  if (!path) return null;
  cached = JSON.parse(readFileSync(path, "utf-8"));
  return cached;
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
