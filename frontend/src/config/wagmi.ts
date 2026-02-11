import { createConfig, http } from "wagmi";
import { anvil, mainnet, sepolia } from "wagmi/chains";
import { createModal, getDefaultConfig } from "@rabby-wallet/rabbykit";

const network = process.env.NEXT_PUBLIC_NETWORK;

const chainConfigs = {
  anvil: { chains: [anvil] as const, transports: { [anvil.id]: http("http://127.0.0.1:8545") } },
  sepolia: { chains: [sepolia] as const, transports: { [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || undefined) } },
  // mainnet-fork uses anvil --fork-url <rpc> --chain-id 31337
  "mainnet-fork": { chains: [anvil] as const, transports: { [anvil.id]: http("http://127.0.0.1:8545") } },
  mainnet: { chains: [mainnet] as const, transports: { [mainnet.id]: http(process.env.NEXT_PUBLIC_MAINNET_RPC_URL || undefined) } },
} as const;

const selected = network && network in chainConfigs
  ? chainConfigs[network as keyof typeof chainConfigs]
  : { chains: [anvil, sepolia] as const, transports: { [anvil.id]: http("http://127.0.0.1:8545"), [sepolia.id]: http(process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL || undefined) } };

export const config = createConfig(
  getDefaultConfig({
    appName: "Nilchain Drop",
    projectId: process.env.NEXT_PUBLIC_WC_PROJECT_ID || "",
    chains: selected.chains as any,
    transports: selected.transports as any,
  })
);

// lazy-init to avoid WalletConnect accessing localStorage during SSR
let _rabbyKit: ReturnType<typeof createModal> | null = null;
export function getRabbyKit() {
  if (!_rabbyKit && typeof window !== "undefined") {
    _rabbyKit = createModal({
      wagmi: config,
      showWalletConnect: !!process.env.NEXT_PUBLIC_WC_PROJECT_ID,
    });
  }
  return _rabbyKit!;
}
