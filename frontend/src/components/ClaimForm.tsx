"use client";

import { useState, useEffect } from "react";
import { useAccount, useWriteContract, useReadContract, useChainId } from "wagmi";
import { keccak256, encodeAbiParameters, parseAbiParameters, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { MERKLE_DROP_ABI } from "../config/contract";

interface ClaimProof {
  index: number;
  pubkey: string;
  amount: string;
  proof: string[];
}

interface MerkleOutput {
  root: string;
  proofs: ClaimProof[];
}

interface Deployment {
  address: string;
  merkleRoot: string;
  chainId: string;
}

// test private key for local development only
// corresponds to anvil's first account and mock snapshot index 0
const TEST_PRIVATE_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

export function ClaimForm() {
  const { address } = useAccount();
  const chainId = useChainId();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [merkleData, setMerkleData] = useState<MerkleOutput | null>(null);
  const [selectedClaim, setSelectedClaim] = useState<ClaimProof | null>(null);
  const [status, setStatus] = useState<string>("");

  const { writeContract, isPending, isSuccess, isError, error } = useWriteContract();

  const { data: isClaimed } = useReadContract({
    address: deployment?.address as Hex,
    abi: MERKLE_DROP_ABI,
    functionName: "claimed",
    args: selectedClaim ? [BigInt(selectedClaim.index)] : undefined,
    query: { enabled: !!deployment && !!selectedClaim },
  });

  useEffect(() => {
    Promise.all([
      fetch("/api/deployment").then((r) => r.json()),
      fetch("/api/merkle").then((r) => r.json()),
    ])
      .then(([dep, merkle]) => {
        setDeployment(dep);
        setMerkleData(merkle);
        if (merkle.proofs.length > 0) {
          setSelectedClaim(merkle.proofs[0]);
        }
      })
      .catch((e) => setStatus(`Error loading data: ${e.message}`));
  }, []);

  async function handleClaim() {
    if (!deployment || !selectedClaim || !address) return;

    setStatus("Signing message...");

    try {
      const deploymentChainId = BigInt(deployment.chainId);

      const messageHash = keccak256(
        encodeAbiParameters(
          parseAbiParameters("uint256, address, uint256, uint256, address"),
          [
            deploymentChainId,
            deployment.address as Hex,
            BigInt(selectedClaim.index),
            BigInt(selectedClaim.amount),
            address,
          ]
        )
      );

      const account = privateKeyToAccount(TEST_PRIVATE_KEY);
      const signature = await account.signMessage({ message: { raw: messageHash } });

      setStatus("Submitting claim...");

      writeContract({
        address: deployment.address as Hex,
        abi: MERKLE_DROP_ABI,
        functionName: "claim",
        args: [
          BigInt(selectedClaim.index),
          selectedClaim.pubkey as Hex,
          BigInt(selectedClaim.amount),
          selectedClaim.proof as Hex[],
          address,
          signature,
        ],
      });
    } catch (e) {
      setStatus(`Error: ${e instanceof Error ? e.message : "Unknown error"}`);
    }
  }

  useEffect(() => {
    if (isSuccess) setStatus("Claim successful!");
    if (isError) setStatus(`Claim failed: ${error?.message}`);
  }, [isSuccess, isError, error]);

  if (!deployment || !merkleData) {
    return <div>Loading...</div>;
  }

  return (
    <div className="space-y-4">
      <div className="p-4 bg-gray-100 rounded">
        <h2 className="font-bold mb-2">Contract Info</h2>
        <p className="text-sm">Address: {deployment.address}</p>
        <p className="text-sm">Chain ID: {chainId}</p>
      </div>

      <div className="p-4 bg-gray-100 rounded">
        <h2 className="font-bold mb-2">Select Claim</h2>
        <select
          className="w-full p-2 border rounded"
          value={selectedClaim?.index ?? ""}
          onChange={(e) => {
            const claim = merkleData.proofs.find(
              (p) => p.index === parseInt(e.target.value)
            );
            setSelectedClaim(claim ?? null);
          }}
        >
          {merkleData.proofs.map((proof) => (
            <option key={proof.index} value={proof.index}>
              Index {proof.index} - {(parseInt(proof.amount) / 1e6).toFixed(0)} NIL
            </option>
          ))}
        </select>
      </div>

      {selectedClaim && (
        <div className="p-4 bg-gray-100 rounded">
          <h2 className="font-bold mb-2">Claim Details</h2>
          <p className="text-sm">Index: {selectedClaim.index}</p>
          <p className="text-sm">
            Amount: {(parseInt(selectedClaim.amount) / 1e6).toFixed(0)} NIL
          </p>
          <p className="text-sm break-all">Pubkey: {selectedClaim.pubkey.slice(0, 20)}...</p>
          <p className="text-sm">
            Status: {isClaimed ? "Already Claimed" : "Available"}
          </p>
        </div>
      )}

      <button
        onClick={handleClaim}
        disabled={isPending || isClaimed === true}
        className="w-full px-4 py-2 bg-green-500 text-white rounded hover:bg-green-600 disabled:bg-gray-400"
      >
        {isPending ? "Claiming..." : isClaimed ? "Already Claimed" : "Claim Tokens"}
      </button>

      {status && (
        <div className="p-4 bg-yellow-100 rounded">
          <p className="text-sm">{status}</p>
        </div>
      )}

      <div className="p-4 bg-orange-100 rounded">
        <p className="text-sm text-orange-800">
          Test mode: using hardcoded key. Only index 0 will have valid signature.
        </p>
      </div>
    </div>
  );
}
