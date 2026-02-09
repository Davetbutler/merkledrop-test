import express, { Request, Response } from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import dotenv from "dotenv";
import { existsSync } from "fs";
import { join } from "path";
import { initializeSigner, getSignerAddress } from "./lib/signer";
import { loadMerkleData, getMerkleRoot } from "./lib/merkle";
import eligibilityRouter from "./routes/eligibility";
import authorizeRouter from "./routes/authorize";

// load .env from multiple possible locations
const envPaths = [
  join(process.cwd(), "config", ".env"),  // docker mount
  join(process.cwd(), ".env"),             // local dev
];

for (const envPath of envPaths) {
  if (existsSync(envPath)) {
    dotenv.config({ path: envPath });
    console.log(`Loaded env from: ${envPath}`);
    break;
  }
}

console.log("\n=== Backend Startup Checks ===\n");

// check required files exist
const merkleDataPaths = [
  join(__dirname, "../merkle-output.json"),
  join(process.cwd(), "merkle-output.json"),
];

const merkleFileFound = merkleDataPaths.find(p => existsSync(p));
if (!merkleFileFound) {
  console.error("ERROR: merkle-output.json not found");
  console.error("Checked paths:");
  merkleDataPaths.forEach(p => console.error(`  - ${p}`));
  process.exit(1);
}
console.log(`Merkle data: ${merkleFileFound}`);

// check required environment variables
const requiredEnvVars = ["BACKEND_PRIVATE_KEY", "MERKLE_DROP_ADDRESS"] as const;
const missingVars = requiredEnvVars.filter(v => !process.env[v]);

if (missingVars.length > 0) {
  console.error("\nERROR: Missing required environment variables:");
  missingVars.forEach(v => console.error(`  - ${v}`));
  process.exit(1);
}

const privateKey = process.env.BACKEND_PRIVATE_KEY!;
const merkleDropAddress = process.env.MERKLE_DROP_ADDRESS!;

// initialize signer
initializeSigner(privateKey);
console.log(`Signer address: ${getSignerAddress()}`);
console.log(`MerkleDrop contract: ${merkleDropAddress}`);

// load and validate merkle data
try {
  loadMerkleData();
  console.log(`Merkle root: ${getMerkleRoot()}`);
} catch (error) {
  console.error("\nERROR: Failed to load merkle data:", error);
  process.exit(1);
}

console.log("\n=== Startup checks passed ===\n");

const app = express();
const port = process.env.PORT || 3001;

app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:3000" }));
app.use(express.json({ limit: "10kb" }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

// routes
app.use("/api/eligibility", apiLimiter, eligibilityRouter);
app.use("/api/authorize", apiLimiter, authorizeRouter);

// health check
app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.listen(port, () => {
  console.log(`Backend server running on port ${port}`);
});
