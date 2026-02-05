import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

export async function GET() {
  // check docker mount location first, then local dev location
  const paths = [
    join(process.cwd(), "public", "merkle-output.json"),
    join(process.cwd(), "..", "merkle-output.json"),
  ];

  for (const path of paths) {
    if (existsSync(path)) {
      const data = JSON.parse(readFileSync(path, "utf-8"));
      return NextResponse.json(data);
    }
  }

  return NextResponse.json(
    { error: "Merkle data not found" },
    { status: 404 }
  );
}
