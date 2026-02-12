import { NextResponse } from "next/server";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const DATA_PATH = join(process.cwd(), "public", "data", "deployment.json");

export async function GET() {
  if (!existsSync(DATA_PATH)) {
    return NextResponse.json(
      { error: "Deployment configuration not found. Run the deploy script first." },
      { status: 404 },
    );
  }

  const data = JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  return NextResponse.json(data);
}
