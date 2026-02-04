import { http, createConfig, createStorage } from "wagmi";
import { anvil, sepolia } from "wagmi/chains";
import { injected } from "wagmi/connectors";

export const config = createConfig({
  chains: [anvil, sepolia],
  connectors: [
    injected({
      shimDisconnect: true,
    }),
  ],
  storage: createStorage({ storage: typeof window !== "undefined" ? window.localStorage : undefined }),
  syncConnectedChain: true,
  transports: {
    [anvil.id]: http(),
    [sepolia.id]: http(),
  },
});
