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

function isValidEvmAddress(addr: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(addr);
}

export function decodeMultisigUrl(hash: string): MultisigUrlData | null {
  if (!hash.startsWith("#multisig=")) return null;
  try {
    const base64 = hash.slice("#multisig=".length);
    const json = atob(base64);
    const data = JSON.parse(json) as MultisigUrlData;

    if (!data.cosmosAddress) return null;
    if (typeof data.threshold !== "number" || data.threshold < 1) return null;
    if (typeof data.totalSigners !== "number" || data.totalSigners < data.threshold) return null;
    if (typeof data.index !== "number" || data.index < 0) return null;
    if (typeof data.amount !== "string" || !/^\d+$/.test(data.amount)) return null;
    if (!isValidEvmAddress(data.destination)) return null;
    if (!Array.isArray(data.proof) || !data.proof.every(p => typeof p === "string")) return null;
    if (!Array.isArray(data.pubkeys)) return null;
    if (!Array.isArray(data.signatures)) return null;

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
