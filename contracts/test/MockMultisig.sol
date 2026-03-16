// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// minimal multisig mock — forwards arbitrary calls so msg.sender is this contract
contract MockMultisig {
    function exec(address target, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call(data);
        require(ok, "exec failed");
        return ret;
    }
}
