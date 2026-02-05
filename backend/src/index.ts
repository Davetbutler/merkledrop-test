import express, { Request, Response } from "express";
import cors from "cors";
import dotenv from "dotenv";
import { initializeSigner, getSignerAddress } from "./lib/signer";
import { loadMerkleData, getMerkleRoot } from "./lib/merkle";
import eligibilityRouter from "./routes/eligibility";
import authorizeRouter from "./routes/authorize";

dotenv.config();

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// validate required environment variables
const privateKey = process.env.BACKEND_PRIVATE_KEY;
if (!privateKey) {
  console.error("BACKEND_PRIVATE_KEY environment variable is required");
  process.exit(1);
}

const merkleDropAddress = process.env.MERKLE_DROP_ADDRESS;
if (!merkleDropAddress) {
  console.error("MERKLE_DROP_ADDRESS environment variable is required");
  process.exit(1);
}

initializeSigner(privateKey);
console.log("Backend signer address:", getSignerAddress());
console.log("MerkleDrop contract:", merkleDropAddress);

// load merkle data
try {
  loadMerkleData();
  console.log("Merkle root:", getMerkleRoot());
} catch (error) {
  console.error("Failed to load merkle data:", error);
  process.exit(1);
}

// routes
app.use("/api/eligibility", eligibilityRouter);
app.use("/api/authorize", authorizeRouter);

// health check
app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    signerAddress: getSignerAddress(),
    merkleRoot: getMerkleRoot(),
  });
});

app.listen(port, () => {
  console.log(`Backend server running on port ${port}`);
});
