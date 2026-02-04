// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {NILToken} from "./NILToken.sol";

contract MerkleDrop is Ownable, Pausable {
    NILToken public immutable token;
    bytes32 public merkleRoot;
    mapping(uint256 => bool) public claimed;

    event Claimed(uint256 indexed index, address indexed destination, uint256 amount);
    event MerkleRootUpdated(bytes32 oldRoot, bytes32 newRoot);

    error AlreadyClaimed(uint256 index);
    error InvalidProof();
    error InvalidSignature();

    /// @notice Initializes the MerkleDrop contract
    /// @param _token Address of the NIL token contract that will be minted on claims
    /// @param _merkleRoot Root of the merkle tree containing all valid claims (index, pubkey, amount)
    constructor(address _token, bytes32 _merkleRoot) Ownable(msg.sender) {
        token = NILToken(_token);
        merkleRoot = _merkleRoot;
    }

    /// @notice Claims tokens by providing a merkle proof and signature
    /// @param index Unique identifier for this claim in the merkle tree
    /// @param pubkey Uncompressed secp256k1 public key (64 bytes) from the Cosmos wallet
    /// @param amount Number of tokens to mint (in smallest unit)
    /// @param proof Merkle proof demonstrating inclusion of (index, pubkey, amount) in the tree
    /// @param destination EVM address where minted tokens will be sent
    /// @param signature ECDSA signature (65 bytes: r, s, v) proving the pubkey owner authorized this destination
    function claim(
        uint256 index,
        bytes calldata pubkey,
        uint256 amount,
        bytes32[] calldata proof,
        address destination,
        bytes calldata signature
    ) external whenNotPaused {
        if (claimed[index]) revert AlreadyClaimed(index);

        _verifyProof(index, pubkey, amount, proof);
        _verifySignature(index, pubkey, amount, destination, signature);

        claimed[index] = true;

        token.mint(destination, amount);

        emit Claimed(index, destination, amount);
    }

    /// @dev Verifies the merkle proof for a claim
    /// @param index Claim index in the merkle tree
    /// @param pubkey Claimant's uncompressed secp256k1 public key
    /// @param amount Token amount for this claim
    /// @param proof Array of sibling hashes forming the merkle proof
    function _verifyProof(
        uint256 index,
        bytes calldata pubkey,
        uint256 amount,
        bytes32[] calldata proof
    ) internal view {
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(index, pubkey, amount))));
        if (!MerkleProof.verify(proof, merkleRoot, leaf)) {
            revert InvalidProof();
        }
    }

    /// @dev Verifies the signature authorizing the claim destination
    /// @param index Claim index (included in signed message to prevent replay)
    /// @param pubkey Claimant's public key - used to derive expected signer address
    /// @param amount Token amount (included in signed message)
    /// @param destination Target address for minted tokens (included in signed message)
    /// @param signature EIP-191 personal_sign signature over hash(chainId, contract, index, amount, destination)
    function _verifySignature(
        uint256 index,
        bytes calldata pubkey,
        uint256 amount,
        address destination,
        bytes calldata signature
    ) internal view {
        bytes32 messageHash = getMessageHash(index, amount, destination);
        bytes32 ethSignedHash = MessageHashUtils.toEthSignedMessageHash(messageHash);
        address signer = ECDSA.recover(ethSignedHash, signature);
        address expectedSigner = pubkeyToAddress(pubkey);
        if (signer != expectedSigner) revert InvalidSignature();
    }

    /// @notice Computes the message hash that must be signed to authorize a claim
    /// @dev The hash includes chainId and contract address to prevent cross-chain/cross-contract replay
    /// @param index Claim index
    /// @param amount Token amount
    /// @param destination Target address for the claim
    /// @return Hash to be signed (will be wrapped with EIP-191 prefix before signature verification)
    function getMessageHash(
        uint256 index,
        uint256 amount,
        address destination
    ) public view returns (bytes32) {
        return keccak256(abi.encode(
            block.chainid,
            address(this),
            index,
            amount,
            destination
        ));
    }

    /// @notice Derives an Ethereum address from an uncompressed secp256k1 public key
    /// @dev This mirrors how Ethereum addresses are derived: keccak256(pubkey)[12:32]
    /// @param pubkey 64-byte uncompressed public key (without 0x04 prefix)
    /// @return Ethereum address corresponding to this public key
    function pubkeyToAddress(bytes calldata pubkey) public pure returns (address) {
        require(pubkey.length == 64, "Invalid pubkey length");
        return address(uint160(uint256(keccak256(pubkey))));
    }

    /// @notice Updates the merkle root (admin only)
    /// @dev Use with caution - changing the root invalidates all existing proofs
    /// @param _merkleRoot New merkle root
    function setMerkleRoot(bytes32 _merkleRoot) external onlyOwner {
        bytes32 oldRoot = merkleRoot;
        merkleRoot = _merkleRoot;
        emit MerkleRootUpdated(oldRoot, _merkleRoot);
    }

    /// @notice Pauses all claims (admin only)
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resumes claims after pause (admin only)
    function unpause() external onlyOwner {
        _unpause();
    }
}
