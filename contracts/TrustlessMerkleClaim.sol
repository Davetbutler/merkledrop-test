// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {CosmosVerifier} from "./lib/CosmosVerifier.sol";

/// @title TrustlessMerkleClaim
/// @notice Trustless claiming contract that verifies Cosmos ADR-036 signatures on-chain
/// @dev Users prove Cosmos address ownership directly to the contract without backend
contract TrustlessMerkleClaim is Ownable, Pausable, ReentrancyGuard {
    using CosmosVerifier for bytes;
    using SafeERC20 for IERC20;

    IERC20 public immutable token;
    bytes32 public immutable merkleRoot;
    string public bech32Prefix;
    address public funder;
    mapping(uint256 => bool) public claimed;

    event Claimed(uint256 indexed index, address indexed destination, string cosmosAddress, uint256 amount);
    event Funded(address indexed funder, uint256 amount);
    event Recovered(address indexed token, address indexed to, uint256 amount);

    error AlreadyClaimed(uint256 index);
    error InvalidProof();
    error InvalidSignature();
    error PubkeyAddressMismatch();
    error InvalidPubkeyLength();
    error InvalidSignatureLength();
    error NotFunder();
    error ZeroAddress();
    error ZeroAmount();
    error ZeroMerkleRoot();
    error EmptyPrefix();
    error InsufficientSignatures();
    error InvalidSignerIndex();
    error SignerIndicesNotSorted();

    struct MultisigClaimParams {
        uint256 index;
        uint256 amount;
        bytes32[] proof;
        address destination;
        bytes[] compressedPubkeys;
        uint256 threshold;
        bytes[] signatures;
        uint256[] signerIndices;
        string cosmosAddress;
    }

    /// @param _token Address of the NIL token contract (must be pre-funded)
    /// @param _merkleRoot Root of the merkle tree containing all valid claims
    /// @param _bech32Prefix The bech32 prefix for cosmos addresses (e.g., "nillion")
    /// @param _funder Address authorized to call fund()
    constructor(
        address _token,
        bytes32 _merkleRoot,
        string memory _bech32Prefix,
        address _funder
    ) Ownable(msg.sender) {
        if (_token == address(0)) revert ZeroAddress();
        if (_merkleRoot == bytes32(0)) revert ZeroMerkleRoot();
        if (bytes(_bech32Prefix).length == 0) revert EmptyPrefix();
        if (_funder == address(0)) revert ZeroAddress();
        token = IERC20(_token);
        merkleRoot = _merkleRoot;
        bech32Prefix = _bech32Prefix;
        funder = _funder;
    }

    /// @notice Claims tokens by proving Cosmos address ownership with a signature
    /// @param index Unique identifier for this claim in the merkle tree
    /// @param amount Number of tokens to mint (in smallest unit)
    /// @param proof Merkle proof demonstrating inclusion in the tree
    /// @param destination EVM address where minted tokens will be sent
    /// @param compressedPubkey 33-byte compressed secp256k1 public key from Keplr
    /// @param signature 64-byte signature (r || s) from Keplr ADR-036 signing
    /// @param cosmosAddress The bech32 cosmos address string (e.g., "nillion1...")
    function claim(
        uint256 index,
        uint256 amount,
        bytes32[] calldata proof,
        address destination,
        bytes calldata compressedPubkey,
        bytes calldata signature,
        string calldata cosmosAddress
    ) external whenNotPaused nonReentrant {
        if (destination == address(0)) revert ZeroAddress();
        // Enforce reasonable bech32 address length (BIP-173 max is 90)
        if (bytes(cosmosAddress).length == 0 || bytes(cosmosAddress).length > 90) revert InvalidProof();
        if (claimed[index]) revert AlreadyClaimed(index);
        if (compressedPubkey.length != 33) revert InvalidPubkeyLength();
        if (signature.length != 64) revert InvalidSignatureLength();

        // step 1: derive cosmos address from pubkey and verify it matches claimed address
        _verifyPubkeyMatchesAddress(compressedPubkey, cosmosAddress);

        // step 2: verify merkle proof using keccak256(cosmosAddress)
        bytes32 cosmosAddressHash = keccak256(bytes(cosmosAddress));
        _verifyProof(index, cosmosAddressHash, amount, proof);

        // step 3: verify cosmos signature
        _verifyCosmosSignature(cosmosAddress, destination, compressedPubkey, signature);

        // step 4: mark claimed and transfer
        claimed[index] = true;
        token.safeTransfer(destination, amount);

        emit Claimed(index, destination, cosmosAddress, amount);
    }

    /// @notice Claims tokens for a Cosmos multisig account
    /// @param params MultisigClaimParams struct containing all claim parameters
    function claimMultisig(MultisigClaimParams calldata params) external whenNotPaused nonReentrant {
        if (params.destination == address(0)) revert ZeroAddress();
        if (bytes(params.cosmosAddress).length == 0 || bytes(params.cosmosAddress).length > 90) revert InvalidProof();
        if (claimed[params.index]) revert AlreadyClaimed(params.index);
        if (params.compressedPubkeys.length == 0) revert InvalidPubkeyLength();
        if (params.threshold == 0 || params.threshold > params.compressedPubkeys.length) revert InsufficientSignatures();
        if (params.signatures.length != params.signerIndices.length) revert InsufficientSignatures();
        if (params.signatures.length < params.threshold) revert InsufficientSignatures();

        // step 1: derive multisig address and verify it matches
        _verifyMultisigAddress(params.compressedPubkeys, params.threshold, params.cosmosAddress);

        // step 2: verify merkle proof
        bytes32 cosmosAddressHash = keccak256(bytes(params.cosmosAddress));
        _verifyProof(params.index, cosmosAddressHash, params.amount, params.proof);

        // step 3: verify threshold-many signatures from distinct signers
        _verifyMultisigSignatures(
            params.cosmosAddress,
            params.destination,
            params.compressedPubkeys,
            params.signatures,
            params.signerIndices
        );

        // step 4: mark claimed and transfer
        claimed[params.index] = true;
        token.safeTransfer(params.destination, params.amount);

        emit Claimed(params.index, params.destination, params.cosmosAddress, params.amount);
    }

    /// @dev Verifies the multisig pubkeys + threshold derive to the claimed cosmos address
    function _verifyMultisigAddress(
        bytes[] calldata compressedPubkeys,
        uint256 threshold,
        string calldata cosmosAddress
    ) internal view {
        bytes[] memory pubkeysMemory = new bytes[](compressedPubkeys.length);
        for (uint256 i = 0; i < compressedPubkeys.length; i++) {
            pubkeysMemory[i] = compressedPubkeys[i];
        }

        bytes20 derivedAddrBytes = CosmosVerifier.deriveMultisigAddressBytes(pubkeysMemory, threshold);
        string memory derivedAddress = CosmosVerifier.toBech32(bech32Prefix, derivedAddrBytes);

        if (keccak256(bytes(_toLowerCase(derivedAddress))) != keccak256(bytes(_toLowerCase(cosmosAddress)))) {
            revert PubkeyAddressMismatch();
        }
    }

    /// @dev Verifies threshold-many signatures from distinct signers against the claim message
    function _verifyMultisigSignatures(
        string calldata cosmosAddress,
        address destination,
        bytes[] calldata compressedPubkeys,
        bytes[] calldata signatures,
        uint256[] calldata signerIndices
    ) internal view {
        string memory message = _buildClaimMessage(cosmosAddress, destination);

        uint256 prevIndex;
        for (uint256 i = 0; i < signatures.length; i++) {
            uint256 signerIdx = signerIndices[i];

            if (signerIdx >= compressedPubkeys.length) revert InvalidSignerIndex();

            // strictly ascending order prevents duplicate signers.
            // first iteration (i == 0) is unconditionally accepted.
            if (i > 0 && signerIdx <= prevIndex) revert SignerIndicesNotSorted();
            prevIndex = signerIdx;

            if (signatures[i].length != 64) revert InvalidSignatureLength();

            // derive each signer's individual cosmos address for the ADR-036 envelope
            bytes20 signerAddr = CosmosVerifier.deriveCosmosAddressBytes(compressedPubkeys[signerIdx]);
            string memory signerBech32 = CosmosVerifier.toBech32(bech32Prefix, signerAddr);
            bytes32 messageHash = CosmosVerifier.buildAdr036MessageHash(signerBech32, message);

            (uint256 pubkeyX, uint256 pubkeyY) = CosmosVerifier.decompressPubkey(compressedPubkeys[signerIdx]);
            if (!CosmosVerifier.verifySignature(messageHash, signatures[i], pubkeyX, pubkeyY)) {
                revert InvalidSignature();
            }
        }
    }

    /// @dev Verifies the compressed pubkey derives to the claimed cosmos address
    function _verifyPubkeyMatchesAddress(
        bytes calldata compressedPubkey,
        string calldata cosmosAddress
    ) internal view {
        // derive address bytes from pubkey
        bytes20 derivedAddrBytes = CosmosVerifier.deriveCosmosAddressBytes(compressedPubkey);

        // convert to bech32 string
        string memory derivedAddress = CosmosVerifier.toBech32(bech32Prefix, derivedAddrBytes);

        // compare (case-insensitive comparison of the addresses)
        if (keccak256(bytes(_toLowerCase(derivedAddress))) != keccak256(bytes(_toLowerCase(cosmosAddress)))) {
            revert PubkeyAddressMismatch();
        }
    }

    /// @dev Verifies the merkle proof for a claim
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

    /// @dev Verifies the Cosmos ADR-036 signature
    function _verifyCosmosSignature(
        string calldata cosmosAddress,
        address destination,
        bytes calldata compressedPubkey,
        bytes calldata signature
    ) internal view {
        // build the message that was signed
        string memory message = _buildClaimMessage(cosmosAddress, destination);

        // build ADR-036 message hash
        bytes32 messageHash = CosmosVerifier.buildAdr036MessageHash(cosmosAddress, message);

        // decompress pubkey
        (uint256 pubkeyX, uint256 pubkeyY) = CosmosVerifier.decompressPubkey(compressedPubkey);

        // verify signature
        if (!CosmosVerifier.verifySignature(messageHash, signature, pubkeyX, pubkeyY)) {
            revert InvalidSignature();
        }
    }

    /// @dev Builds the claim message that must be signed
    /// @param cosmosAddress The cosmos address claiming
    /// @param destination The EVM destination address
    function _buildClaimMessage(
        string calldata cosmosAddress,
        address destination
    ) internal view returns (string memory) {
        return string(abi.encodePacked(
            "Claim NIL for ",
            cosmosAddress,
            " to ",
            _addressToString(destination),
            " on ",
            _addressToString(address(this)),
            " (chain ",
            _uint256ToString(block.chainid),
            ")"
        ));
    }

    /// @dev Converts address to lowercase hex string
    function _addressToString(address addr) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory data = abi.encodePacked(addr);
        bytes memory str = new bytes(42);
        str[0] = "0";
        str[1] = "x";
        for (uint256 i = 0; i < 20; i++) {
            str[2 + i * 2] = alphabet[uint8(data[i] >> 4)];
            str[3 + i * 2] = alphabet[uint8(data[i] & 0x0f)];
        }
        return string(str);
    }

    /// @dev Converts string to lowercase
    function _toLowerCase(string memory str) internal pure returns (string memory) {
        bytes memory bStr = bytes(str);
        for (uint256 i = 0; i < bStr.length; i++) {
            if (bStr[i] >= 0x41 && bStr[i] <= 0x5A) {
                bStr[i] = bytes1(uint8(bStr[i]) + 32);
            }
        }
        return string(bStr);
    }

    /// @dev Converts uint256 to decimal string
    function _uint256ToString(uint256 value) internal pure returns (string memory) {
        if (value == 0) return "0";
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits--;
            buffer[digits] = bytes1(uint8(48 + (value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

    /// @notice Funds the contract with tokens for claims (requires prior ERC20 approval)
    /// @param amount Number of tokens to transfer into the contract
    function fund(uint256 amount) external whenNotPaused {
        if (amount == 0) revert ZeroAmount();
        if (msg.sender != funder) revert NotFunder();
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Funded(msg.sender, amount);
    }

    modifier onlyOwnerOrFunder() {
        if (msg.sender != owner() && msg.sender != funder) revert NotFunder();
        _;
    }

    /// @notice Pauses all claims (owner or funder)
    function pause() external onlyOwnerOrFunder {
        _pause();
    }

    /// @notice Resumes claims after pause (owner or funder)
    function unpause() external onlyOwnerOrFunder {
        _unpause();
    }

    /// @notice Recover ERC20 tokens mistakenly sent to this contract (owner or funder)
    /// @dev For recovering non-NIL tokens. To recover remaining NIL intended for claims, use recoverUnclaimedTokens.
    function recoverERC20(address erc20, address to, uint256 amount) external onlyOwnerOrFunder {
        require(erc20 != address(token), "use recoverUnclaimedTokens");
        require(to != address(0), "to=0");
        IERC20(erc20).safeTransfer(to, amount);
        emit Recovered(erc20, to, amount);
    }

    /// @notice Recover remaining unclaimed NIL when distribution is paused
    /// @dev Only callable by the funder. Requires the contract to be paused.
    function recoverUnclaimedTokens(address to, uint256 amount) external whenPaused {
        if (msg.sender != funder) revert NotFunder();
        require(to != address(0), "to=0");
        token.safeTransfer(to, amount);
        emit Recovered(address(token), to, amount);
    }
}
