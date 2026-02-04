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

    constructor(address _token, bytes32 _merkleRoot) Ownable(msg.sender) {
        token = NILToken(_token);
        merkleRoot = _merkleRoot;
    }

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

    function pubkeyToAddress(bytes calldata pubkey) public pure returns (address) {
        require(pubkey.length == 64, "Invalid pubkey length");
        return address(uint160(uint256(keccak256(pubkey))));
    }

    function setMerkleRoot(bytes32 _merkleRoot) external onlyOwner {
        bytes32 oldRoot = merkleRoot;
        merkleRoot = _merkleRoot;
        emit MerkleRootUpdated(oldRoot, _merkleRoot);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }
}
