"use client";

import { useState, useEffect, useCallback } from "react";
import { useWriteContract, useReadContract, useChainId } from "wagmi";
import { Hex } from "viem";
import { MERKLE_DROP_ABI } from "../config/contract";
import { connectKeplr, signWithKeplr, isKeplrInstalled } from "../lib/keplr";

interface Deployment {
  token: string;
  merkleDrop: string;
  merkleRoot: string;
  trustedSigner: string;
  chainId: string;
}

interface EligibilityResponse {
  eligible: boolean;
  cosmosAddress?: string;
  index?: number;
  amount?: string;
  cosmosAddressHash?: string;
}

interface AuthorizationResponse {
  authorization: {
    index: number;
    cosmosAddressHash: string;
    amount: string;
    destination: string;
    deadline: number;
    signature: string;
  };
  proof: string[];
}

type ClaimStep = "connect-keplr" | "check-eligibility" | "connect-evm" | "authorize" | "claim" | "success" | "already-claimed";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

interface ClaimFormProps {
  evmAddress?: string;
  evmConnected: boolean;
  onConnectEvm: () => void;
  onDisconnectEvm: () => void;
}

export function ClaimForm({ evmAddress, evmConnected, onConnectEvm, onDisconnectEvm }: ClaimFormProps) {
  const chainId = useChainId();

  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [cosmosAddress, setCosmosAddress] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState<EligibilityResponse | null>(null);
  const [authorization, setAuthorization] = useState<AuthorizationResponse | null>(null);
  const [step, setStep] = useState<ClaimStep>("connect-keplr");
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [claimSucceeded, setClaimSucceeded] = useState(false);

  const { writeContract, isPending: isClaimPending, isSuccess, isError, error: claimError } = useWriteContract();

  const { data: isClaimed, refetch: refetchClaimed, error: claimedReadError, isLoading: isClaimedLoading } = useReadContract({
    address: deployment?.merkleDrop as Hex,
    abi: MERKLE_DROP_ABI,
    functionName: "claimed",
    args: eligibility?.index !== undefined ? [BigInt(eligibility.index)] : undefined,
    query: { enabled: !!deployment && eligibility?.index !== undefined },
  });


  // load deployment config
  useEffect(() => {
    fetch("/api/deployment")
      .then((r) => r.json())
      .then(setDeployment)
      .catch((e) => setError(`Failed to load deployment: ${e.message}`));
  }, []);

  // check if claimed status is still loading (query enabled but no result yet)
  const claimedStatusPending = eligibility?.eligible && (isClaimed === undefined || isClaimedLoading);

  // update step based on state
  useEffect(() => {
    // once claimed successfully, stay on success (or already-claimed after refetch)
    if (claimSucceeded) {
      if (isClaimed) {
        setStep("already-claimed");
      } else {
        setStep("success");
      }
      return;
    }

    if (!cosmosAddress) {
      setStep("connect-keplr");
    } else if (!eligibility) {
      setStep("check-eligibility");
    } else if (!eligibility.eligible) {
      setStep("connect-keplr");
    } else if (claimedStatusPending) {
      setStep("check-eligibility"); // wait while checking claimed status
    } else if (isClaimed) {
      setStep("already-claimed");
    } else if (isClaimed === false && !evmConnected) {
      setStep("connect-evm");
    } else if (isClaimed === false && !authorization) {
      setStep("authorize");
    } else if (isClaimed === false && authorization) {
      setStep("claim");
    }
  }, [cosmosAddress, eligibility, evmConnected, authorization, isClaimed, claimedStatusPending, claimSucceeded]);

  useEffect(() => {
    if (isSuccess && !claimSucceeded) {
      setClaimSucceeded(true);
      setStep("success");
      setStatus("Claim successful!");
      setAuthorization(null);
      refetchClaimed();
    }
    if (isError) {
      setError(`Claim failed: ${claimError?.message}`);
    }
  }, [isSuccess, isError, claimError, refetchClaimed, claimSucceeded]);

  // clear authorization if the EVM address changes, since the signature is bound to the destination
  useEffect(() => {
    setAuthorization(null);
  }, [evmAddress]);


  const handleConnectKeplr = useCallback(async () => {
    setError("");
    setStatus("Connecting to Keplr...");

    if (!isKeplrInstalled()) {
      setError("Keplr wallet not found. Please install the Keplr browser extension.");
      setStatus("");
      return;
    }

    try {
      const address = await connectKeplr();
      setCosmosAddress(address);
      setStatus("");
    } catch (e) {
      setError(`Failed to connect Keplr: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, []);

  const checkEligibility = useCallback(async () => {
    if (!cosmosAddress) return;

    setError("");
    setStatus("Checking eligibility...");

    try {
      const response = await fetch(`${BACKEND_URL}/api/eligibility/${cosmosAddress}`);
      const data: EligibilityResponse = await response.json();
      setEligibility(data);
      setStatus("");

      if (!data.eligible) {
        setError("This Nillion address is not eligible for the airdrop.");
      }
    } catch (e) {
      setError(`Failed to check eligibility: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [cosmosAddress]);

  useEffect(() => {
    if (cosmosAddress && !eligibility) {
      checkEligibility();
    }
  }, [cosmosAddress, eligibility, checkEligibility]);

  const handleAuthorize = useCallback(async () => {
    if (!cosmosAddress || !evmAddress || !deployment || !eligibility?.eligible || isClaimed || claimedStatusPending) return;

    setError("");
    setStatus("Please sign with Keplr to authorize...");

    try {
      const message = `Authorize claim for ${cosmosAddress} to ${evmAddress} on ${deployment.merkleDrop} (chain ${chainId})`;
      const { signature, pubkey } = await signWithKeplr(cosmosAddress, message);

      setStatus("Getting authorization from backend...");

      const response = await fetch(`${BACKEND_URL}/api/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cosmosAddress,
          destination: evmAddress,
          signature,
          pubkey,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Authorization failed");
      }

      const data: AuthorizationResponse = await response.json();
      setAuthorization(data);
      setStatus("");
    } catch (e) {
      setError(`Authorization failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [cosmosAddress, evmAddress, eligibility, isClaimed, claimedStatusPending]);

  const handleClaim = useCallback(async () => {
    if (!deployment || !authorization || !evmAddress) return;

    setError("");
    setStatus("Submitting claim transaction...");

    try {
      writeContract({
        address: deployment.merkleDrop as Hex,
        abi: MERKLE_DROP_ABI,
        functionName: "claim",
        args: [
          BigInt(authorization.authorization.index),
          authorization.authorization.cosmosAddressHash as Hex,
          BigInt(authorization.authorization.amount),
          authorization.proof as Hex[],
          evmAddress as Hex,
          authorization.authorization.signature as Hex,
          BigInt(authorization.authorization.deadline),
        ],
      });
    } catch (e) {
      setError(`Claim failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [deployment, authorization, evmAddress, writeContract]);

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
        {["Keplr", "Eligibility", "MetaMask", "Authorize", "Claim"].map((label, i) => {
          const steps: ClaimStep[] = ["connect-keplr", "check-eligibility", "connect-evm", "authorize", "claim"];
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
      {cosmosAddress && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 flex items-center justify-between">
          <div>
            <span className="text-sm text-white/50 block mb-1">Nillion Address</span>
            <p className="font-mono text-sm text-white/80 break-all">{cosmosAddress}</p>
          </div>
          <button
            onClick={() => {
              setCosmosAddress(null);
              setEligibility(null);
              setAuthorization(null);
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
      {eligibility?.eligible && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 space-y-3">
          <h3 className="text-sm font-medium text-white mb-3">Your Allocation</h3>

          <div className="flex justify-between">
            <span className="text-sm text-white/50">Amount</span>
            <span className="text-sm text-white font-mono">
              {(Number(BigInt(eligibility.amount || "0") / BigInt(1e6))).toLocaleString()} NIL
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
            Connect MetaMask
          </button>
        )}

        {step === "authorize" && (
          <button
            onClick={handleAuthorize}
            disabled={!evmAddress || isClaimed || claimedStatusPending}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50"
          >
            {claimedStatusPending ? "Checking status..." : "Authorize with Keplr"}
          </button>
        )}

        {step === "claim" && (
          <button
            onClick={handleClaim}
            disabled={isClaimPending || isClaimed === true}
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
