// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";

/// @title CosmosVerifier
/// @notice Library for verifying Cosmos ADR-036 signatures on EVM
library CosmosVerifier {
    // secp256k1 curve parameters
    uint256 private constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F;
    uint256 private constant A = 0;
    uint256 private constant B = 7;

    // precompile addresses
    address private constant SHA256_PRECOMPILE = address(0x02);
    address private constant RIPEMD160_PRECOMPILE = address(0x03);
    address private constant MODEXP_PRECOMPILE = address(0x05);

    error InvalidPubkeyLength();
    error InvalidPubkeyPrefix();
    error PubkeyNotOnCurve();
    error ModExpFailed();
    error Sha256Failed();
    error Ripemd160Failed();

    /// @notice Derives the 20-byte Cosmos address from a compressed secp256k1 pubkey
    /// @param compressedPubkey 33-byte compressed public key
    /// @return 20-byte address (without bech32 encoding)
    function deriveCosmosAddressBytes(bytes memory compressedPubkey) internal view returns (bytes20) {
        if (compressedPubkey.length != 33) revert InvalidPubkeyLength();

        // sha256 of the compressed pubkey
        bytes32 sha256Hash = _sha256(compressedPubkey);

        // ripemd160 of the sha256 hash
        bytes20 ripemdHash = _ripemd160(abi.encodePacked(sha256Hash));

        return ripemdHash;
    }

    /// @notice Builds the ADR-036 sign doc hash for signature verification
    /// @param signer The bech32 cosmos address string (e.g., "nillion1...")
    /// @param message The message that was signed
    /// @return The sha256 hash of the sign doc bytes
    function buildAdr036MessageHash(
        string memory signer,
        string memory message
    ) internal view returns (bytes32) {
        // encode message data as base64
        string memory dataBase64 = Base64.encode(bytes(message));

        // build the ADR-036 sign doc JSON
        // format: {"account_number":"0","chain_id":"","fee":{"amount":[],"gas":"0"},"memo":"","msgs":[{"type":"sign/MsgSignData","value":{"data":"<base64>","signer":"<address>"}}],"sequence":"0"}
        string memory signDoc = string(
            abi.encodePacked(
                '{"account_number":"0","chain_id":"","fee":{"amount":[],"gas":"0"},"memo":"","msgs":[{"type":"sign/MsgSignData","value":{"data":"',
                dataBase64,
                '","signer":"',
                signer,
                '"}}],"sequence":"0"}'
            )
        );

        // sha256 of the sign doc
        return _sha256(bytes(signDoc));
    }

    /// @notice Decompresses a 33-byte compressed secp256k1 public key to 64-byte uncompressed (x, y)
    /// @param compressed 33-byte compressed public key (02/03 prefix + 32-byte x)
    /// @return x The x coordinate
    /// @return y The y coordinate
    function decompressPubkey(bytes memory compressed) internal view returns (uint256 x, uint256 y) {
        if (compressed.length != 33) revert InvalidPubkeyLength();

        uint8 prefix = uint8(compressed[0]);
        if (prefix != 0x02 && prefix != 0x03) revert InvalidPubkeyPrefix();

        // extract x coordinate
        bytes32 xBytes;
        assembly {
            xBytes := mload(add(compressed, 33))
        }
        x = uint256(xBytes);

        // compute y^2 = x^3 + 7 (mod p)
        uint256 x3 = _modExp(x, 3, P);
        uint256 y2 = addmod(x3, B, P);

        // compute y = sqrt(y2) using modular exponentiation
        // for secp256k1: sqrt(a) = a^((p+1)/4) mod p
        uint256 exp = (P + 1) / 4;
        y = _modExp(y2, exp, P);

        // verify the point is on the curve
        if (mulmod(y, y, P) != y2) revert PubkeyNotOnCurve();

        // choose correct y based on parity (prefix 02 = even, 03 = odd)
        bool yIsOdd = (y & 1) == 1;
        bool wantOdd = (prefix == 0x03);

        if (yIsOdd != wantOdd) {
            y = P - y;
        }
    }

    /// @notice Verifies a secp256k1 signature using ecrecover
    /// @param messageHash The sha256 hash of the message (NOT eth-prefixed)
    /// @param signature 64-byte signature (r || s)
    /// @param pubkeyX X coordinate of the public key
    /// @param pubkeyY Y coordinate of the public key
    /// @return True if the signature is valid
    function verifySignature(
        bytes32 messageHash,
        bytes memory signature,
        uint256 pubkeyX,
        uint256 pubkeyY
    ) internal pure returns (bool) {
        if (signature.length != 64) return false;

        // extract r and s from signature
        bytes32 r;
        bytes32 s;
        assembly {
            r := mload(add(signature, 32))
            s := mload(add(signature, 64))
        }

        // derive the expected ethereum address from the public key
        bytes32 pubkeyHash = keccak256(abi.encodePacked(pubkeyX, pubkeyY));
        address expectedAddress = address(uint160(uint256(pubkeyHash)));

        // try both recovery IDs (27 and 28)
        address recovered27 = ecrecover(messageHash, 27, r, s);
        if (recovered27 == expectedAddress) return true;

        address recovered28 = ecrecover(messageHash, 28, r, s);
        if (recovered28 == expectedAddress) return true;

        return false;
    }

    /// @notice Converts a 20-byte address to bech32-encoded string with given prefix
    /// @dev Simplified implementation that constructs the bech32 string
    /// @param prefix The bech32 prefix (e.g., "nillion")
    /// @param addr The 20-byte address
    /// @return The bech32-encoded address string
    function toBech32(string memory prefix, bytes20 addr) internal pure returns (string memory) {
        // convert 8-bit bytes to 5-bit groups
        bytes memory data5bit = _convertBits(abi.encodePacked(addr), 8, 5, true);

        // compute checksum
        bytes memory checksumInput = abi.encodePacked(
            _bech32HrpExpand(prefix),
            data5bit,
            bytes6(0) // placeholder for checksum
        );
        uint32 polymod = _bech32Polymod(checksumInput) ^ 1;

        bytes memory checksum = new bytes(6);
        for (uint256 i = 0; i < 6; i++) {
            checksum[i] = bytes1(uint8((polymod >> (5 * (5 - i))) & 31));
        }

        // encode to bech32 characters
        bytes memory charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
        bytes memory result = new bytes(bytes(prefix).length + 1 + data5bit.length + 6);

        uint256 idx = 0;
        for (uint256 i = 0; i < bytes(prefix).length; i++) {
            result[idx++] = bytes(prefix)[i];
        }
        result[idx++] = "1"; // separator

        for (uint256 i = 0; i < data5bit.length; i++) {
            result[idx++] = charset[uint8(data5bit[i])];
        }
        for (uint256 i = 0; i < 6; i++) {
            result[idx++] = charset[uint8(checksum[i])];
        }

        return string(result);
    }

    /// @dev SHA256 using precompile
    function _sha256(bytes memory data) private view returns (bytes32 result) {
        (bool success, bytes memory output) = SHA256_PRECOMPILE.staticcall(data);
        if (!success || output.length != 32) revert Sha256Failed();
        assembly {
            result := mload(add(output, 32))
        }
    }

    /// @dev RIPEMD160 using precompile (returns right-aligned in 32 bytes, i.e., 12 zero bytes + 20 hash bytes)
    function _ripemd160(bytes memory data) private view returns (bytes20 result) {
        (bool success, bytes memory output) = RIPEMD160_PRECOMPILE.staticcall(data);
        if (!success || output.length != 32) revert Ripemd160Failed();
        // ripemd160 precompile returns 32 bytes with 12 leading zeros + 20 byte hash
        // we need to skip the 12 zero bytes and take the last 20 bytes
        assembly {
            // load starting at offset 32 (skip length) + 12 (skip zero padding) = 44
            result := mload(add(output, 44))
        }
    }

    /// @dev Modular exponentiation using precompile
    function _modExp(uint256 base, uint256 exp, uint256 mod) private view returns (uint256 result) {
        bytes memory input = abi.encodePacked(
            uint256(32), // base length
            uint256(32), // exponent length
            uint256(32), // modulus length
            base,
            exp,
            mod
        );

        (bool success, bytes memory output) = MODEXP_PRECOMPILE.staticcall(input);
        if (!success || output.length != 32) revert ModExpFailed();

        assembly {
            result := mload(add(output, 32))
        }
    }

    /// @dev Expand the HRP for bech32 checksum calculation
    function _bech32HrpExpand(string memory hrp) private pure returns (bytes memory) {
        bytes memory hrpBytes = bytes(hrp);
        bytes memory result = new bytes(hrpBytes.length * 2 + 1);

        for (uint256 i = 0; i < hrpBytes.length; i++) {
            result[i] = bytes1(uint8(hrpBytes[i]) >> 5);
        }
        result[hrpBytes.length] = 0;
        for (uint256 i = 0; i < hrpBytes.length; i++) {
            result[hrpBytes.length + 1 + i] = bytes1(uint8(hrpBytes[i]) & 31);
        }

        return result;
    }

    /// @dev Bech32 polymod calculation
    function _bech32Polymod(bytes memory values) private pure returns (uint32) {
        uint32[5] memory gen = [
            uint32(0x3b6a57b2),
            uint32(0x26508e6d),
            uint32(0x1ea119fa),
            uint32(0x3d4233dd),
            uint32(0x2a1462b3)
        ];

        uint32 chk = 1;
        for (uint256 i = 0; i < values.length; i++) {
            uint32 top = chk >> 25;
            chk = ((chk & 0x1ffffff) << 5) ^ uint32(uint8(values[i]));
            for (uint256 j = 0; j < 5; j++) {
                if ((top >> j) & 1 == 1) {
                    chk ^= gen[j];
                }
            }
        }
        return chk;
    }

    /// @dev Convert between bit sizes for bech32 encoding
    function _convertBits(
        bytes memory data,
        uint256 fromBits,
        uint256 toBits,
        bool pad
    ) private pure returns (bytes memory) {
        uint256 acc = 0;
        uint256 bits = 0;
        uint256 maxv = (1 << toBits) - 1;

        // calculate max output length
        uint256 maxLen = (data.length * fromBits + toBits - 1) / toBits;
        bytes memory result = new bytes(maxLen);
        uint256 idx = 0;

        for (uint256 i = 0; i < data.length; i++) {
            acc = (acc << fromBits) | uint8(data[i]);
            bits += fromBits;
            while (bits >= toBits) {
                bits -= toBits;
                result[idx++] = bytes1(uint8((acc >> bits) & maxv));
            }
        }

        if (pad && bits > 0) {
            result[idx++] = bytes1(uint8((acc << (toBits - bits)) & maxv));
        }

        // trim to actual length
        assembly {
            mstore(result, idx)
        }

        return result;
    }
}
