"use client";

import { useState, useEffect, useCallback } from "react";
import { useSendTransaction, useWaitForTransactionReceipt, useReadContract, useChainId, useSwitchChain } from "wagmi";
import { Hex, toHex, encodeFunctionData } from "viem";
import { MERKLE_DROP_ABI } from "../config/contract";
import { connectKeplr, signWithKeplr, isKeplrInstalled, KeplrConnection } from "../lib/keplr";

interface Deployment {
  token: string;
  merkleDrop: string;
  chainId: string;
}

interface ClaimProof {
  index: number;
  cosmosAddress: string;
  cosmosAddressHash: string;
  amount: string;
  proof: string[];
}

interface ClaimData {
  index: number;
  amount: string;
  proof: string[];
  pubkey: Uint8Array;
  signature: string;
}

type ClaimStep = "connect-keplr" | "check-eligibility" | "connect-evm" | "sign" | "claim" | "success" | "already-claimed";

const REVERT_REASONS: Record<string, string> = {
  InvalidProof: "The merkle proof is invalid. Please try again or contact support.",
  InvalidSignature: "The Keplr signature could not be verified on-chain. Please sign again.",
  PubkeyAddressMismatch: "The public key does not match the Cosmos address. Please reconnect Keplr.",
  AlreadyClaimed: "This allocation has already been claimed.",
  InvalidPubkeyLength: "Invalid public key format. Please reconnect Keplr and try again.",
  InvalidSignatureLength: "Invalid signature format. Please sign again with Keplr.",
};

function parseRevertReason(errorMessage: string): string {
  for (const [reason, friendly] of Object.entries(REVERT_REASONS)) {
    if (errorMessage.includes(reason)) {
      return friendly;
    }
  }
  return errorMessage;
}

interface ClaimFormProps {
  evmAddress?: string;
  evmConnected: boolean;
  onConnectEvm: () => void;
  onDisconnectEvm: () => void;
}

export function ClaimForm({ evmAddress, evmConnected, onConnectEvm, onDisconnectEvm }: ClaimFormProps) {
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();

  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [keplrConnection, setKeplrConnection] = useState<KeplrConnection | null>(null);
  const [eligibility, setEligibility] = useState<ClaimProof | null>(null);
  const [claimData, setClaimData] = useState<ClaimData | null>(null);
  const [step, setStep] = useState<ClaimStep>("connect-keplr");
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [claimSucceeded, setClaimSucceeded] = useState(false);

  const { sendTransaction, isPending: isClaimPending, isError, error: claimError, data: txHash, reset: resetTx } = useSendTransaction();

  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash: txHash });

  const { data: isClaimed, refetch: refetchClaimed, error: claimedReadError, isLoading: isClaimedLoading } = useReadContract({
    address: deployment?.merkleDrop as Hex,
    abi: MERKLE_DROP_ABI,
    functionName: "claimed",
    args: eligibility?.index !== undefined ? [BigInt(eligibility.index)] : undefined,
    query: {
      enabled: !!deployment && eligibility?.index !== undefined,
      refetchInterval: false,
      refetchOnWindowFocus: false,
      refetchOnMount: true,
      retry: 1,
      staleTime: Infinity,
    },
  });

  // load deployment config
  useEffect(() => {
    fetch("/api/deployment")
      .then((r) => r.json())
      .then(setDeployment)
      .catch((e) => setError(`Failed to load deployment: ${e.message}`));
  }, []);

  // check if claimed status is still loading
  const claimedStatusPending = eligibility && (isClaimed === undefined || isClaimedLoading);

  const expectedChainId = deployment ? parseInt(deployment.chainId) : undefined;
  const isWrongNetwork = evmConnected && expectedChainId !== undefined && chainId !== expectedChainId;

  // update step based on state
  useEffect(() => {
    if (claimSucceeded) {
      if (isClaimed) {
        setStep("already-claimed");
      } else {
        setStep("success");
      }
      return;
    }

    if (!keplrConnection) {
      setStep("connect-keplr");
    } else if (!eligibility) {
      setStep("check-eligibility");
    } else if (claimedStatusPending) {
      setStep("check-eligibility");
    } else if (isClaimed) {
      setStep("already-claimed");
    } else if (isClaimed === false && !evmConnected) {
      setStep("connect-evm");
    } else if (isClaimed === false && !claimData) {
      setStep("sign");
    } else if (isClaimed === false && claimData) {
      setStep("claim");
    }
  }, [keplrConnection, eligibility, evmConnected, claimData, isClaimed, claimedStatusPending, claimSucceeded]);

  useEffect(() => {
    if (txHash && isConfirming && !claimSucceeded) {
      setStatus("Transaction submitted, waiting for confirmation...");
    }
    if (isSuccess && txHash && !claimSucceeded) {
      setClaimSucceeded(true);
      setStep("success");
      setStatus("Claim successful!");
      setClaimData(null);
      refetchClaimed();
    }
    if (isError && claimError?.message) {
      setError(parseRevertReason(claimError.message));
    }
  }, [isSuccess, isConfirming, isError, claimError, refetchClaimed, claimSucceeded, txHash]);

  const handleConnectKeplr = useCallback(async () => {
    setError("");
    setStatus("Connecting to Keplr...");

    if (!isKeplrInstalled()) {
      setError("Keplr wallet not found. Please install the Keplr browser extension.");
      setStatus("");
      return;
    }

    try {
      const connection = await connectKeplr();
      setKeplrConnection(connection);
      setStatus("");
    } catch (e) {
      setError(`Failed to connect Keplr: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, []);

  // check eligibility when keplr connects
  useEffect(() => {
    if (!keplrConnection || eligibility) return;

    fetch(`/api/merkle?address=${encodeURIComponent(keplrConnection.address)}`)
      .then((r) => {
        if (r.status === 404) {
          setError("This Nillion address is not eligible to claim NIL.");
          return null;
        }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((proof) => {
        if (proof) setEligibility(proof);
      })
      .catch((e) => setError(`Failed to check eligibility: ${e.message}`));
  }, [keplrConnection, eligibility]);

  const handleSign = useCallback(async () => {
    if (!keplrConnection || !evmAddress || !eligibility || !deployment || isClaimed === true || claimedStatusPending) return;

    setError("");
    setStatus("Please sign with Keplr to authorize the claim...");

    try {
      // build the claim message (must match contract's _buildClaimMessage)
      const message = `Claim NIL for ${keplrConnection.address} to ${evmAddress.toLowerCase()} on ${deployment.merkleDrop.toLowerCase()} (chain ${chainId})`;
      const { signature } = await signWithKeplr(keplrConnection.address, message);

      // decode base64 signature to bytes then to hex
      const sigBytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));

      setClaimData({
        index: eligibility.index,
        amount: eligibility.amount,
        proof: eligibility.proof,
        pubkey: keplrConnection.pubkey,
        signature: toHex(sigBytes),
      });
      setStatus("");
    } catch (e) {
      setError(`Signing failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [keplrConnection, evmAddress, eligibility, isClaimed, claimedStatusPending]);

  const handleClaim = useCallback(async () => {
    if (!deployment || !claimData || !evmAddress || !keplrConnection) return;

    setError("");
    setStatus("Submitting claim transaction...");

    try {
      const data = encodeFunctionData({
        abi: MERKLE_DROP_ABI,
        functionName: "claim",
        args: [
          BigInt(claimData.index),
          BigInt(claimData.amount),
          claimData.proof as Hex[],
          evmAddress as Hex,
          toHex(claimData.pubkey),
          claimData.signature as Hex,
          keplrConnection.address,
        ],
      });
      sendTransaction({
        to: deployment.merkleDrop as Hex,
        data,
      });
    } catch (e) {
      setError(`Claim failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [deployment, claimData, evmAddress, keplrConnection, sendTransaction]);

  if (!deployment) {
    return (
      <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-6">
        <p className="text-white/70">Loading...</p>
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

      {/* Step Progress */}
      <div className="flex items-center justify-between text-xs">
        {["Keplr", "Eligibility", "Wallet", "Sign", "Claim"].map((label, i) => {
          const steps: ClaimStep[] = ["connect-keplr", "check-eligibility", "connect-evm", "sign", "claim"];
          const currentIndex = steps.indexOf(step);
          const isActive = i === currentIndex;
          const isComplete = i < currentIndex || step === "success";

          return (
            <div key={label} className="flex items-center">
              <div
                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${
                  isComplete
                    ? "bg-emerald-500 text-white"
                    : isActive
                    ? "bg-blue-500 text-white"
                    : "bg-white/10 text-white/50"
                }`}
              >
                {isComplete ? "✓" : i + 1}
              </div>
              <span className={`ml-1 ${isActive ? "text-white" : "text-white/50"}`}>{label}</span>
              {i < 4 && <div className="w-4 h-px bg-white/20 mx-2" />}
            </div>
          );
        })}
      </div>

      {/* Cosmos Address */}
      {keplrConnection && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 flex items-center justify-between">
          <div>
            <span className="text-sm text-white/50 block mb-1">Nillion Address</span>
            <p className="font-mono text-sm text-white/80 break-all">{keplrConnection.address}</p>
          </div>
          <button
            onClick={() => {
              setKeplrConnection(null);
              setEligibility(null);
              setClaimData(null);
              setClaimSucceeded(false);
            }}
            className="text-sm text-white/50 hover:text-white transition-colors ml-4"
          >
            Disconnect
          </button>
        </div>
      )}

      {/* EVM Address */}
      {evmConnected && evmAddress && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 flex items-center justify-between">
          <div>
            <span className="text-sm text-white/50 block mb-1">EVM Address</span>
            <p className="font-mono text-sm text-white/80">
              {evmAddress.slice(0, 6)}...{evmAddress.slice(-4)}
            </p>
          </div>
          <button
            onClick={onDisconnectEvm}
            className="text-sm text-white/50 hover:text-white transition-colors"
          >
            Disconnect
          </button>
        </div>
      )}

      {/* Eligibility Info */}
      {eligibility && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 space-y-3">
          <h3 className="text-sm font-medium text-white mb-3">Your Allocation</h3>

          <div className="flex justify-between">
            <span className="text-sm text-white/50">Amount</span>
            <span className="text-sm text-white font-mono">
              {(parseInt(eligibility.amount || "0") / 1e6).toLocaleString()} NIL
            </span>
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

      {/* Network Mismatch Warning */}
      {isWrongNetwork && expectedChainId !== undefined && (
        <div className="bg-amber-500/20 border border-amber-500/30 rounded p-4 space-y-3">
          <p className="text-amber-300 text-sm">
            Wrong network. Please switch to chain {expectedChainId} to continue.
          </p>
          <button
            onClick={() => switchChain({ chainId: expectedChainId })}
            className="w-full px-4 py-3 bg-amber-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-amber-500 transition-all"
          >
            Switch Network
          </button>
        </div>
      )}

      {/* Action Buttons */}
      <div className="space-y-3">
        {step === "connect-keplr" && (
          <button
            onClick={handleConnectKeplr}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
          >
            Connect Keplr Wallet
          </button>
        )}

        {step === "check-eligibility" && (
          <div className="text-center text-white/70 text-sm py-3">
            {isClaimedLoading ? "Reading contract..." : "Checking claim status..."}
            {eligibility?.index !== undefined && (
              <span className="block text-xs mt-1">Index: {eligibility.index}</span>
            )}
            {claimedReadError && (
              <span className="block text-xs mt-1 text-red-400">
                Error: {claimedReadError.message}
              </span>
            )}
          </div>
        )}

        {step === "connect-evm" && (
          <button
            onClick={onConnectEvm}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
          >
            Connect Wallet
          </button>
        )}

        {step === "sign" && (
          <button
            onClick={handleSign}
            disabled={!evmAddress || isClaimed === true || !!claimedStatusPending || isWrongNetwork}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50"
          >
            {claimedStatusPending ? "Checking status..." : "Sign with Keplr"}
          </button>
        )}

        {step === "claim" && (
          <button
            onClick={handleClaim}
            disabled={isClaimPending || isClaimed === true || isWrongNetwork}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isClaimPending ? "Claiming..." : isClaimed ? "Already Claimed" : "Claim Tokens"}
          </button>
        )}

        {step === "success" && (
          <div className="bg-emerald-500/20 border border-emerald-500/30 rounded p-4 text-center">
            <span className="text-emerald-300 text-lg">Claim Successful!</span>
          </div>
        )}

        {step === "already-claimed" && (
          <div className="bg-white/10 border border-white/20 rounded p-4 text-center">
            <span className="text-white/70 text-lg">Already Claimed</span>
            <p className="text-white/50 text-sm mt-2">This allocation has already been claimed.</p>
          </div>
        )}
      </div>

      {/* Status Messages */}
      {status && (
        <div className="bg-blue-500/20 border border-blue-500/30 rounded p-3 text-sm text-white/80">
          {status}
        </div>
      )}

      {/* Error Messages */}
      {error && (
        <div className="bg-red-500/20 border border-red-500/30 rounded p-3 text-sm text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}
