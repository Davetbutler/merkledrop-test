import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const DATA_PATH = join(process.cwd(), "public", "data", "deployment.json");
let cached: any | null = null;

export async function GET() {
  if (!existsSync(DATA_PATH)) {
    return NextResponse.json(
      { error: "Deployment configuration not found. Run the deploy script first." },
      { status: 404 },
    );
  }

  if (cached === null) {
    cached = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  }
  return NextResponse.json(cached);
}
