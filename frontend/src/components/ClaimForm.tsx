"use client";

import { useState, useEffect } from "react";
import { useAccount, useAccountEffect, useWriteContract, useReadContract, useChainId, useSignMessage } from "wagmi";
import { keccak256, encodeAbiParameters, parseAbiParameters, Hex, getAddress, hexToBytes } from "viem";
import { sha256 } from "@noble/hashes/sha256";
import { ripemd160 } from "@noble/hashes/ripemd160";
import { bech32 } from "bech32";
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

function pubkeyToAddress(pubkey: Hex): Hex {
  const hash = keccak256(pubkey);
  return getAddress(`0x${hash.slice(-40)}`) as Hex;
}

function pubkeyToNillionAddress(pubkey: Hex): string {
  const bytes = hexToBytes(pubkey);
  // compress: x-coord (first 32 bytes) + prefix based on y parity
  const x = bytes.slice(0, 32);
  const y = bytes.slice(32, 64);
  const prefix = (y[31] & 1) === 0 ? 0x02 : 0x03;
  const compressed = new Uint8Array([prefix, ...x]);
  const hash = ripemd160(sha256(compressed));
  const words = bech32.toWords(hash);
  return bech32.encode("nillion", words);
}

export function ClaimForm() {
  const { address } = useAccount();
  const chainId = useChainId();
  const [currentAddress, setCurrentAddress] = useState<string | undefined>(address);

  useAccountEffect({
    onConnect(data) {
      setCurrentAddress(data.address);
    },
    onDisconnect() {
      setCurrentAddress(undefined);
    },
  });

  // sync address changes that don't trigger connect/disconnect
  useEffect(() => {
    if (address !== currentAddress) {
      setCurrentAddress(address);
    }
  }, [address, currentAddress]);
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [merkleData, setMerkleData] = useState<MerkleOutput | null>(null);
  const [selectedClaim, setSelectedClaim] = useState<ClaimProof | null>(null);
  const [status, setStatus] = useState<string>("");

  const { writeContract, isPending: isWritePending, isSuccess, isError, error } = useWriteContract();
  const { signMessageAsync, isPending: isSignPending } = useSignMessage();
  const isPending = isWritePending || isSignPending;

  const { data: isClaimed, refetch: refetchClaimed } = useReadContract({
    address: deployment?.merkleDrop as Hex,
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
      })
      .catch((e) => setStatus(`Error loading data: ${e.message}`));
  }, []);

  useEffect(() => {
    setStatus("");
    if (!merkleData || !currentAddress) {
      setSelectedClaim(null);
      return;
    }
    const claim = merkleData.proofs.find((p) => {
      const claimAddress = pubkeyToAddress(p.pubkey as Hex);
      return claimAddress.toLowerCase() === currentAddress.toLowerCase();
    });
    setSelectedClaim(claim ?? null);
  }, [merkleData, currentAddress]);

  useEffect(() => {
    if (selectedClaim) {
      refetchClaimed();
    }
  }, [selectedClaim, refetchClaimed]);

  async function handleClaim() {
    if (!deployment || !selectedClaim || !currentAddress) return;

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
            currentAddress as Hex,
          ]
        )
      );

      const signature = await signMessageAsync({ message: { raw: messageHash } });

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
          currentAddress as Hex,
          signature,
        ],
      });
    } catch (e) {
      setStatus(`Error: ${e instanceof Error ? e.message : "Unknown error"}`);
    }
  }

  useEffect(() => {
    if (isSuccess) {
      setStatus("Claim successful!");
      refetchClaimed();
    }
    if (isError) setStatus(`Claim failed: ${error?.message}`);
  }, [isSuccess, isError, error, refetchClaimed]);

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

      {/* Claim Details */}
      {selectedClaim ? (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 space-y-3">
          <h3 className="text-sm font-medium text-white mb-3">Your Allocation</h3>

          <div className="flex justify-between">
            <span className="text-sm text-white/50">Amount</span>
            <span className="text-sm text-white font-mono">
              {(parseInt(selectedClaim.amount) / 1e6).toLocaleString()} NIL
            </span>
          </div>

          <div>
            <span className="text-sm text-white/50 block mb-1">Nillion Address</span>
            <p className="font-mono text-xs text-white/60 break-all">
              {pubkeyToNillionAddress(selectedClaim.pubkey as Hex)}
            </p>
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
      ) : (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4">
          <p className="text-sm text-white/50 text-center">
            This wallet is not eligible for the airdrop.
          </p>
        </div>
      )}

      {/* Claim Button */}
      {selectedClaim && (
        <button
          onClick={handleClaim}
          disabled={isPending || isClaimed === true}
          className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isPending ? "Claiming..." : isClaimed ? "Already Claimed" : "Claim Tokens"}
        </button>
      )}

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

    </div>
  );
}
