import { createConfig, http } from "wagmi";
import { anvil, sepolia } from "wagmi/chains";
import { createModal, getDefaultConfig } from "@rabby-wallet/rabbykit";

export const config = createConfig(
  getDefaultConfig({
    appName: "Nilchain Drop",
    projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID || "",
    chains: [anvil, sepolia],
    transports: {
      [anvil.id]: http("http://127.0.0.1:8545"),
      [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || undefined),
    },
  })
);

export const rabbyKit = createModal({
  wagmi: config,
  showWalletConnect: !!process.env.NEXT_PUBLIC_WC_PROJECT_ID,
});
