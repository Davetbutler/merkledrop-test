// ABI for TrustlessMerkleClaim contract
export const MERKLE_DROP_ABI = [
  {
    inputs: [
      { name: "index", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "proof", type: "bytes32[]" },
      { name: "destination", type: "address" },
      { name: "compressedPubkey", type: "bytes" },
      { name: "signature", type: "bytes" },
      { name: "cosmosAddress", type: "string" },
    ],
    name: "claim",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "index", type: "uint256" },
          { name: "amount", type: "uint256" },
          { name: "proof", type: "bytes32[]" },
          { name: "destination", type: "address" },
          { name: "compressedPubkeys", type: "bytes[]" },
          { name: "threshold", type: "uint256" },
          { name: "signatures", type: "bytes[]" },
          { name: "signerIndices", type: "uint256[]" },
          { name: "cosmosAddress", type: "string" },
        ],
      },
    ],
    name: "claimMultisig",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ name: "", type: "uint256" }],
    name: "claimed",
    outputs: [{ name: "", type: "bool" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "merkleRoot",
    outputs: [{ name: "", type: "bytes32" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [],
    name: "bech32Prefix",
    outputs: [{ name: "", type: "string" }],
    stateMutability: "view",
    type: "function",
  },
] as const;
