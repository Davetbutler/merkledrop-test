import { Router, Request, Response } from "express";
import { getClaimByCosmosAddress } from "../lib/merkle";
import { verifyAdr036Signature, isValidCosmosAddress } from "../lib/cosmos";
import { signAuthorization } from "../lib/signer";
import { ethers } from "ethers";

const router = Router();

interface AuthorizeRequest {
  cosmosAddress: string;
  destination: string;
  signature: string;
  pubkey: string;
}

router.post("/", async (req: Request, res: Response) => {
  try {
    const chainId = BigInt(process.env.CHAIN_ID || "31337");
    const contractAddress = process.env.MERKLE_DROP_ADDRESS;
    const authorizationTtl = parseInt(process.env.AUTHORIZATION_TTL || "300", 10);

    if (!contractAddress) {
      res.status(500).json({ error: "MERKLE_DROP_ADDRESS not configured" });
      return;
    }

    const { cosmosAddress, destination, signature, pubkey } = req.body as AuthorizeRequest;

    // validate inputs
    if (!cosmosAddress || !destination || !signature || !pubkey) {
      res.status(400).json({ error: "Missing required fields" });
      return;
    }

    if (!isValidCosmosAddress(cosmosAddress)) {
      res.status(400).json({ error: "Invalid cosmos address format" });
      return;
    }

    if (!ethers.isAddress(destination)) {
      res.status(400).json({ error: "Invalid EVM destination address" });
      return;
    }

    // check eligibility
    const claim = getClaimByCosmosAddress(cosmosAddress);
    if (!claim) {
      res.status(404).json({ error: "Address not eligible for claim" });
      return;
    }

    // construct and verify the message that was signed
    const message = `Authorize claim for ${cosmosAddress} to ${destination} on ${contractAddress} (chain ${chainId})`;
    const valid = await verifyAdr036Signature(cosmosAddress, message, signature, pubkey);

    if (!valid) {
      res.status(401).json({ error: "Invalid signature" });
      return;
    }

    // generate backend authorization
    const deadline = Math.floor(Date.now() / 1000) + authorizationTtl;

    const backendSignature = await signAuthorization(
      chainId,
      contractAddress,
      claim.index,
      claim.cosmosAddressHash,
      claim.amount,
      destination,
      deadline
    );

    res.json({
      authorization: {
        index: claim.index,
        cosmosAddressHash: claim.cosmosAddressHash,
        amount: claim.amount,
        destination,
        deadline,
        signature: backendSignature,
      },
      proof: claim.proof,
    });
  } catch (error) {
    console.error("Authorization error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
