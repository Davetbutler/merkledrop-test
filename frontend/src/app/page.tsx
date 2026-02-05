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

        <ClaimForm
          evmAddress={address}
          evmConnected={isConnected}
          onConnectEvm={() => connect({ connector: injected() })}
          onDisconnectEvm={() => disconnect()}
        />
      </div>
    </main>
  );
}
