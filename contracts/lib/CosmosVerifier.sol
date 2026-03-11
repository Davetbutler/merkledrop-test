// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";

/// @title CosmosVerifier
/// @notice Library for verifying Cosmos ADR-036 arbitrary message signatures on EVM.
/// @dev Implements the full Cosmos address derivation and signature verification pipeline:
///
///   compressed pubkey (33 bytes)
///     -> decompressPubkey()       : recover (x, y) on secp256k1
///     -> deriveCosmosAddressBytes(): ripemd160(sha256(compressed)) -> 20-byte address
///     -> toBech32()               : encode as bech32 string (e.g. "nillion1...")
///
///   message + signer address
///     -> buildAdr036MessageHash() : construct canonical amino JSON sign doc, return sha256
///
///   message hash + signature + pubkey
///     -> verifySignature()        : ecrecover-based secp256k1 signature check
///
/// ADR-036 reference: https://github.com/cosmos/cosmos-sdk/blob/main/docs/architecture/adr-036-arbitrary-signature.md
///
/// the sign doc is constructed as canonical amino JSON with sorted keys and no whitespace,
/// matching the output of cosmjs/amino serializeSignDoc. this has been verified in tests
/// by cross-checking against signatures produced by cosmjs/amino Secp256k1Wallet.
///
/// uses EVM precompiles for cryptographic operations:
///   - 0x02 (SHA256)    : hashing compressed pubkey and sign doc bytes
///   - 0x03 (RIPEMD160) : second hash in cosmos address derivation
///   - 0x05 (MODEXP)    : modular exponentiation for pubkey decompression (y = sqrt(x^3+7) mod p)
library CosmosVerifier {
    // secp256k1 curve order p (field prime) and coefficient b (y^2 = x^3 + b)
    uint256 private constant P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F;
    uint256 private constant A = 0;
    uint256 private constant B = 7;

    // EVM precompile addresses (per EIP-196/197/198)
    address private constant SHA256_PRECOMPILE = address(0x02);
    address private constant RIPEMD160_PRECOMPILE = address(0x03);
    address private constant MODEXP_PRECOMPILE = address(0x05);

    error InvalidPubkeyLength();
    error InvalidPubkeyPrefix();
    error PubkeyNotOnCurve();
    error ModExpFailed();
    error Sha256Failed();
    error Ripemd160Failed();
    error InvalidThreshold();
    error EmptyPubkeys();

    /// @notice Derives the 20-byte Cosmos address from a compressed secp256k1 pubkey.
    /// @dev follows the standard cosmos address derivation: ripemd160(sha256(compressedPubkey)).
    /// this is the same algorithm used by tendermint/cosmos-sdk for secp256k1 key types.
    /// @param compressedPubkey 33-byte compressed public key (0x02 or 0x03 prefix + 32-byte x)
    /// @return 20-byte raw address bytes (before bech32 encoding)
    function deriveCosmosAddressBytes(bytes memory compressedPubkey) internal view returns (bytes20) {
        if (compressedPubkey.length != 33) revert InvalidPubkeyLength();

        // sha256 of the compressed pubkey
        bytes32 sha256Hash = _sha256(compressedPubkey);

        // ripemd160 of the sha256 hash
        bytes20 ripemdHash = _ripemd160(abi.encodePacked(sha256Hash));

        return ripemdHash;
    }

    /// @notice Derives the 20-byte Cosmos multisig address from a set of compressed pubkeys and threshold.
    /// @dev reconstructs the amino-encoded multisig public key and takes sha256[:20] as the address.
    /// amino layout:
    ///   22C1F7E2 <varint innerLen> 08 <varint threshold> [12 26 EB5AE987 21 <33-byte key>]...
    /// address = sha256(amino_bytes)[:20] (multisig uses sha256 only, not ripemd160(sha256(...))).
    /// @param compressedPubkeys ordered set of 33-byte compressed secp256k1 public keys
    /// @param threshold minimum number of signers required
    /// @return 20-byte raw multisig address bytes
    function deriveMultisigAddressBytes(
        bytes[] memory compressedPubkeys,
        uint256 threshold
    ) internal view returns (bytes20) {
        uint256 numKeys = compressedPubkeys.length;
        if (numKeys == 0) revert EmptyPubkeys();
        if (threshold == 0 || threshold > numKeys) revert InvalidThreshold();
        // threshold must fit in a single varint byte for the amino encoding
        if (threshold >= 128) revert InvalidThreshold();

        for (uint256 i = 0; i < numKeys; i++) {
            if (compressedPubkeys[i].length != 33) revert InvalidPubkeyLength();
        }

        // inner length = 2 (field 1: 08 + threshold byte) + 40 * numKeys (field 2: 7-byte prefix + 33-byte key each)
        uint256 innerLength = 2 + (40 * numKeys);

        // varint size: 1 byte for values < 128, 2 bytes for 128+
        uint256 varintSize = innerLength < 128 ? 1 : 2;

        // total buffer: 4 (amino prefix) + varintSize + innerLength
        bytes memory buffer = new bytes(4 + varintSize + innerLength);

        uint256 offset = 0;

        // amino prefix: tendermint/PubKeyMultisigThreshold
        buffer[offset++] = 0x22;
        buffer[offset++] = 0xC1;
        buffer[offset++] = 0xF7;
        buffer[offset++] = 0xE2;

        // varint-encoded inner length
        if (varintSize == 1) {
            buffer[offset++] = bytes1(uint8(innerLength));
        } else {
            buffer[offset++] = bytes1(uint8((innerLength & 0x7F) | 0x80));
            buffer[offset++] = bytes1(uint8(innerLength >> 7));
        }

        // field 1: threshold (protobuf varint, field number 1)
        buffer[offset++] = 0x08;
        buffer[offset++] = bytes1(uint8(threshold));

        // field 2: each pubkey wrapped in amino secp256k1 envelope
        for (uint256 i = 0; i < numKeys; i++) {
            buffer[offset++] = 0x12; // field 2 tag
            buffer[offset++] = 0x26; // length 38 (5 amino prefix + 33 key bytes)
            buffer[offset++] = 0xEB; // amino prefix: tendermint/PubKeySecp256k1
            buffer[offset++] = 0x5A;
            buffer[offset++] = 0xE9;
            buffer[offset++] = 0x87;
            buffer[offset++] = 0x21; // length 33

            bytes memory key = compressedPubkeys[i];
            for (uint256 j = 0; j < 33; j++) {
                buffer[offset++] = key[j];
            }
        }

        // address = sha256(buffer)[:20]
        bytes32 hash = _sha256(buffer);
        return bytes20(hash);
    }

    /// @notice Builds the ADR-036 sign doc hash for signature verification.
    /// @dev constructs the canonical amino JSON sign doc for ADR-036 "sign/MsgSignData" and
    /// returns its sha256 hash. the JSON is built with keys in alphabetical order at every
    /// nesting level and no whitespace, matching cosmos-sdk's canonical JSON serialization.
    ///
    /// the resulting sign doc looks like:
    ///   {"account_number":"0","chain_id":"","fee":{"amount":[],"gas":"0"},"memo":"",
    ///    "msgs":[{"type":"sign/MsgSignData","value":{"data":"<base64>","signer":"<addr>"}}],
    ///    "sequence":"0"}
    ///
    /// wallets (keplr, leap, etc.) produce this same format via signAmino(). the hash of these
    /// bytes is what gets signed with the user's secp256k1 private key.
    /// @param signer the bech32 cosmos address string (e.g., "nillion1...")
    /// @param message the plaintext message that was signed (will be base64-encoded in the doc)
    /// @return the sha256 hash of the serialized sign doc bytes
    function buildAdr036MessageHash(
        string memory signer,
        string memory message
    ) internal view returns (bytes32) {
        string memory dataBase64 = Base64.encode(bytes(message));

        // keys are in alphabetical order at every level to match amino JSON canonical form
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

    /// @notice Decompresses a 33-byte compressed secp256k1 public key to (x, y) coordinates.
    /// @dev recovers y from x using the secp256k1 curve equation y^2 = x^3 + 7 (mod p).
    /// computes the square root via modular exponentiation: y = (x^3 + 7)^((p+1)/4) mod p,
    /// which works because p ≡ 3 (mod 4) for secp256k1. the prefix byte determines parity:
    /// 0x02 = even y, 0x03 = odd y. if the computed y has wrong parity, we negate it (p - y).
    /// @param compressed 33-byte compressed public key (0x02 or 0x03 prefix + 32-byte x)
    /// @return x the x coordinate on secp256k1
    /// @return y the y coordinate on secp256k1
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

    /// @notice Verifies a secp256k1 signature using the EVM's ecrecover precompile.
    /// @dev instead of implementing secp256k1 verification directly, this leverages ecrecover
    /// by deriving the expected ethereum address from the public key (keccak256(x || y) -> last 20 bytes)
    /// and checking whether ecrecover(hash, v, r, s) recovers that address. tries both recovery
    /// IDs (v=27 and v=28) since cosmos signatures don't include the recovery ID.
    /// note: messageHash is a raw sha256 hash, NOT prefixed with "\x19Ethereum Signed Message:\n".
    /// @param messageHash the sha256 hash of the ADR-036 sign doc (from buildAdr036MessageHash)
    /// @param signature 64-byte compact signature (r || s, no recovery ID)
    /// @param pubkeyX x coordinate of the signer's secp256k1 public key
    /// @param pubkeyY y coordinate of the signer's secp256k1 public key
    /// @return true if the signature is valid for the given hash and public key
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

        // Enforce low-s canonical signatures per EIP-2 to prevent malleability
        // secp256k1n/2 value: 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return false;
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

    /// @notice Converts a 20-byte address to a bech32-encoded string with the given prefix.
    /// @dev implements BIP-173 bech32 encoding: converts 20 address bytes from 8-bit to 5-bit groups,
    /// computes a BCH checksum over the human-readable part (HRP) and data, then maps each 5-bit
    /// value to the bech32 character set "qpzry9x8gf2tvdw0s3jn54khce6mua7l".
    /// reference: https://github.com/bitcoin/bips/blob/master/bip-0173.mediawiki
    /// @param prefix the human-readable part / bech32 prefix (e.g., "nillion", "cosmos")
    /// @param addr the 20-byte raw address (output of deriveCosmosAddressBytes)
    /// @return the full bech32-encoded address string (e.g., "nillion1w508d6qejxtdg4y5r3zarvary0c5xw7kpaffym")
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

    /// @dev SHA256 via the EVM precompile at address 0x02.
    /// returns the 32-byte hash; reverts with Sha256Failed if the precompile call fails.
    function _sha256(bytes memory data) private view returns (bytes32 result) {
        (bool success, bytes memory output) = SHA256_PRECOMPILE.staticcall(data);
        if (!success || output.length != 32) revert Sha256Failed();
        assembly {
            result := mload(add(output, 32))
        }
    }

    /// @dev RIPEMD160 via the EVM precompile at address 0x03.
    /// the precompile returns 32 bytes with 12 leading zero bytes + 20-byte hash.
    /// we extract the last 20 bytes via assembly (offset 44 = 32 length prefix + 12 padding).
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

    /// @dev Modular exponentiation via the EVM precompile at address 0x05 (EIP-198).
    /// computes base^exp mod mod. used for secp256k1 pubkey decompression (square root mod p).
    /// the precompile input format is: base_len (32) | exp_len (32) | mod_len (32) | base | exp | mod.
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

    /// @dev Expands the human-readable part (HRP) for bech32 checksum calculation.
    /// per BIP-173: for each character c in the HRP, emit (c >> 5), then a zero separator,
    /// then (c & 31). this separates the high and low bits of each HRP character.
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

    /// @dev BCH code polynomial modular checksum for bech32 (BIP-173).
    /// the generator polynomial coefficients detect up to 4 errors in addresses up to 89 characters.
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

    /// @dev Converts data between bit group sizes (e.g., 8-bit bytes to 5-bit bech32 groups).
    /// reads `fromBits`-wide values from input and packs them into `toBits`-wide values in output.
    /// when pad=true, any remaining bits are left-padded with zeros to fill the final group.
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
