import { toBase64 } from "@cosmjs/encoding";

declare global {
  interface Window {
    keplr?: Keplr;
  }
}

interface Keplr {
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<Key>;
  signArbitrary(
    chainId: string,
    signer: string,
    data: string
  ): Promise<AminoSignResponse>;
  experimentalSuggestChain(chainInfo: ChainInfo): Promise<void>;
}

interface Key {
  name: string;
  algo: string;
  pubKey: Uint8Array;
  address: Uint8Array;
  bech32Address: string;
}

interface AminoSignResponse {
  pub_key: {
    type: string;
    value: string;
  };
  signature: string;
}

interface ChainInfo {
  chainId: string;
  chainName: string;
  rpc: string;
  rest: string;
  bip44: { coinType: number };
  bech32Config: {
    bech32PrefixAccAddr: string;
    bech32PrefixAccPub: string;
    bech32PrefixValAddr: string;
    bech32PrefixValPub: string;
    bech32PrefixConsAddr: string;
    bech32PrefixConsPub: string;
  };
  currencies: Array<{
    coinDenom: string;
    coinMinimalDenom: string;
    coinDecimals: number;
  }>;
  feeCurrencies: Array<{
    coinDenom: string;
    coinMinimalDenom: string;
    coinDecimals: number;
  }>;
  stakeCurrency: {
    coinDenom: string;
    coinMinimalDenom: string;
    coinDecimals: number;
  };
}

// Always use mainnet defaults for Keplr-related configuration, even in dev.
// These mirror the prepare pipeline defaults (Polkachu).
const MAINNET_DEFAULTS = {
  CHAIN_NAME: "Nillion",
  RPC: "https://nillion-rpc.polkachu.com",
  REST: "https://nillion-api.polkachu.com",
};

// Default to mainnet chain id; can be overridden via env.
const NILLION_CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID || "nillion-1";
const NILLION_CHAIN_NAME = process.env.NEXT_PUBLIC_CHAIN_NAME || MAINNET_DEFAULTS.CHAIN_NAME;
const NILLION_RPC = process.env.NEXT_PUBLIC_COSMOS_RPC || MAINNET_DEFAULTS.RPC;
const NILLION_REST = process.env.NEXT_PUBLIC_COSMOS_REST || MAINNET_DEFAULTS.REST;

const NILLION_CHAIN_INFO: ChainInfo = {
  chainId: NILLION_CHAIN_ID,
  chainName: NILLION_CHAIN_NAME,
  rpc: NILLION_RPC,
  rest: NILLION_REST,
  bip44: { coinType: 118 },
  bech32Config: {
    bech32PrefixAccAddr: "nillion",
    bech32PrefixAccPub: "nillionpub",
    bech32PrefixValAddr: "nillionvaloper",
    bech32PrefixValPub: "nillionvaloperpub",
    bech32PrefixConsAddr: "nillionvalcons",
    bech32PrefixConsPub: "nillionvalconspub",
  },
  currencies: [
    { coinDenom: "NIL", coinMinimalDenom: "unil", coinDecimals: 6 },
  ],
  feeCurrencies: [
    { coinDenom: "NIL", coinMinimalDenom: "unil", coinDecimals: 6 },
  ],
  stakeCurrency: { coinDenom: "NIL", coinMinimalDenom: "unil", coinDecimals: 6 },
};

export interface KeplrConnection {
  address: string;
  pubkey: Uint8Array;
}

export async function connectKeplr(): Promise<KeplrConnection> {
  if (!window.keplr) {
    throw new Error("Keplr wallet not found. Please install Keplr extension.");
  }

  if (!NILLION_CHAIN_ID || !NILLION_RPC || !NILLION_REST) {
    throw new Error(
      "Missing Cosmos chain configuration. Set NEXT_PUBLIC_CHAIN_ID, NEXT_PUBLIC_COSMOS_RPC, and NEXT_PUBLIC_COSMOS_REST.",
    );
  }

  try {
    await window.keplr.experimentalSuggestChain(NILLION_CHAIN_INFO);
  } catch {
    console.log("Chain suggestion failed, trying to enable anyway");
  }

  await window.keplr.enable(NILLION_CHAIN_ID);
  const key = await window.keplr.getKey(NILLION_CHAIN_ID);
  return {
    address: key.bech32Address,
    pubkey: key.pubKey,
  };
}

export async function signWithKeplr(
  cosmosAddress: string,
  message: string
): Promise<{ signature: string; pubkey: string }> {
  if (!window.keplr) {
    throw new Error("Keplr wallet not found");
  }

  const response = await window.keplr.signArbitrary(
    NILLION_CHAIN_ID,
    cosmosAddress,
    message
  );

  return {
    signature: response.signature,
    pubkey: response.pub_key.value,
  };
}

export function isKeplrInstalled(): boolean {
  return typeof window !== "undefined" && !!window.keplr;
}
