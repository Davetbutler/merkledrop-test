// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {NILToken} from "./NILToken.sol";

// TODO: before live deployment — contract currently calls token.mint(). if using existing ERC20
// at 0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47, switch to transfer-from-balance pattern.
contract MerkleDrop is Ownable, Pausable {
    NILToken public immutable token;
    bytes32 public merkleRoot;
    address public trustedSigner;
    mapping(uint256 => bool) public claimed;

    event Claimed(uint256 indexed index, address indexed destination, uint256 amount);
    event MerkleRootUpdated(bytes32 oldRoot, bytes32 newRoot);
    event TrustedSignerUpdated(address oldSigner, address newSigner);

    error AlreadyClaimed(uint256 index);
    error InvalidProof();
    error InvalidSignature();
    error DeadlineExpired();
    error ZeroAddress();

    /// @notice Initializes the MerkleDrop contract
    /// @param _token Address of the NIL token contract that will be minted on claims
    /// @param _merkleRoot Root of the merkle tree containing all valid claims (index, cosmosAddressHash, amount)
    /// @param _trustedSigner Address of the backend signer that authorizes claims
    // TODO: before live deployment — validate _token != address(0), validate _merkleRoot != bytes32(0)
    constructor(address _token, bytes32 _merkleRoot, address _trustedSigner) Ownable(msg.sender) {
        if (_trustedSigner == address(0)) revert ZeroAddress();
        token = NILToken(_token);
        merkleRoot = _merkleRoot;
        trustedSigner = _trustedSigner;
    }

    /// @notice Claims tokens by providing a merkle proof and backend authorization
    /// @param index Unique identifier for this claim in the merkle tree
    /// @param cosmosAddressHash keccak256 hash of the cosmos address string (e.g., "nillion1...")
    /// @param amount Number of tokens to mint (in smallest unit)
    /// @param proof Merkle proof demonstrating inclusion of (index, cosmosAddressHash, amount) in the tree
    /// @param destination EVM address where minted tokens will be sent
    /// @param backendSignature ECDSA signature from the trusted backend authorizing this claim
    /// @param deadline Timestamp after which the backend signature is no longer valid
    function claim(
        uint256 index,
        bytes32 cosmosAddressHash,
        uint256 amount,
        bytes32[] calldata proof,
        address destination,
        bytes calldata backendSignature,
        uint256 deadline
    ) external whenNotPaused {
        if (claimed[index]) revert AlreadyClaimed(index);
        if (block.timestamp > deadline) revert DeadlineExpired();

        _verifyProof(index, cosmosAddressHash, amount, proof);
        _verifyBackendSignature(index, cosmosAddressHash, amount, destination, deadline, backendSignature);

        claimed[index] = true;

        token.mint(destination, amount);

        emit Claimed(index, destination, amount);
    }

    /// @dev Verifies the merkle proof for a claim
    /// @param index Claim index in the merkle tree
    /// @param cosmosAddressHash keccak256 hash of the cosmos address string
    /// @param amount Token amount for this claim
    /// @param proof Array of sibling hashes forming the merkle proof
    function _verifyProof(
        uint256 index,
        bytes32 cosmosAddressHash,
        uint256 amount,
        bytes32[] calldata proof
    ) internal view {
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(index, cosmosAddressHash, amount))));
        if (!MerkleProof.verify(proof, merkleRoot, leaf)) {
            revert InvalidProof();
        }
    }

    /// @dev Verifies the backend signature authorizing the claim
    /// @param index Claim index (included in signed message to prevent replay)
    /// @param cosmosAddressHash keccak256 hash of the cosmos address
    /// @param amount Token amount (included in signed message)
    /// @param destination Target address for minted tokens (included in signed message)
    /// @param deadline Expiration timestamp for the signature
    /// @param backendSignature EIP-191 personal_sign signature from trusted backend
    function _verifyBackendSignature(
        uint256 index,
        bytes32 cosmosAddressHash,
        uint256 amount,
        address destination,
        uint256 deadline,
        bytes calldata backendSignature
    ) internal view {
        bytes32 messageHash = getAuthorizationHash(index, cosmosAddressHash, amount, destination, deadline);
        bytes32 ethSignedHash = MessageHashUtils.toEthSignedMessageHash(messageHash);
        address signer = ECDSA.recover(ethSignedHash, backendSignature);
        if (signer != trustedSigner) revert InvalidSignature();
    }

    /// @notice Computes the message hash that the backend must sign to authorize a claim
    /// @dev Includes chainId and contract address to prevent cross-chain/cross-contract replay
    /// @param index Claim index
    /// @param cosmosAddressHash keccak256 hash of the cosmos address
    /// @param amount Token amount
    /// @param destination Target address for the claim
    /// @param deadline Expiration timestamp for the authorization
    /// @return Hash to be signed by the backend (will be wrapped with EIP-191 prefix)
    function getAuthorizationHash(
        uint256 index,
        bytes32 cosmosAddressHash,
        uint256 amount,
        address destination,
        uint256 deadline
    ) public view returns (bytes32) {
        return keccak256(abi.encode(
            block.chainid,
            address(this),
            index,
            cosmosAddressHash,
            amount,
            destination,
            deadline
        ));
    }

    /// @notice Updates the merkle root (admin only)
    /// @dev Use with caution - changing the root invalidates all existing proofs
    /// @param _merkleRoot New merkle root
    // TODO: before live deployment — consider removing this function or adding a timelock.
    // changing root invalidates all proofs and interacts badly with claimed mapping
    // (old indices stay blocked).
    function setMerkleRoot(bytes32 _merkleRoot) external onlyOwner {
        bytes32 oldRoot = merkleRoot;
        merkleRoot = _merkleRoot;
        emit MerkleRootUpdated(oldRoot, _merkleRoot);
    }

    /// @notice Updates the trusted signer address (admin only)
    /// @param _trustedSigner New trusted signer address
    // TODO: before live deployment — consider removing or timelocking. use a multi-sig as owner.
    function setTrustedSigner(address _trustedSigner) external onlyOwner {
        if (_trustedSigner == address(0)) revert ZeroAddress();
        address oldSigner = trustedSigner;
        trustedSigner = _trustedSigner;
        emit TrustedSignerUpdated(oldSigner, _trustedSigner);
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
