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
      bech32Prefix
    )) as unknown as TrustlessMerkleClaim;
    await merkleDrop.waitForDeployment();

    // pre-fund the claim contract with some token (via direct mint, not fund())
    await token.mint(await merkleDrop.getAddress(), 10_000n);
  });

  it("sets deployer as initial owner", async function () {
    expect(await merkleDrop.owner()).to.equal(owner.address);
  });

  it("allows only owner to pause/unpause", async function () {
    await expect(merkleDrop.connect(nonOwner).pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );

    await expect(merkleDrop.pause()).to.emit(merkleDrop, "Paused");

    await expect(merkleDrop.connect(nonOwner).unpause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );

    await expect(merkleDrop.unpause()).to.emit(merkleDrop, "Unpaused");
  });

  // --- fund() tests ---

  describe("fund()", function () {
    const fundAmount = 5000n;

    it("sets funder state variable", async function () {
      expect(await merkleDrop.funder()).to.equal(ethers.ZeroAddress);

      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);
      await merkleDrop.connect(nonOwner).fund(fundAmount);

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

    it("reverts AlreadyFunded if different address calls after initial funding", async function () {
      await token.mint(nonOwner.address, fundAmount);
      await token.connect(nonOwner).approve(await merkleDrop.getAddress(), fundAmount);
      await merkleDrop.connect(nonOwner).fund(fundAmount);

      await token.mint(thirdParty.address, fundAmount);
      await token.connect(thirdParty).approve(await merkleDrop.getAddress(), fundAmount);

      await expect(
        merkleDrop.connect(thirdParty).fund(fundAmount)
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyFunded");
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

      await merkleDrop.connect(nonOwner).recoverUnclaimedTokens(thirdParty.address, amount);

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

    it("reverts NotFunder when no funder has been set", async function () {
      await merkleDrop.pause();

      await expect(
        merkleDrop.recoverUnclaimedTokens(owner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotFunder");
    });

    it("allows funder who is also owner to recover", async function () {
      // owner funds directly
      await token.mint(owner.address, fundAmount);
      await token.connect(owner).approve(await merkleDrop.getAddress(), fundAmount);
      await merkleDrop.connect(owner).fund(fundAmount);

      await merkleDrop.pause();

      const amount = 1000n;
      const beforeContract = await token.balanceOf(await merkleDrop.getAddress());
      await merkleDrop.recoverUnclaimedTokens(owner.address, amount);
      expect(await token.balanceOf(await merkleDrop.getAddress())).to.equal(beforeContract - amount);
    });

    it("reverts ExpectedPause for funder when not paused", async function () {
      await setupFunder();

      await expect(
        merkleDrop.connect(nonOwner).recoverUnclaimedTokens(nonOwner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "ExpectedPause");
    });
  });

  // --- existing recovery tests ---

  it("recoverERC20 moves non-NIL tokens and is onlyOwner", async function () {
    await otherToken.mint(await merkleDrop.getAddress(), 777n);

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

    await expect(merkleDrop.pause()).to.be.revertedWithCustomError(
      merkleDrop,
      "OwnableUnauthorizedAccount"
    );
  });
});
