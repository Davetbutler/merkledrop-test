export interface MultisigUrlData {
  // multisig params
  cosmosAddress: string;
  threshold: number;
  totalSigners: number;
  // claim params
  destination: string; // EVM address
  index: number;
  amount: string;
  proof: string[];
  // contract params
  contractAddress: string;
  chainId: number;
  // collected incrementally as signers participate
  pubkeys: string[]; // hex-encoded compressed pubkeys, grows as signers connect Keplr
  signatures: { pubkey: string; sig: string }[];
}

export function encodeMultisigUrl(data: MultisigUrlData): string {
  const json = JSON.stringify(data);
  const base64 = btoa(json);
  return `#multisig=${base64}`;
}

export function decodeMultisigUrl(hash: string): MultisigUrlData | null {
  if (!hash.startsWith("#multisig=")) return null;
  try {
    const base64 = hash.slice("#multisig=".length);
    const json = atob(base64);
    const data = JSON.parse(json) as MultisigUrlData;
    if (!data.cosmosAddress || !data.threshold) return null;
    return data;
  } catch {
    return null;
  }
}

export function buildMultisigShareUrl(data: MultisigUrlData): string {
  const base = typeof window !== "undefined"
    ? `${window.location.origin}${window.location.pathname}`
    : "";
  return `${base}${encodeMultisigUrl(data)}`;
}
