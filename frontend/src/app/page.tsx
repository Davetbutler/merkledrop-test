"use client";

import { useState, useEffect } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { injected } from "wagmi/connectors";
import { ClaimForm } from "../components/ClaimForm";

export default function Home() {
  const { address, isConnected } = useAccount();
  const { connect } = useConnect();
  const { disconnect } = useDisconnect();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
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
          <h1 className="text-4xl font-light text-white mb-2">Nilchain Drop</h1>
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
          <h1 className="text-4xl font-light text-white mb-3">Nilchain Drop</h1>
          <p className="text-white/60">
            Claim your NIL tokens from the Cosmos migration
          </p>
        </div>

        <div className="mb-6">
          {isConnected ? (
            <div className="bg-indigo-950/60 border border-white/10 rounded-lg p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-2 h-2 rounded-full bg-emerald-400"></div>
                <span className="font-mono text-sm text-white/80">
                  {address?.slice(0, 6)}...{address?.slice(-4)}
                </span>
              </div>
              <button
                onClick={() => disconnect()}
                className="text-sm text-white/50 hover:text-white transition-colors"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              onClick={() => connect({ connector: injected() })}
              className="w-full px-4 py-3 bg-blue-600 text-white rounded-lg text-sm uppercase tracking-wider font-medium hover:bg-blue-500 transition-all"
            >
              Connect Wallet
            </button>
          )}
        </div>

        {isConnected && address && <ClaimForm key={address} />}
      </div>
    </main>
  );
}
