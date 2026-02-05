import { HDNodeWallet, sha256, ripemd160, getBytes } from "ethers";
import { bech32 } from "bech32";

// default anvil mnemonic
const MNEMONIC = "test test test test test test test test test test test junk";

// cosmos derivation path (coin type 118)
const COSMOS_PATH = "m/44'/118'/0'/0/0";

const wallet = HDNodeWallet.fromPhrase(MNEMONIC, undefined, COSMOS_PATH);

// get compressed public key
const compressedPubkey = wallet.publicKey; // already compressed in ethers v6

// derive cosmos address: ripemd160(sha256(compressed_pubkey))
const pubkeyBytes = getBytes(compressedPubkey);
const hash = getBytes(ripemd160(sha256(pubkeyBytes)));
const words = bech32.toWords(hash);
const nillionAddress = bech32.encode("nillion", words);

console.log("Anvil test mnemonic:", MNEMONIC);
console.log("Derivation path:", COSMOS_PATH);
console.log("Nillion address:", nillionAddress);
