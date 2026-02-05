import { Secp256k1, Secp256k1Signature, sha256 } from "@cosmjs/crypto";
import { fromBase64, fromBech32, toBech32 } from "@cosmjs/encoding";
import { serializeSignDoc, StdSignDoc } from "@cosmjs/amino";
import { ripemd160 } from "@cosmjs/crypto";

const BECH32_PREFIX = "nillion";

// derives bech32 address from compressed secp256k1 pubkey
export function pubkeyToCosmosAddress(pubkey: Uint8Array): string {
  const hash = ripemd160(sha256(pubkey));
  return toBech32(BECH32_PREFIX, hash);
}

// verifies an ADR-036 signature and returns the signer's cosmos address
export async function verifyAdr036Signature(
  cosmosAddress: string,
  message: string,
  signature: string,
  pubkeyBase64: string
): Promise<boolean> {
  try {
    const pubkey = fromBase64(pubkeyBase64);

    // verify pubkey derives to claimed address
    const derivedAddress = pubkeyToCosmosAddress(pubkey);
    if (derivedAddress.toLowerCase() !== cosmosAddress.toLowerCase()) {
      console.error("Pubkey does not derive to claimed cosmos address");
      return false;
    }

    // construct the ADR-036 sign doc
    const signDoc = makeAdr036SignDoc(cosmosAddress, message);
    const signBytes = serializeSignDoc(signDoc);
    const messageHash = sha256(signBytes);

    // verify signature
    const sig = Secp256k1Signature.fromFixedLength(fromBase64(signature));
    const valid = await Secp256k1.verifySignature(sig, messageHash, pubkey);

    return valid;
  } catch (error) {
    console.error("Signature verification error:", error);
    return false;
  }
}

// creates ADR-036 compliant sign doc for arbitrary message signing
function makeAdr036SignDoc(signer: string, data: string): StdSignDoc {
  return {
    chain_id: "",
    account_number: "0",
    sequence: "0",
    fee: {
      gas: "0",
      amount: [],
    },
    msgs: [
      {
        type: "sign/MsgSignData",
        value: {
          signer: signer,
          data: Buffer.from(data, "utf-8").toString("base64"),
        },
      },
    ],
    memo: "",
  };
}

// validates cosmos address format
export function isValidCosmosAddress(address: string): boolean {
  try {
    const { prefix, data } = fromBech32(address);
    return prefix === BECH32_PREFIX && data.length === 20;
  } catch {
    return false;
  }
}
