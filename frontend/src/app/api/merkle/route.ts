import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

export async function GET() {
  const path = join(process.cwd(), "..", "merkle-output.json");

  if (!existsSync(path)) {
    return NextResponse.json(
      { error: "Merkle data not found. Run 'npm run generate-merkle' first." },
      { status: 404 }
    );
  }

  const data = JSON.parse(readFileSync(path, "utf-8"));
  return NextResponse.json(data);
}
