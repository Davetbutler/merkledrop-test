"use client";

import { useState, useEffect } from "react";
import { useAccount, useDisconnect } from "wagmi";
import { getRabbyKit } from "../config/wagmi";
import { ClaimForm } from "../components/ClaimForm";
import { MultisigClaimForm } from "../components/MultisigClaimForm";
import { decodeMultisigUrl } from "../lib/multisig-url";
import type { MultisigUrlData } from "../lib/multisig-url";

type ClaimMode = "single" | "multisig";

export default function Home() {
  const { address, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<ClaimMode>("single");
  const [multisigUrlData, setMultisigUrlData] = useState<MultisigUrlData | null>(null);

  useEffect(() => {
    setMounted(true);
    // check for multisig URL data on load
    if (typeof window !== "undefined" && window.location.hash) {
      const data = decodeMultisigUrl(window.location.hash);
      if (data) {
        setMultisigUrlData(data);
        setMode("multisig");
      }
    }
  }, []);

  if (!mounted) {
    return (
      <main className="min-h-screen p-8 flex flex-col items-center justify-center">
        <div className="max-w-xl w-full text-center">
          <img
            src="/brand/logos/nillion-mark.svg"
            alt="Nillion"
            className="w-16 h-16 mx-auto mb-6"
          />
          <h1 className="text-4xl font-light text-white mb-2">Claim NIL</h1>
          <p className="text-white/60">Loading...</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen p-8 flex flex-col items-center">
      <div className="w-full max-w-xl pt-16">
        <div className="text-center mb-10">
          <img
            src="/brand/logos/nillion-mark.svg"
            alt="Nillion"
            className="w-16 h-16 mx-auto mb-6"
          />
          <h1 className="text-4xl font-light text-white mb-3">Claim NIL</h1>
          <p className="text-white/60">Claim your NIL tokens from the Cosmos migration</p>
        </div>

        {/* mode toggle */}
        <div className="flex mb-6 bg-indigo-950/60 border border-white/10 rounded-lg p-1">
          <button
            onClick={() => setMode("single")}
            className={`flex-1 py-2 text-sm rounded transition-all ${
              mode === "single"
                ? "bg-blue-600 text-white"
                : "text-white/50 hover:text-white/70"
            }`}
          >
            Single Key
          </button>
          <button
            onClick={() => setMode("multisig")}
            className={`flex-1 py-2 text-sm rounded transition-all ${
              mode === "multisig"
                ? "bg-blue-600 text-white"
                : "text-white/50 hover:text-white/70"
            }`}
          >
            Multisig
          </button>
        </div>

        {mode === "single" ? (
          <ClaimForm
            evmAddress={address}
            evmConnected={isConnected}
            onConnectEvm={() => getRabbyKit().open()}
            onDisconnectEvm={() => disconnect()}
          />
        ) : (
          <MultisigClaimForm
            evmAddress={address}
            evmConnected={isConnected}
            onConnectEvm={() => getRabbyKit().open()}
            onDisconnectEvm={() => disconnect()}
            initialUrlData={multisigUrlData}
          />
        )}
      </div>
    </main>
  );
}
