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
  token: string;
  merkleDrop: string;
  merkleRoot: string;
  chainId: string;
}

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
            deployment.merkleDrop as Hex,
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
        address: deployment.merkleDrop as Hex,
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
    return (
      <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-6">
        <p className="text-white/70">Loading claim data...</p>
      </div>
    );
  }

  return (
    <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-6 space-y-6">
      {/* Contract Info */}
      <div className="border-b border-white/10 pb-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs uppercase tracking-wider text-white/50">Contract</span>
          <span className="text-xs uppercase tracking-wider text-white/50">Chain {chainId}</span>
        </div>
        <p className="font-mono text-sm text-white/80 break-all">{deployment.merkleDrop}</p>
      </div>

      {/* Select Allocation */}
      <div>
        <label className="block text-xs uppercase tracking-wider text-white/50 mb-2">
          Select Allocation
        </label>
        <select
          className="w-full p-3 bg-indigo-900/50 border border-white/20 rounded text-white focus:outline-none focus:border-blue-500"
          value={selectedClaim?.index ?? ""}
          onChange={(e) => {
            const claim = merkleData.proofs.find(
              (p) => p.index === parseInt(e.target.value)
            );
            setSelectedClaim(claim ?? null);
          }}
        >
          {merkleData.proofs.map((proof) => (
            <option key={proof.index} value={proof.index} className="bg-indigo-950">
              Index {proof.index} — {(parseInt(proof.amount) / 1e6).toLocaleString()} NIL
            </option>
          ))}
        </select>
      </div>

      {/* Claim Details */}
      {selectedClaim && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 space-y-3">
          <h3 className="text-sm font-medium text-white mb-3">Claim Details</h3>

          <div className="flex justify-between">
            <span className="text-sm text-white/50">Index</span>
            <span className="text-sm text-white font-mono">{selectedClaim.index}</span>
          </div>

          <div className="flex justify-between">
            <span className="text-sm text-white/50">Amount</span>
            <span className="text-sm text-white font-mono">
              {(parseInt(selectedClaim.amount) / 1e6).toLocaleString()} NIL
            </span>
          </div>

          <div>
            <span className="text-sm text-white/50 block mb-1">Pubkey</span>
            <p className="font-mono text-xs text-white/60 break-all">{selectedClaim.pubkey}</p>
          </div>

          <div className="flex justify-between pt-2 border-t border-white/10">
            <span className="text-sm text-white/50">Status</span>
            {isClaimed ? (
              <span className="text-sm text-white/50">Already Claimed</span>
            ) : (
              <span className="text-sm text-emerald-400">Available</span>
            )}
          </div>
        </div>
      )}

      {/* Claim Button */}
      <button
        onClick={handleClaim}
        disabled={isPending || isClaimed === true}
        className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isPending ? "Claiming..." : isClaimed ? "Already Claimed" : "Claim Tokens"}
      </button>

      {/* Status Messages */}
      {status && (
        <div className={`rounded p-3 text-sm ${
          status.includes("successful")
            ? "bg-emerald-500/20 border border-emerald-500/30 text-emerald-300"
            : status.includes("failed") || status.includes("Error")
            ? "bg-red-500/20 border border-red-500/30 text-red-300"
            : "bg-blue-500/20 border border-blue-500/30 text-white/80"
        }`}>
          {status}
        </div>
      )}

      {/* Test Mode Warning */}
      <div className="rounded p-3 bg-yellow-500/10 border border-yellow-500/30">
        <p className="text-sm text-yellow-300">
          Test mode: using hardcoded key. Only index 0 will have valid signature.
        </p>
      </div>
    </div>
  );
}
