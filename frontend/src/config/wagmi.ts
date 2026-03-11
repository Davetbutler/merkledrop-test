import { createConfig, http } from "wagmi";
import { anvil, mainnet, sepolia } from "wagmi/chains";
import { createModal, getDefaultConfig } from "@rabby-wallet/rabbykit";

const network = process.env.NEXT_PUBLIC_NETWORK;

const chainConfigs = {
  // dev uses anvil --fork-url <rpc> --chain-id 31337
  "dev": { chains: [anvil] as const, transports: { [anvil.id]: http("http://127.0.0.1:8545") } },
  mainnet: { chains: [mainnet] as const, transports: { [mainnet.id]: http(process.env.NEXT_PUBLIC_MAINNET_RPC_URL || undefined) } },
  sepolia: { chains: [sepolia] as const, transports: { [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || undefined, { retryCount: 0 }) } },
} as const;

const selected =
  network && network in chainConfigs
    ? chainConfigs[network as keyof typeof chainConfigs]
    : chainConfigs["dev"];

// Lazily create wagmi config on the client to avoid WalletConnect
// touching localStorage during SSR in Next.js dev/standalone.
let _wagmiConfig: ReturnType<typeof createConfig> | null = null;
export function getWagmiConfig() {
  if (!_wagmiConfig && typeof window !== "undefined") {
    const { connectors } = getDefaultConfig({
      appName: "Claim NIL",
      projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID || "",
      chains: selected.chains as any,
      transports: selected.transports as any,
    });
    _wagmiConfig = createConfig({
      chains: selected.chains as any,
      transports: selected.transports as any,
      connectors,
      pollingInterval: 60_000,
    });
  }
  return _wagmiConfig!;
}

// lazy-init to avoid WalletConnect accessing localStorage during SSR
let _rabbyKit: ReturnType<typeof createModal> | null = null;
export function getRabbyKit() {
  if (!_rabbyKit && typeof window !== "undefined") {
    _rabbyKit = createModal({
      // Ensure wagmi config is created on client before using the modal
      wagmi: getWagmiConfig(),
      showWalletConnect: !!process.env.NEXT_PUBLIC_WC_PROJECT_ID,
    });
  }
  return _rabbyKit!;
}
