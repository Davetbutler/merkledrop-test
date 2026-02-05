import { Router, Request, Response } from "express";
import { getClaimByCosmosAddress } from "../lib/merkle";
import { isValidCosmosAddress } from "../lib/cosmos";

const router = Router();

router.get("/:cosmosAddress", (req: Request, res: Response) => {
  const cosmosAddress = req.params.cosmosAddress as string;

  if (!isValidCosmosAddress(cosmosAddress)) {
    res.status(400).json({ error: "Invalid cosmos address format" });
    return;
  }

  const claim = getClaimByCosmosAddress(cosmosAddress);

  if (!claim) {
    res.json({
      eligible: false,
      cosmosAddress,
    });
    return;
  }

  res.json({
    eligible: true,
    cosmosAddress: claim.cosmosAddress,
    index: claim.index,
    amount: claim.amount,
    cosmosAddressHash: claim.cosmosAddressHash,
  });
});

export default router;
