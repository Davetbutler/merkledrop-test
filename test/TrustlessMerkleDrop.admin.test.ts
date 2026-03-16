import { expect } from "chai";
import { ethers } from "hardhat";
import { TrustlessMerkleClaim, MockERC20, MockMultisig } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";

describe("TrustlessMerkleClaim – admin & recovery", function () {
  let token: MockERC20;
  let otherToken: MockERC20;
  let merkleDrop: TrustlessMerkleClaim;
  let deployer: any;
  let operatorSigner: any;
  let thirdParty: any;
  let merkleRoot: string;

  const bech32Prefix = "nillion";

  before(async function () {
    const [d, n, t] = await ethers.getSigners();
    deployer = d;
    operatorSigner = n;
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
      operatorSigner.address
    )) as unknown as TrustlessMerkleClaim;
    await merkleDrop.waitForDeployment();

    // pre-fund the claim contract via direct mint
    await token.mint(await merkleDrop.getAddress(), 10_000n);
  });

  // --- operator role ---

  describe("operator role", function () {
    it("operator is set in constructor", async function () {
      expect(await merkleDrop.operator()).to.equal(operatorSigner.address);
    });

    it("rejects zero address as operator in constructor", async function () {
      const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      await expect(
        dropFactory.deploy(await token.getAddress(), merkleRoot, bech32Prefix, ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAddress");
    });
  });

  // --- pause/unpause ---

  describe("pause/unpause", function () {
    it("allows operator to pause and unpause", async function () {
      await expect(merkleDrop.connect(operatorSigner).pause()).to.emit(merkleDrop, "Paused");
      await expect(merkleDrop.connect(operatorSigner).unpause()).to.emit(merkleDrop, "Unpaused");
    });

    it("reverts NotOperator for deployer", async function () {
      await expect(merkleDrop.connect(deployer).pause()).to.be.revertedWithCustomError(
        merkleDrop,
        "NotOperator"
      );
    });

    it("reverts NotOperator for third party", async function () {
      await expect(merkleDrop.connect(thirdParty).pause()).to.be.revertedWithCustomError(
        merkleDrop,
        "NotOperator"
      );
    });

    it("reverts NotOperator for third party unpause", async function () {
      await merkleDrop.connect(operatorSigner).pause();
      await expect(merkleDrop.connect(thirdParty).unpause()).to.be.revertedWithCustomError(
        merkleDrop,
        "NotOperator"
      );
    });
  });

  // --- recoverUnclaimedTokens ---

  describe("recoverUnclaimedTokens()", function () {
    it("sends all NIL tokens to the operator", async function () {
      await merkleDrop.connect(operatorSigner).pause();

      const contractBalance = await token.balanceOf(await merkleDrop.getAddress());
      const tokenAddr = await token.getAddress();
      const operatorBalanceBefore = await token.balanceOf(operatorSigner.address);

      await expect(merkleDrop.connect(operatorSigner).recoverUnclaimedTokens())
        .to.emit(merkleDrop, "Recovered")
        .withArgs(tokenAddr, operatorSigner.address, contractBalance);

      expect(await token.balanceOf(await merkleDrop.getAddress())).to.equal(0n);
      expect(await token.balanceOf(operatorSigner.address)).to.equal(operatorBalanceBefore + contractBalance);
    });

    it("emits Recovered with zero amount when contract has no tokens", async function () {
      const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      const emptyDrop = (await dropFactory.deploy(
        await token.getAddress(),
        merkleRoot,
        bech32Prefix,
        operatorSigner.address
      )) as unknown as TrustlessMerkleClaim;
      await emptyDrop.waitForDeployment();

      await emptyDrop.connect(operatorSigner).pause();

      await expect(emptyDrop.connect(operatorSigner).recoverUnclaimedTokens())
        .to.emit(emptyDrop, "Recovered")
        .withArgs(await token.getAddress(), operatorSigner.address, 0n);
    });

    it("reverts NotOperator for deployer", async function () {
      await merkleDrop.connect(operatorSigner).pause();

      await expect(
        merkleDrop.connect(deployer).recoverUnclaimedTokens()
      ).to.be.revertedWithCustomError(merkleDrop, "NotOperator");
    });

    it("reverts NotOperator for random address when paused", async function () {
      await merkleDrop.connect(operatorSigner).pause();

      await expect(
        merkleDrop.connect(thirdParty).recoverUnclaimedTokens()
      ).to.be.revertedWithCustomError(merkleDrop, "NotOperator");
    });

    it("reverts ExpectedPause when not paused", async function () {
      await expect(
        merkleDrop.connect(operatorSigner).recoverUnclaimedTokens()
      ).to.be.revertedWithCustomError(merkleDrop, "ExpectedPause");
    });
  });

  // --- recoverERC20 ---

  describe("recoverERC20()", function () {
    it("allows operator to recover non-NIL tokens", async function () {
      await otherToken.mint(await merkleDrop.getAddress(), 777n);

      const beforeContract = await otherToken.balanceOf(await merkleDrop.getAddress());
      const beforeRecipient = await otherToken.balanceOf(operatorSigner.address);

      await expect(merkleDrop.connect(operatorSigner).recoverERC20(await otherToken.getAddress(), operatorSigner.address, 200n))
        .to.emit(merkleDrop, "Recovered")
        .withArgs(await otherToken.getAddress(), operatorSigner.address, 200n);

      expect(await otherToken.balanceOf(await merkleDrop.getAddress())).to.equal(beforeContract - 200n);
      expect(await otherToken.balanceOf(operatorSigner.address)).to.equal(beforeRecipient + 200n);
    });

    it("reverts NotOperator for deployer", async function () {
      await otherToken.mint(await merkleDrop.getAddress(), 500n);
      await expect(
        merkleDrop.connect(deployer).recoverERC20(await otherToken.getAddress(), deployer.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotOperator");
    });

    it("reverts NotOperator for third party", async function () {
      await otherToken.mint(await merkleDrop.getAddress(), 500n);
      await expect(
        merkleDrop.connect(thirdParty).recoverERC20(await otherToken.getAddress(), thirdParty.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "NotOperator");
    });

    it("rejects the NIL token", async function () {
      await expect(
        merkleDrop.connect(operatorSigner).recoverERC20(await token.getAddress(), operatorSigner.address, 100n)
      ).to.be.revertedWithCustomError(merkleDrop, "UseRecoverUnclaimedTokens");
    });
  });

  // --- multisig as operator ---

  describe("multisig contract as operator", function () {
    let multisig: MockMultisig;
    let msDropAddress: string;
    let msDrop: TrustlessMerkleClaim;

    beforeEach(async function () {
      const msFactory = await ethers.getContractFactory("MockMultisig");
      multisig = (await msFactory.deploy()) as unknown as MockMultisig;
      await multisig.waitForDeployment();

      const dropFactory = await ethers.getContractFactory("TrustlessMerkleClaim");
      msDrop = (await dropFactory.deploy(
        await token.getAddress(),
        merkleRoot,
        bech32Prefix,
        await multisig.getAddress()
      )) as unknown as TrustlessMerkleClaim;
      await msDrop.waitForDeployment();
      msDropAddress = await msDrop.getAddress();

      await token.mint(msDropAddress, 10_000n);
    });

    it("multisig is recognized as operator", async function () {
      expect(await msDrop.operator()).to.equal(await multisig.getAddress());
    });

    it("multisig operator can pause and unpause", async function () {
      const pauseData = msDrop.interface.encodeFunctionData("pause");
      await expect(multisig.exec(msDropAddress, pauseData))
        .to.emit(msDrop, "Paused");

      expect(await msDrop.paused()).to.equal(true);

      const unpauseData = msDrop.interface.encodeFunctionData("unpause");
      await expect(multisig.exec(msDropAddress, unpauseData))
        .to.emit(msDrop, "Unpaused");

      expect(await msDrop.paused()).to.equal(false);
    });

    it("multisig operator can pause, then recover unclaimed tokens", async function () {
      const pauseData = msDrop.interface.encodeFunctionData("pause");
      await expect(multisig.exec(msDropAddress, pauseData))
        .to.emit(msDrop, "Paused");

      const recoverData = msDrop.interface.encodeFunctionData("recoverUnclaimedTokens");
      const tokenAddr = await token.getAddress();
      const multisigAddr = await multisig.getAddress();

      await expect(multisig.exec(msDropAddress, recoverData))
        .to.emit(msDrop, "Recovered")
        .withArgs(tokenAddr, multisigAddr, 10_000n);

      expect(await token.balanceOf(msDropAddress)).to.equal(0n);
      expect(await token.balanceOf(multisigAddr)).to.equal(10_000n);
    });

    it("multisig operator can recover non-NIL ERC20", async function () {
      await otherToken.mint(msDropAddress, 300n);
      const multisigAddr = await multisig.getAddress();

      const recoverData = msDrop.interface.encodeFunctionData("recoverERC20", [
        await otherToken.getAddress(),
        multisigAddr,
        300n,
      ]);

      await expect(multisig.exec(msDropAddress, recoverData))
        .to.emit(msDrop, "Recovered");

      expect(await otherToken.balanceOf(multisigAddr)).to.equal(300n);
    });

    it("deployer cannot pause when multisig is operator", async function () {
      const pauseData = msDrop.interface.encodeFunctionData("pause");

      // deployer calls directly — should fail
      await expect(msDrop.connect(deployer).pause())
        .to.be.revertedWithCustomError(msDrop, "NotOperator");
    });
  });
});
