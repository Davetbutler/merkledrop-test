// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

// TODO: stub token for development. remove for production — real token is
// at 0x7Cf9a80db3B29eE8efE3710AadB7b95270572d47
contract NILToken is ERC20, Ownable {
    mapping(address => bool) public minters;

    error NotMinter();

    event MinterUpdated(address indexed account, bool isMinter);

    constructor() ERC20("Nillion", "NIL") Ownable(msg.sender) {}

    modifier onlyMinter() {
        if (!minters[msg.sender]) revert NotMinter();
        _;
    }

    function setMinter(address account, bool isMinter) external onlyOwner {
        minters[account] = isMinter;
        emit MinterUpdated(account, isMinter);
    }

    function mint(address to, uint256 amount) external onlyMinter {
        _mint(to, amount);
    }
}
