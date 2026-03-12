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
  let thirdParty: any;
  let merkleRoot: string;

  const bech32Prefix = "nillion";

  before(async function () {
    const [o, n, t] = await ethers.getSigners();
    owner = o;
    nonOwner = n;
    thirdParty = t;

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
      bech32Prefix,
      nonOwner.address
    )) as unknown as TrustlessMerkleClaim;
    await merkleDrop.waitForDeployment();

    // pre-fund the claim contract with some token (via direct mint, not fund())
    await token.mint(await merkleDrop.getAddress(), 10_000n);
  });

  it("sets deployer as initial owner", async function () {
    expect(await merkleDrop.owner()).to.equal(owner.address);
  });

  it("allows owner or funder to pause/unpause", async function () {
    // thirdParty is neither owner nor funder
    await expect(merkleDrop.connect(thirdParty).pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "NotFunder"
    );

    // owner can pause
    await expect(merkleDrop.pause()).to.emit(merkleDrop, "Paused");

    await expect(merkleDrop.connect(thirdParty).unpause()).to.be.revertedWithCustomError(
      merkleDrop,
      "NotFunder"
    );

    // owner can unpause
    await expect(merkleDrop.unpause()).to.emit(merkleDrop, "Unpaused");

    // funder can pause
    await expect(merkleDrop.connect(nonOwner).pause()).to.emit(merkleDrop, "Paused");

    // funder can unpause
    await expect(merkleDrop.connect(nonOwner).unpause()).to.emit(merkleDrop, "Unpaused");
  });

  // --- fund() tests ---

  describe("fund()", function () {
    const fundAmount = 5000n;

    it("funder is set in constructor", async function () {
      expect(await merkleDrop.funder()).to.equal(nonOwner.address);
    });

    it("transfers tokens via safeTransferFrom", async function () {
      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);

      const contractBefore = await token.balanceOf(await merkleDrop.getAddress());
      const funderBefore = await token.balanceOf(nonOwner.address);

      await merkleDrop.connect(nonOwner).fund(fundAmount);

      expect(await token.balanceOf(await merkleDrop.getAddress())).to.equal(contractBefore + fundAmount);
      expect(await token.balanceOf(nonOwner.address)).to.equal(funderBefore - fundAmount);
    });

    it("emits Funded event", async function () {
      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);

      await expect(merkleDrop.connect(nonOwner).fund(fundAmount))
        .to.emit(merkleDrop, "Funded")
        .withArgs(nonOwner.address, fundAmount);
    });

    it("allows same funder to top up", async function () {
      await token.mint(nonOwner.address, fundAmount * 2n);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount * 2n);

      await merkleDrop.connect(nonOwner).fund(fundAmount);
      await merkleDrop.connect(nonOwner).fund(fundAmount);

      expect(await merkleDrop.funder()).to.equal(nonOwner.address);
    });

    it("reverts NotFunder if non-funder calls fund()", async function () {
      await token.mint(thirdParty.address, fundAmount);
      await token.connect(thirdParty).approve(await merkleDrop.getAddress(), fundAmount);

      await expect(
        merkleDrop.connect(thirdParty).fund(fundAmount)
      ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");
    });

    it("reverts ZeroAmount with amount=0", async function () {
      await expect(
        merkleDrop.connect(nonOwner).fund(0)
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAmount");
    });

    it("reverts EnforcedPause when paused", async function () {
      await merkleDrop.pause();

      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);

      await expect(
        merkleDrop.connect(nonOwner).fund(fundAmount)
      ).to.be.revertedWithCustomError(merkleDrop, "EnforcedPause");
    });
  });

  // --- recoverUnclaimedTokens tests ---

  describe("recoverUnclaimedTokens()", function () {
    const fundAmount = 5000n;

    async function setupFunder() {
      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);
      await merkleDrop.connect(nonOwner).fund(fundAmount);
    }

    it("callable by funder when paused", async function () {
      await setupFunder();
      await merkleDrop.pause();

      const amount = 1000n;
      const beforeContract = await token.balanceOf(await merkleDrop.getAddress());
      const beforeRecipient = await token.balanceOf(thirdParty.address);

      await expect(merkleDrop.connect(nonOwner).recoverUnclaimedTokens(thirdParty.address, amount))
        .to.emit(merkleDrop, "Recovered")
        .withArgs(await token.getAddress(), thirdParty.address, amount);

      expect(await token.balanceOf(await merkleDrop.getAddress())).to.equal(beforeContract - amount);
      expect(await token.balanceOf(thirdParty.address)).to.equal(beforeRecipient + amount);
    });

    it("reverts NotFunder for owner when paused", async function () {
      await setupFunder();
      await merkleDrop.pause();

      await expect(
        merkleDrop.recoverUnclaimedTokens(owner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");
    });

    it("reverts NotFunder for random address when paused", async function () {
      await setupFunder();
      await merkleDrop.pause();

      await expect(
        merkleDrop.connect(thirdParty).recoverUnclaimedTokens(thirdParty.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");
    });

    it("reverts NotFunder for owner who is not the funder", async function () {
      await merkleDrop.pause();

      await expect(
        merkleDrop.recoverUnclaimedTokens(owner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");
    });

    it("allows funder who is also owner to recover", async function () {
      // deploy a contract with owner as funder
      const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      const ownerFundedDrop = (await dropFactory.deploy(
        await token.getAddress(),
        merkleRoot,
        bech32Prefix,
        owner.address
      )) as unknown as TrustlessMerkleClaim;
      await ownerFundedDrop.waitForDeployment();

      await token.mint(owner.address, fundAmount);
      await token.connect(owner).approve(await ownerFundedDrop.getAddress(), fundAmount);
      await ownerFundedDrop.connect(owner).fund(fundAmount);

      await ownerFundedDrop.pause();

      const amount = 1000n;
      const beforeContract = await token.balanceOf(await ownerFundedDrop.getAddress());
      await ownerFundedDrop.recoverUnclaimedTokens(owner.address, amount);
      expect(await token.balanceOf(await ownerFundedDrop.getAddress())).to.equal(beforeContract - amount);
    });

    it("reverts ExpectedPause for funder when not paused", async function () {
      await setupFunder();

      await expect(
        merkleDrop.connect(nonOwner).recoverUnclaimedTokens(nonOwner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "ExpectedPause");
    });
  });

  // --- existing recovery tests ---

  it("recoverERC20 moves non-NIL tokens and is owner/funder only", async function () {
    await otherToken.mint(await merkleDrop.getAddress(), 777n);

    // thirdParty is neither owner nor funder
    await expect(
      merkleDrop.connect(thirdParty).recoverERC20(await otherToken.getAddress(), thirdParty.address, 100n)
    ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");

    // owner can recover
    const beforeContract = await otherToken.balanceOf(await merkleDrop.getAddress());
    const beforeRecipient = await otherToken.balanceOf(owner.address);

    await expect(merkleDrop.recoverERC20(await otherToken.getAddress(), owner.address, 200n))
      .to.emit(merkleDrop, "Recovered")
      .withArgs(await otherToken.getAddress(), owner.address, 200n);

    const afterContract = await otherToken.balanceOf(await merkleDrop.getAddress());
    const afterRecipient = await otherToken.balanceOf(owner.address);

    expect(afterContract).to.equal(beforeContract - 200n);
    expect(afterRecipient).to.equal(beforeRecipient + 200n);

    // funder can also recover
    await expect(merkleDrop.connect(nonOwner).recoverERC20(await otherToken.getAddress(), nonOwner.address, 100n))
      .to.emit(merkleDrop, "Recovered")
      .withArgs(await otherToken.getAddress(), nonOwner.address, 100n);
  });

  it("recoverERC20 rejects the NIL token", async function () {
    await expect(
      merkleDrop.recoverERC20(await token.getAddress(), owner.address, 100n)
    ).to.be.revertedWith("use recoverUnclaimedTokens");
  });

  it("supports ownership transfer via Ownable", async function () {
    const [, , , newOwner] = await ethers.getSigners();
    await merkleDrop.transferOwnership(newOwner.address);
    expect(await merkleDrop.owner()).to.equal(newOwner.address);

    // old owner is no longer owner or funder
    await expect(merkleDrop.pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "NotFunder"
    );
  });
});
