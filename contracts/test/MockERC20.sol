// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

// minimal ERC20 mock for unit tests — supports mint by owner
contract MockERC20 is ERC20 {
    address public immutable owner;

    constructor() ERC20("Mock Token", "MOCK") {
        owner = msg.sender;
    }

    function mint(address to, uint256 amount) external {
        require(msg.sender == owner, "only owner");
        _mint(to, amount);
    }
}
