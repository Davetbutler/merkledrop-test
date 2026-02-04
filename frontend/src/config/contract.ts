export const MERKLE_DROP_ABI = [
  {
    inputs: [
      { name: "index", type: "uint256" },
      { name: "pubkey", type: "bytes" },
      { name: "amount", type: "uint256" },
      { name: "proof", type: "bytes32[]" },
      { name: "destination", type: "address" },
      { name: "signature", type: "bytes" },
    ],
    name: "claim",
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
    inputs: [
      { name: "index", type: "uint256" },
      { name: "amount", type: "uint256" },
      { name: "destination", type: "address" },
    ],
    name: "getMessageHash",
    outputs: [{ name: "", type: "bytes32" }],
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
] as const;
