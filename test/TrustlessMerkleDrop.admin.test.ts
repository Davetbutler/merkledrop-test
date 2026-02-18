import { expect } from "chai";
import { ethers } from "hardhat";
import { TrustlessMerkleClaim, MockERC20 } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";

describe("TrustlessMerkleClaim – admin & recovery", function () {
  let token: MockERC20;
  let otherToken: MockERC20;
  let merkleDrop: TrustlessMerkleClaim;
  let owner: any;
  let nonOwner: any;
  let merkleRoot: string;

  const bech32Prefix = "nillion";

  before(async function () {
    const [o, n] = await ethers.getSigners();
    owner = o;
    nonOwner = n;

    // Minimal merkle tree: single entry so root is valid
    // Format: [index, keccak256(cosmosAddress), amount]
    const leaves: [number, string, string][] = [
      [0, ethers.keccak256(ethers.toUtf8Bytes("nillion1test")), "1000"],
    ];
    const tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);
    merkleRoot = tree.root;
  });

  beforeEach(async function () {
    const tokenFactory = await ethers.getContractFactory("MockERC20");
    token = (await tokenFactory.deploy()) as unknown as MockERC20;
    await token.waitForDeployment();

    otherToken = (await tokenFactory.deploy()) as unknown as MockERC20;
    await otherToken.waitForDeployment();

    const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
    merkleDrop = (await dropFactory.deploy(
      await token.getAddress(),
      merkleRoot,
      bech32Prefix
    )) as unknown as TrustlessMerkleClaim;
    await merkleDrop.waitForDeployment();

    // Pre-fund the claim contract with some token
    await token.mint(await merkleDrop.getAddress(), 10_000n);
  });

  it("sets deployer as initial owner", async function () {
    expect(await merkleDrop.owner()).to.equal(owner.address);
  });

  it("allows only owner to pause/unpause", async function () {
    // non-owner cannot pause
    await expect(merkleDrop.connect(nonOwner).pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );

    await expect(merkleDrop.pause()).to.emit(merkleDrop, "Paused");

    // non-owner cannot unpause
    await expect(merkleDrop.connect(nonOwner).unpause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );

    await expect(merkleDrop.unpause()).to.emit(merkleDrop, "Unpaused");
  });

  it("recoverUnclaimedTokens transfers tokens only when paused and onlyOwner", async function () {
    const recipient = nonOwner.address;
    const amount = 1234n;

    // Not paused: should revert with ExpectedPause
    await expect(
      merkleDrop.recoverUnclaimedTokens(recipient, amount)
    ).to.be.revertedWithCustomError(merkleDrop, "ExpectedPause");

    // Pause as owner
    await merkleDrop.pause();

    const beforeContract = await token.balanceOf(await merkleDrop.getAddress());
    const beforeRecipient = await token.balanceOf(recipient);

    // non-owner cannot recover
    await expect(
      merkleDrop.connect(nonOwner).recoverUnclaimedTokens(recipient, amount)
    ).to.be.revertedWithCustomError(merkleDrop, "OwnableUnauthorizedAccount");

    // owner recovers
    await merkleDrop.recoverUnclaimedTokens(recipient, amount);

    const afterContract = await token.balanceOf(await merkleDrop.getAddress());
    const afterRecipient = await token.balanceOf(recipient);

    expect(afterContract).to.equal(beforeContract - amount);
    expect(afterRecipient).to.equal(beforeRecipient + amount);
  });

  it("recoverERC20 moves non-NIL tokens and is onlyOwner", async function () {
    // Send otherToken to the drop contract
    await otherToken.mint(await merkleDrop.getAddress(), 777n);

    // non-owner cannot recover
    await expect(
      merkleDrop.connect(nonOwner).recoverERC20(await otherToken.getAddress(), nonOwner.address, 100n)
    ).to.be.revertedWithCustomError(merkleDrop, "OwnableUnauthorizedAccount");

    const beforeContract = await otherToken.balanceOf(await merkleDrop.getAddress());
    const beforeRecipient = await otherToken.balanceOf(owner.address);

    await merkleDrop.recoverERC20(await otherToken.getAddress(), owner.address, 200n);

    const afterContract = await otherToken.balanceOf(await merkleDrop.getAddress());
    const afterRecipient = await otherToken.balanceOf(owner.address);

    expect(afterContract).to.equal(beforeContract - 200n);
    expect(afterRecipient).to.equal(beforeRecipient + 200n);
  });

  it("recoverERC20 rejects the NIL token", async function () {
    await expect(
      merkleDrop.recoverERC20(await token.getAddress(), owner.address, 100n)
    ).to.be.revertedWith("use recoverUnclaimedTokens");
  });

  it("supports ownership transfer via Ownable", async function () {
    const [, newOwner] = await ethers.getSigners();
    await merkleDrop.transferOwnership(newOwner.address);
    expect(await merkleDrop.owner()).to.equal(newOwner.address);

    // Old owner can no longer pause
    await expect(merkleDrop.pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );
  });
});
