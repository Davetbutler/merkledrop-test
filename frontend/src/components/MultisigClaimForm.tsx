"use client";

import { useState, useEffect, useCallback } from "react";
import { useSendTransaction, useWaitForTransactionReceipt, useReadContract, useChainId, useSwitchChain } from "wagmi";
import { Hex, toHex, encodeFunctionData } from "viem";
import { MERKLE_DROP_ABI } from "../config/contract";
import { connectKeplr, signWithKeplr, isKeplrInstalled, KeplrConnection } from "../lib/keplr";
import { deriveMultisigAddress, hexToBytes, bytesToHex, isValidCompressedPubkey, sortPubkeysByAddress } from "../lib/multisig";
import { MultisigUrlData, decodeMultisigUrl, buildMultisigShareUrl } from "../lib/multisig-url";

interface Deployment {
  token: string;
  merkleDrop: string;
  chainId: string;
}

interface ClaimProof {
  index: number;
  cosmosAddress: string;
  amount: string;
  proof: string[];
}

type MultisigStep =
  | "setup"
  | "check-eligibility"
  | "sign"
  | "share"
  | "submit"
  | "success"
  | "already-claimed";

const REVERT_REASONS: Record<string, string> = {
  InsufficientSignatures: "Not enough valid signatures to meet the threshold.",
  SignerIndicesNotSorted: "Signer indices must be in ascending order.",
  InvalidSignerIndex: "A signer index is out of bounds.",
  InvalidSignature: "Signature verification failed.",
  PubkeyAddressMismatch: "The derived multisig address does not match.",
  InvalidProof: "The merkle proof is invalid.",
  AlreadyClaimed: "This allocation has already been claimed.",
  InvalidPubkeyLength: "Invalid public key format.",
  InvalidSignatureLength: "Invalid signature format.",
  EnforcedPause: "The contract is currently paused.",
};

function parseRevertReason(errorMessage: string): string {
  for (const [reason, friendly] of Object.entries(REVERT_REASONS)) {
    if (errorMessage.includes(reason)) return friendly;
  }
  return errorMessage;
}

interface MultisigClaimFormProps {
  evmAddress?: string;
  evmConnected: boolean;
  onConnectEvm: () => void;
  onDisconnectEvm: () => void;
  initialUrlData: MultisigUrlData | null;
}

export function MultisigClaimForm({
  evmAddress,
  evmConnected,
  onConnectEvm,
  onDisconnectEvm,
  initialUrlData,
}: MultisigClaimFormProps) {
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();

  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [deploymentError, setDeploymentError] = useState("");
  const [keplrConnection, setKeplrConnection] = useState<KeplrConnection | null>(null);

  // setup form state
  const [multisigAddressInput, setMultisigAddressInput] = useState("");
  const [threshold, setThreshold] = useState(2);
  const [totalSigners, setTotalSigners] = useState(3);

  // derived/loaded state
  const [multisigAddress, setMultisigAddress] = useState("");
  const [destination, setDestination] = useState("");
  const [eligibility, setEligibility] = useState<ClaimProof | null>(null);

  // incremental pubkey + signature collection
  const [collectedPubkeys, setCollectedPubkeys] = useState<string[]>([]);
  const [signatures, setSignatures] = useState<{ pubkey: string; sig: string }[]>([]);

  // manual pubkey entry for missing members
  const [manualPubkeyInputs, setManualPubkeyInputs] = useState<string[]>([]);

  const [step, setStep] = useState<MultisigStep>("setup");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [isFromUrl, setIsFromUrl] = useState(false);

  const { sendTransaction, isPending: isClaimPending, isError, error: claimError, data: txHash, reset: resetTx } = useSendTransaction();

  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash: txHash });

  const { data: isClaimed, refetch: refetchClaimed } = useReadContract({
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
      .catch((e) => setDeploymentError(`Failed to load deployment: ${e.message}`));
  }, []);

  // load from URL data
  useEffect(() => {
    if (!initialUrlData) return;
    setMultisigAddress(initialUrlData.cosmosAddress);
    setMultisigAddressInput(initialUrlData.cosmosAddress);
    setThreshold(initialUrlData.threshold);
    setTotalSigners(initialUrlData.totalSigners);
    setDestination(initialUrlData.destination);
    setCollectedPubkeys(initialUrlData.pubkeys.map(p => p.startsWith("0x") ? p.slice(2) : p));
    setSignatures(initialUrlData.signatures);
    setEligibility({
      index: initialUrlData.index,
      cosmosAddress: initialUrlData.cosmosAddress,
      amount: initialUrlData.amount,
      proof: initialUrlData.proof,
    });
    setIsFromUrl(true);
    setStep("sign");
  }, [initialUrlData]);

  const expectedChainId = deployment ? parseInt(deployment.chainId) : undefined;
  const isWrongNetwork = evmConnected && expectedChainId !== undefined && chainId !== expectedChainId;

  const thresholdMet = signatures.length >= threshold;
  const allPubkeysCollected = collectedPubkeys.length >= totalSigners;
  const readyToSubmit = thresholdMet && allPubkeysCollected;

  const alreadySigned = (() => {
    if (!keplrConnection) return false;
    const connectedHex = bytesToHex(keplrConnection.pubkey).slice(2).toLowerCase();
    return signatures.some(s => {
      const spk = s.pubkey.startsWith("0x") ? s.pubkey.slice(2) : s.pubkey;
      return spk.toLowerCase() === connectedHex;
    });
  })();

  // track claim success — only when receipt confirms
  useEffect(() => {
    if (txHash && isConfirming) {
      setStatus("Transaction submitted, waiting for confirmation...");
    }
    if (isSuccess && txHash) {
      setStep("success");
      setStatus("Claim successful!");
      refetchClaimed();
    }
    if (isError && claimError?.message) {
      setError(parseRevertReason(claimError.message));
    }
  }, [isSuccess, isConfirming, isError, claimError, refetchClaimed, txHash]);

  // update step based on state
  useEffect(() => {
    if (step === "success" || step === "already-claimed") return;
    if (step === "setup" || step === "check-eligibility") return;

    if (isClaimed) {
      setStep("already-claimed");
    } else if (readyToSubmit) {
      setStep("submit");
    } else if (step !== "share") {
      setStep("sign");
    }
  }, [eligibility, isClaimed, readyToSubmit, step]);

  // auto-contribute pubkey when Keplr connects (for URL-loaded flows)
  useEffect(() => {
    if (!keplrConnection || !isFromUrl) return;
    const pubkeyHex = bytesToHex(keplrConnection.pubkey).slice(2);
    setCollectedPubkeys(prev => {
      if (prev.some(p => p.toLowerCase() === pubkeyHex.toLowerCase())) return prev;
      return [...prev, pubkeyHex];
    });
  }, [keplrConnection, isFromUrl]);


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

  const handleCheckEligibility = useCallback(async () => {
    setError("");
    setStatus("");

    const address = multisigAddressInput.trim();
    if (!address) {
      setError("Enter a multisig address.");
      return;
    }
    if (threshold < 1 || threshold > totalSigners) {
      setError(`Threshold must be between 1 and ${totalSigners}.`);
      return;
    }

    try {
      setStep("check-eligibility");
      const res = await fetch(`/api/merkle?address=${encodeURIComponent(address)}`);
      if (res.status === 404) {
        setError(`Address ${address} is not eligible for the airdrop.`);
        setStep("setup");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const proof = await res.json() as ClaimProof;
      setMultisigAddress(address);
      setEligibility(proof);
      setStep("sign");
    } catch (e) {
      if (!error) setError(`Failed to check eligibility: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStep("setup");
    }
  }, [multisigAddressInput, threshold, totalSigners, error]);

  const generateShareUrl = useCallback((
    sigs: { pubkey: string; sig: string }[],
    pubkeys: string[],
    dest: string,
  ) => {
    if (!deployment || !eligibility) return;

    const urlData: MultisigUrlData = {
      cosmosAddress: multisigAddress,
      threshold,
      totalSigners,
      destination: dest,
      index: eligibility.index,
      amount: eligibility.amount,
      proof: eligibility.proof,
      contractAddress: deployment.merkleDrop,
      chainId,
      pubkeys: pubkeys.map(p => p.startsWith("0x") ? p : `0x${p}`),
      signatures: sigs,
    };

    setShareUrl(buildMultisigShareUrl(urlData));
  }, [deployment, eligibility, multisigAddress, threshold, totalSigners, chainId]);

  const handleSign = useCallback(async () => {
    if (!keplrConnection || !deployment || !eligibility) return;
    if (!destination) {
      setError("EVM destination address is required.");
      return;
    }
    if (alreadySigned) {
      setError("You have already signed this claim.");
      return;
    }

    setError("");
    setStatus("Please sign with Keplr to authorize the claim...");

    try {
      const pubkeyHex = bytesToHex(keplrConnection.pubkey).slice(2);

      // add pubkey if not already collected
      let updatedPubkeys = collectedPubkeys;
      if (!collectedPubkeys.some(p => p.toLowerCase() === pubkeyHex.toLowerCase())) {
        updatedPubkeys = [...collectedPubkeys, pubkeyHex];
        setCollectedPubkeys(updatedPubkeys);
      }

      const message = `Claim NIL for ${multisigAddress} to ${destination.toLowerCase()} on ${deployment.merkleDrop.toLowerCase()} (chain ${chainId})`;
      const { signature } = await signWithKeplr(keplrConnection.address, message);
      const sigBytes = Uint8Array.from(atob(signature), c => c.charCodeAt(0));
      const sigHex = toHex(sigBytes) as string;

      const newSigs = [...signatures, { pubkey: pubkeyHex, sig: sigHex }];
      setSignatures(newSigs);

      generateShareUrl(newSigs, updatedPubkeys, destination);
      setStatus("");

      if (newSigs.length >= threshold && updatedPubkeys.length >= totalSigners) {
        setStep("submit");
      } else {
        setStep("share");
      }
    } catch (e) {
      setError(`Signing failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [keplrConnection, deployment, eligibility, destination, multisigAddress, chainId, alreadySigned, signatures, collectedPubkeys, threshold, totalSigners, generateShareUrl]);

  const handleAddManualPubkey = useCallback((pubkeyHex: string) => {
    const clean = pubkeyHex.startsWith("0x") ? pubkeyHex.slice(2) : pubkeyHex;
    if (!isValidCompressedPubkey(clean)) {
      setError("Invalid pubkey. Must be a 33-byte compressed secp256k1 key (66 hex chars starting with 02 or 03).");
      return;
    }
    if (collectedPubkeys.some(p => p.toLowerCase() === clean.toLowerCase())) {
      setError("This pubkey is already collected.");
      return;
    }
    setError("");
    const updatedPubkeys = [...collectedPubkeys, clean];
    setCollectedPubkeys(updatedPubkeys);
    generateShareUrl(signatures, updatedPubkeys, destination);
  }, [collectedPubkeys, signatures, destination, generateShareUrl]);

  const handleSubmit = useCallback(async () => {
    if (!deployment || !eligibility || !evmAddress) return;

    setError("");
    setStatus("Verifying multisig address derivation...");

    try {
      // sort pubkeys by cosmos address bytes (matches cosmos SDK CLI default)
      const pubkeyBytes = collectedPubkeys.map(p => hexToBytes(p));
      const sorted = sortPubkeysByAddress(pubkeyBytes);
      const sortedPubkeys = sorted.map(b => bytesToHex(b).slice(2));

      // verify derived address matches
      const derivedAddress = deriveMultisigAddress(sorted, threshold);
      if (derivedAddress !== multisigAddress) {
        setError(`Address mismatch: derived ${derivedAddress} but expected ${multisigAddress}. Check that all pubkeys are correct.`);
        setStatus("");
        return;
      }

      // compute signer indices from sorted pubkeys
      const sigEntries = signatures.map(s => {
        const spk = s.pubkey.startsWith("0x") ? s.pubkey.slice(2) : s.pubkey;
        const idx = sortedPubkeys.findIndex(p => p.toLowerCase() === spk.toLowerCase());
        return { ...s, signerIndex: idx };
      });

      const missingIdx = sigEntries.find(s => s.signerIndex === -1);
      if (missingIdx) {
        const pk = missingIdx.pubkey.slice(0, 16);
        setError(`Signer pubkey ${pk}... not found in collected pubkeys. Cannot compute signer index.`);
        setStatus("");
        return;
      }

      // sort by signer index (ascending) for the contract
      sigEntries.sort((a, b) => a.signerIndex - b.signerIndex);

      setStatus("Submitting claim transaction...");

      const data = encodeFunctionData({
        abi: MERKLE_DROP_ABI,
        functionName: "claimMultisig",
        args: [{
          index: BigInt(eligibility.index),
          amount: BigInt(eligibility.amount),
          proof: eligibility.proof as Hex[],
          destination: destination.toLowerCase() as Hex,
          compressedPubkeys: sortedPubkeys.map(p => (p.startsWith("0x") ? p : `0x${p}`) as Hex),
          threshold: BigInt(threshold),
          signatures: sigEntries.map(s => s.sig as Hex),
          signerIndices: sigEntries.map(s => BigInt(s.signerIndex)),
          cosmosAddress: multisigAddress,
        }],
      });
      sendTransaction({
        to: deployment.merkleDrop as Hex,
        data,
      });
    } catch (e) {
      setError(`Claim failed: ${e instanceof Error ? e.message : "Unknown error"}`);
      setStatus("");
    }
  }, [deployment, eligibility, evmAddress, collectedPubkeys, threshold, signatures, multisigAddress, destination, sendTransaction]);

  const handleCopyUrl = useCallback(() => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [shareUrl]);

  const missingPubkeys = totalSigners - collectedPubkeys.length;

  if (!deployment) {
    return (
      <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-6">
        {deploymentError ? (
          <p className="text-red-300">{deploymentError}</p>
        ) : (
          <p className="text-white/70">Loading...</p>
        )}
      </div>
    );
  }

  return (
    <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-6 space-y-6">
      {/* contract info */}
      <div className="border-b border-white/10 pb-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs uppercase tracking-wider text-white/50">Contract</span>
          <span className="text-xs uppercase tracking-wider text-white/50">Chain {chainId}</span>
        </div>
        <p className="font-mono text-sm text-white/80 break-all">{deployment.merkleDrop}</p>
      </div>

      {/* signature + pubkey progress */}
      {eligibility && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-sm">
            <span className="text-white/50">Signatures</span>
            <span className={thresholdMet ? "text-emerald-400" : "text-white"}>
              {signatures.length} of {threshold} collected
            </span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-white/50">Pubkeys</span>
            <span className={allPubkeysCollected ? "text-emerald-400" : "text-white"}>
              {collectedPubkeys.length} of {totalSigners} collected
            </span>
          </div>
        </div>
      )}

      {/* setup form */}
      {step === "setup" && (
        <div className="space-y-4">
          <div>
            <label className="text-sm text-white/70 block mb-2">Multisig Address</label>
            <input
              type="text"
              value={multisigAddressInput}
              onChange={(e) => setMultisigAddressInput(e.target.value)}
              placeholder="nillion1..."
              className="w-full bg-indigo-900/30 border border-white/10 rounded px-3 py-2 text-sm text-white font-mono placeholder:text-white/30"
            />
          </div>

          <div className="flex gap-4">
            <div className="flex-1">
              <label className="text-sm text-white/70 block mb-2">Threshold (M)</label>
              <input
                type="number"
                value={threshold}
                onChange={(e) => setThreshold(parseInt(e.target.value) || 1)}
                min={1}
                max={totalSigners}
                className="w-full bg-indigo-900/30 border border-white/10 rounded px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex-1">
              <label className="text-sm text-white/70 block mb-2">Total Signers (N)</label>
              <input
                type="number"
                value={totalSigners}
                onChange={(e) => setTotalSigners(parseInt(e.target.value) || 2)}
                min={2}
                className="w-full bg-indigo-900/30 border border-white/10 rounded px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <span className="text-sm text-white/50">{threshold} of {totalSigners} multisig</span>

          <button
            onClick={handleCheckEligibility}
            className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
          >
            Check Eligibility
          </button>
        </div>
      )}

      {/* address + eligibility info */}
      {multisigAddress && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 space-y-3">
          <div>
            <span className="text-sm text-white/50 block mb-1">Multisig Address</span>
            <p className="font-mono text-sm text-white/80 break-all">{multisigAddress}</p>
          </div>
          {eligibility && (
            <div className="flex justify-between pt-2 border-t border-white/10">
              <span className="text-sm text-white/50">Allocation</span>
              <span className="text-sm text-white font-mono">
                {(parseInt(eligibility.amount || "0") / 1e6).toLocaleString()} NIL
              </span>
            </div>
          )}
        </div>
      )}

      {/* keplr connection */}
      {step !== "setup" && keplrConnection && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4 flex items-center justify-between">
          <div>
            <span className="text-sm text-white/50 block mb-1">Keplr Account</span>
            <p className="font-mono text-sm text-white/80 break-all">{keplrConnection.address}</p>
            {alreadySigned ? (
              <span className="text-xs text-emerald-400 mt-1 block">Already signed</span>
            ) : (
              <span className="text-xs text-white/50 mt-1 block">Ready to sign</span>
            )}
          </div>
          <button
            onClick={() => setKeplrConnection(null)}
            className="text-sm text-white/50 hover:text-white transition-colors ml-4"
          >
            Disconnect
          </button>
        </div>
      )}

      {/* EVM destination (show for URL-loaded signers during sign, and always after sign) */}
      {destination && (step !== "sign" || isFromUrl) && (
        <div className="bg-indigo-900/30 border border-white/10 rounded p-4">
          <span className="text-sm text-white/50 block mb-1">EVM Destination</span>
          <p className="font-mono text-sm text-white/80 break-all">{destination}</p>
        </div>
      )}

      {/* network mismatch */}
      {isWrongNetwork && expectedChainId !== undefined && (
        <div className="bg-amber-500/20 border border-amber-500/30 rounded p-4 space-y-3">
          <p className="text-amber-300 text-sm">
            Wrong network. Please switch to chain {expectedChainId}.
          </p>
          <button
            onClick={() => switchChain({ chainId: expectedChainId })}
            className="w-full px-4 py-3 bg-amber-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-amber-500 transition-all"
          >
            Switch Network
          </button>
        </div>
      )}

      {/* signing step */}
      {step === "sign" && (
        <div className="space-y-3">
          {!keplrConnection ? (
            <button
              onClick={handleConnectKeplr}
              className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
            >
              Connect Keplr to Sign
            </button>
          ) : alreadySigned ? (
            <div className="text-center text-white/70 text-sm py-3">
              You have already signed. Share the URL with remaining signers.
            </div>
          ) : (
            <>
              {!isFromUrl && signatures.length === 0 && (
                <div className="space-y-2">
                  <label className="text-sm text-white/70 block">EVM Destination Address</label>
                  <input
                    type="text"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="0x..."
                    className="w-full bg-indigo-900/30 border border-white/10 rounded px-3 py-2 text-sm text-white font-mono placeholder:text-white/30"
                  />
                  <p className="text-xs text-white/40">
                    The EVM address where claimed tokens will be sent.
                  </p>
                </div>
              )}
              <button
                onClick={handleSign}
                disabled={isWrongNetwork || !destination}
                className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all disabled:opacity-50"
              >
                Sign with Keplr
              </button>
            </>
          )}
        </div>
      )}

      {/* share URL */}
      {(step === "share" || (shareUrl && step !== "success" && step !== "submit")) && (
        <div className="space-y-3">
          <p className="text-sm text-white/70">
            Share this URL with the next signer ({signatures.length} of {threshold} signatures collected):
          </p>
          <div className="bg-indigo-900/30 border border-white/10 rounded p-3">
            <p className="font-mono text-xs text-white/60 break-all line-clamp-3">{shareUrl}</p>
          </div>
          <button
            onClick={handleCopyUrl}
            className="w-full px-4 py-3 bg-indigo-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-indigo-500 transition-all"
          >
            {copied ? "Copied!" : "Copy URL"}
          </button>
        </div>
      )}

      {/* missing pubkeys (threshold met but not all pubkeys collected) */}
      {thresholdMet && !allPubkeysCollected && step !== "success" && step !== "already-claimed" && (
        <div className="space-y-3 bg-indigo-900/30 border border-white/10 rounded p-4">
          <p className="text-sm text-amber-300">
            {collectedPubkeys.length} of {totalSigners} pubkeys collected — need {missingPubkeys} more to submit.
          </p>
          <p className="text-xs text-white/50">
            Remaining members can open the share URL and connect Keplr to auto-contribute their pubkey, or you can paste them manually below.
          </p>
          {manualPubkeyInputs.map((pk, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="text"
                value={pk}
                onChange={(e) => setManualPubkeyInputs(prev => prev.map((p, j) => j === i ? e.target.value : p))}
                placeholder="Compressed pubkey (66 hex chars)"
                className="flex-1 bg-indigo-900/30 border border-white/10 rounded px-3 py-2 text-sm text-white font-mono placeholder:text-white/30"
              />
              <button
                onClick={() => {
                  handleAddManualPubkey(pk);
                  setManualPubkeyInputs(prev => prev.filter((_, j) => j !== i));
                }}
                disabled={!pk.trim()}
                className="text-xs text-blue-400 hover:text-blue-300 whitespace-nowrap disabled:opacity-50"
              >
                Add
              </button>
            </div>
          ))}
          <button
            onClick={() => setManualPubkeyInputs(prev => [...prev, ""])}
            className="text-xs text-blue-400 hover:text-blue-300"
          >
            + Paste a pubkey manually
          </button>
        </div>
      )}

      {/* submit claim */}
      {step === "submit" && (
        <div className="space-y-3">
          {!evmConnected ? (
            <button
              onClick={onConnectEvm}
              className="w-full px-4 py-3 bg-blue-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
            >
              Connect EVM Wallet to Submit
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={isClaimPending || isClaimed === true || isWrongNetwork}
              className="w-full px-4 py-3 bg-emerald-600 text-white rounded text-sm uppercase tracking-wider font-medium hover:bg-emerald-500 transition-all disabled:opacity-50"
            >
              {isClaimPending ? "Submitting..." : "Submit Multisig Claim"}
            </button>
          )}
        </div>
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

      {/* status */}
      {status && (
        <div className="bg-blue-500/20 border border-blue-500/30 rounded p-3 text-sm text-white/80">
          {status}
        </div>
      )}

      {/* error */}
      {error && (
        <div className="bg-red-500/20 border border-red-500/30 rounded p-3 text-sm text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}
