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

const NILLION_CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID || "nillion-chain-testnet-1";

const NILLION_CHAIN_INFO: ChainInfo = {
  chainId: NILLION_CHAIN_ID,
  chainName: "Nillion Testnet",
  rpc: "https://testnet-nillion-rpc.lavenderfive.com",
  rest: "https://testnet-nillion-api.lavenderfive.com",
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
