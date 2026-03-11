// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CosmosVerifier} from "../lib/CosmosVerifier.sol";

/// @notice Thin wrapper exposing CosmosVerifier internal functions for unit testing
contract CosmosVerifierHarness {
    function decompressPubkey(bytes memory compressed) external view returns (uint256 x, uint256 y) {
        return CosmosVerifier.decompressPubkey(compressed);
    }

    function deriveCosmosAddressBytes(bytes memory compressedPubkey) external view returns (bytes20) {
        return CosmosVerifier.deriveCosmosAddressBytes(compressedPubkey);
    }

    function toBech32(string memory prefix, bytes20 addr) external pure returns (string memory) {
        return CosmosVerifier.toBech32(prefix, addr);
    }

    function buildAdr036MessageHash(
        string memory signer,
        string memory message
    ) external view returns (bytes32) {
        return CosmosVerifier.buildAdr036MessageHash(signer, message);
    }

    function verifySignature(
        bytes32 messageHash,
        bytes memory signature,
        uint256 pubkeyX,
        uint256 pubkeyY
    ) external pure returns (bool) {
        return CosmosVerifier.verifySignature(messageHash, signature, pubkeyX, pubkeyY);
    }

    function deriveMultisigAddressBytes(
        bytes[] memory compressedPubkeys,
        uint256 threshold
    ) external view returns (bytes20) {
        return CosmosVerifier.deriveMultisigAddressBytes(compressedPubkeys, threshold);
    }
}
