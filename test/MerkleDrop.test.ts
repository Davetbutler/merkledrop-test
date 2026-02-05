import { expect } from "chai";
import { ethers } from "hardhat";
import { MerkleDrop, NILToken } from "../typechain-types";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import { SignerWithAddress } from "@nomicfoundation/hardhat-ethers/signers";

describe("MerkleDrop", function () {
  let token: NILToken;
  let merkleDrop: MerkleDrop;
  let owner: SignerWithAddress;
  let backendSigner: SignerWithAddress;
  let claimer: SignerWithAddress;
  let merkleRoot: string;
  let tree: StandardMerkleTree<[number, string, string]>;

  const testCosmosAddress = "nillion1qg5ega6dykkxc307y25pecuufrjkxkaggkkxc7";
  let testCosmosAddressHash: string;

  const testAmount = "1000000000";
  const testIndex = 0;

  before(async function () {
    [owner, backendSigner, claimer] = await ethers.getSigners();

    testCosmosAddressHash = ethers.keccak256(ethers.toUtf8Bytes(testCosmosAddress));

    const leaves: [number, string, string][] = [
      [testIndex, testCosmosAddressHash, testAmount],
      [1, ethers.keccak256(ethers.toUtf8Bytes("nillion1abc")), "500000000"],
      [2, ethers.keccak256(ethers.toUtf8Bytes("nillion1def")), "2500000000"],
    ];

    tree = StandardMerkleTree.of(leaves, ["uint256", "bytes32", "uint256"]);
    merkleRoot = tree.root;
  });

  beforeEach(async function () {
    const tokenFactory = await ethers.getContractFactory("NILToken");
    token = await tokenFactory.deploy() as unknown as NILToken;
    await token.waitForDeployment();

    const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
    merkleDrop = await merkleDropFactory.deploy(
      await token.getAddress(),
      merkleRoot,
      backendSigner.address
    ) as unknown as MerkleDrop;
    await merkleDrop.waitForDeployment();

    await token.setMinter(await merkleDrop.getAddress(), true);
  });

  async function signAuthorization(
    signer: SignerWithAddress,
    index: number,
    cosmosAddressHash: string,
    amount: string,
    destination: string,
    deadline: number
  ): Promise<string> {
    const messageHash = await merkleDrop.getAuthorizationHash(
      index,
      cosmosAddressHash,
      amount,
      destination,
      deadline
    );
    return signer.signMessage(ethers.getBytes(messageHash));
  }

  describe("claim", function () {
    it("should mint tokens on valid claim with backend signature", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300; // 5 minutes from now

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      expect(await token.balanceOf(destination)).to.equal(0);

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          deadline
        )
      )
        .to.emit(merkleDrop, "Claimed")
        .withArgs(testIndex, destination, testAmount);

      expect(await merkleDrop.claimed(testIndex)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(testAmount);
    });

    it("should reject duplicate claims", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      await merkleDrop.claim(
        testIndex,
        testCosmosAddressHash,
        testAmount,
        proof,
        destination,
        signature,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "AlreadyClaimed");
    });

    it("should reject invalid merkle proof", async function () {
      const badProof = [ethers.ZeroHash];
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          badProof,
          destination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject claim with wrong amount", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const wrongAmount = "9999999999";
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        wrongAmount,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          wrongAmount,
          proof,
          destination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidProof");
    });

    it("should reject signature from wrong signer", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      // sign with wrong signer (owner instead of backendSigner)
      const badSignature = await signAuthorization(
        owner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          badSignature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject claim with different destination than signed", async function () {
      const proof = tree.getProof(testIndex);
      const signedDestination = claimer.address;
      const attackerDestination = owner.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        signedDestination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          attackerDestination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "InvalidSignature");
    });

    it("should reject expired deadline", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const expiredDeadline = Math.floor(Date.now() / 1000) - 100; // in the past

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        expiredDeadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          expiredDeadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "DeadlineExpired");
    });

    it("should reject when paused", async function () {
      await merkleDrop.pause();

      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(merkleDrop, "EnforcedPause");
    });
  });

  describe("admin", function () {
    it("should allow owner to update merkle root", async function () {
      const newRoot = ethers.keccak256(ethers.toUtf8Bytes("new root"));
      await expect(merkleDrop.setMerkleRoot(newRoot))
        .to.emit(merkleDrop, "MerkleRootUpdated")
        .withArgs(merkleRoot, newRoot);

      expect(await merkleDrop.merkleRoot()).to.equal(newRoot);
    });

    it("should reject non-owner updating merkle root", async function () {
      const newRoot = ethers.keccak256(ethers.toUtf8Bytes("new root"));
      await expect(
        merkleDrop.connect(claimer).setMerkleRoot(newRoot)
      ).to.be.revertedWithCustomError(merkleDrop, "OwnableUnauthorizedAccount");
    });

    it("should allow owner to update trusted signer", async function () {
      const newSigner = claimer.address;
      await expect(merkleDrop.setTrustedSigner(newSigner))
        .to.emit(merkleDrop, "TrustedSignerUpdated")
        .withArgs(backendSigner.address, newSigner);

      expect(await merkleDrop.trustedSigner()).to.equal(newSigner);
    });

    it("should reject setting trusted signer to zero address", async function () {
      await expect(
        merkleDrop.setTrustedSigner(ethers.ZeroAddress)
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAddress");
    });

    it("should reject non-owner updating trusted signer", async function () {
      await expect(
        merkleDrop.connect(claimer).setTrustedSigner(claimer.address)
      ).to.be.revertedWithCustomError(merkleDrop, "OwnableUnauthorizedAccount");
    });

    it("should allow owner to pause and unpause", async function () {
      await merkleDrop.pause();
      expect(await merkleDrop.paused()).to.be.true;

      await merkleDrop.unpause();
      expect(await merkleDrop.paused()).to.be.false;
    });
  });

  describe("constructor", function () {
    it("should reject zero address for trusted signer", async function () {
      const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
      await expect(
        merkleDropFactory.deploy(
          await token.getAddress(),
          merkleRoot,
          ethers.ZeroAddress
        )
      ).to.be.revertedWithCustomError(merkleDrop, "ZeroAddress");
    });

    it("should allow deployment with any token address", async function () {
      // note: contract doesn't validate token address at deployment
      // a zero/invalid token would cause claims to fail when mint is called
      const merkleDropFactory = await ethers.getContractFactory("MerkleDrop");
      const drop = await merkleDropFactory.deploy(
        ethers.ZeroAddress,
        merkleRoot,
        backendSigner.address
      );
      await drop.waitForDeployment();
      expect(await drop.token()).to.equal(ethers.ZeroAddress);
    });
  });

  describe("claim edge cases", function () {
    it("should accept claim at exact deadline", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;

      // get current block timestamp
      const block = await ethers.provider.getBlock("latest");
      const currentTimestamp = block!.timestamp;
      const deadline = currentTimestamp + 10;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      // mine a block to advance time to the deadline
      await ethers.provider.send("evm_setNextBlockTimestamp", [deadline]);

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          deadline
        )
      ).to.emit(merkleDrop, "Claimed");
    });

    it("should allow claiming different indices", async function () {
      const index1 = 1;
      const cosmosAddress1 = "nillion1abc";
      const cosmosAddressHash1 = ethers.keccak256(ethers.toUtf8Bytes(cosmosAddress1));
      const amount1 = "500000000";

      const proof1 = tree.getProof(index1);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature1 = await signAuthorization(
        backendSigner,
        index1,
        cosmosAddressHash1,
        amount1,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          index1,
          cosmosAddressHash1,
          amount1,
          proof1,
          destination,
          signature1,
          deadline
        )
      ).to.emit(merkleDrop, "Claimed");

      expect(await merkleDrop.claimed(index1)).to.be.true;
      expect(await token.balanceOf(destination)).to.equal(amount1);
    });

    it("should fail when minter role is revoked", async function () {
      // revoke minter role from merkleDrop
      await token.setMinter(await merkleDrop.getAddress(), false);

      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          signature,
          deadline
        )
      ).to.be.revertedWithCustomError(token, "NotMinter");
    });

    it("should emit Claimed event with correct parameters", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      const signature = await signAuthorization(
        backendSigner,
        testIndex,
        testCosmosAddressHash,
        testAmount,
        destination,
        deadline
      );

      const tx = await merkleDrop.claim(
        testIndex,
        testCosmosAddressHash,
        testAmount,
        proof,
        destination,
        signature,
        deadline
      );

      const receipt = await tx.wait();
      const event = receipt?.logs.find(
        (log) => merkleDrop.interface.parseLog(log as any)?.name === "Claimed"
      );

      expect(event).to.not.be.undefined;
      const parsedEvent = merkleDrop.interface.parseLog(event as any);
      expect(parsedEvent?.args[0]).to.equal(testIndex); // index
      expect(parsedEvent?.args[1]).to.equal(destination); // destination
      expect(parsedEvent?.args[2]).to.equal(testAmount); // amount
    });

    it("should reject malformed signature", async function () {
      const proof = tree.getProof(testIndex);
      const destination = claimer.address;
      const deadline = Math.floor(Date.now() / 1000) + 300;

      // create an invalid signature (wrong length)
      const badSignature = "0x" + "00".repeat(64);

      await expect(
        merkleDrop.claim(
          testIndex,
          testCosmosAddressHash,
          testAmount,
          proof,
          destination,
          badSignature,
          deadline
        )
      ).to.be.reverted;
    });
  });
});

describe("NILToken", function () {
  let token: NILToken;
  let owner: SignerWithAddress;
  let minter: SignerWithAddress;
  let user: SignerWithAddress;

  beforeEach(async function () {
    [owner, minter, user] = await ethers.getSigners();

    const factory = await ethers.getContractFactory("NILToken");
    token = await factory.deploy() as unknown as NILToken;
    await token.waitForDeployment();
  });

  it("should have correct name and symbol", async function () {
    expect(await token.name()).to.equal("Nillion");
    expect(await token.symbol()).to.equal("NIL");
  });

  it("should allow owner to set minter", async function () {
    await expect(token.setMinter(minter.address, true))
      .to.emit(token, "MinterUpdated")
      .withArgs(minter.address, true);

    expect(await token.minters(minter.address)).to.be.true;
  });

  it("should allow minter to mint tokens", async function () {
    await token.setMinter(minter.address, true);

    const amount = ethers.parseEther("100");
    await token.connect(minter).mint(user.address, amount);

    expect(await token.balanceOf(user.address)).to.equal(amount);
  });

  it("should reject mint from non-minter", async function () {
    const amount = ethers.parseEther("100");
    await expect(
      token.connect(user).mint(user.address, amount)
    ).to.be.revertedWithCustomError(token, "NotMinter");
  });

  it("should reject non-owner setting minter", async function () {
    await expect(
      token.connect(user).setMinter(minter.address, true)
    ).to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount");
  });

  it("should allow revoking minter role", async function () {
    await token.setMinter(minter.address, true);
    expect(await token.minters(minter.address)).to.be.true;

    await expect(token.setMinter(minter.address, false))
      .to.emit(token, "MinterUpdated")
      .withArgs(minter.address, false);

    expect(await token.minters(minter.address)).to.be.false;
  });

  it("should reject mint from revoked minter", async function () {
    await token.setMinter(minter.address, true);
    await token.setMinter(minter.address, false);

    const amount = ethers.parseEther("100");
    await expect(
      token.connect(minter).mint(user.address, amount)
    ).to.be.revertedWithCustomError(token, "NotMinter");
  });

  it("should allow multiple minters", async function () {
    const [, minter1, minter2, recipient] = await ethers.getSigners();

    await token.setMinter(minter1.address, true);
    await token.setMinter(minter2.address, true);

    const amount = ethers.parseEther("50");
    await token.connect(minter1).mint(recipient.address, amount);
    await token.connect(minter2).mint(recipient.address, amount);

    expect(await token.balanceOf(recipient.address)).to.equal(amount * 2n);
  });
});
