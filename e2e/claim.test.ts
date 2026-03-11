import { expect } from "chai";
import { ethers } from "ethers";
import {
  cosmosKeyPairFromPrivateKey,
  signAdr036Message,
  signAdr036MessageAs,
  buildClaimMessage,
  bytesToHex,
  deriveMultisigAddress,
} from "../test/helpers/cosmos-signer";

const ANVIL_MNEMONIC = "test test test test test test test test test test test junk";
const COSMOS_PATH = "m/44'/118'/0'/0/0";
const TEST_COSMOS_ADDRESS = "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja";
const FIRST_ANVIL_ADDRESS = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const SECOND_ANVIL_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const FRONTEND_URL = "http://localhost:3000";
const ANVIL_RPC = "http://127.0.0.1:8545";

const MERKLE_DROP_ABI = [
  "function claim(uint256 index, uint256 amount, bytes32[] calldata proof, address destination, bytes calldata compressedPubkey, bytes calldata signature, string calldata cosmosAddress) external",
  "function claimMultisig(tuple(uint256 index, uint256 amount, bytes32[] proof, address destination, bytes[] compressedPubkeys, uint256 threshold, bytes[] signatures, uint256[] signerIndices, string cosmosAddress) params) external",
  "function claimed(uint256 index) external view returns (bool)",
  "function paused() external view returns (bool)",
  "function pause() external",
  "function recoverUnclaimedTokens(address to, uint256 amount) external",
  "function recoverERC20(address erc20, address to, uint256 amount) external",
];

const ERC20_ABI = [
  "function balanceOf(address account) external view returns (uint256)",
];

interface DeploymentResponse {
  merkleDrop: string;
  token: string;
  chainId: string;
}

interface MerkleResponse {
  index: number;
  amount: string;
  proof: string[];
}

describe("E2E Claim Flow", function () {
  this.timeout(30000);

  let provider: ethers.JsonRpcProvider;
  let signer: ethers.Signer;
  let deployment: DeploymentResponse;
  let merkleData: MerkleResponse;
  let deployerAddress: string;

  // shared across tests so the double-claim test can reuse the same args
  let claimArgs: {
    pubkeyHex: string;
    signatureHex: string;
    cosmosAddress: string;
    destination: string;
  };

  before(async function () {
    // fetch deployment data from frontend API
    const deployRes = await fetch(`${FRONTEND_URL}/api/deployment`);
    expect(deployRes.ok, "deployment API should return 200").to.be.true;
    deployment = await deployRes.json() as DeploymentResponse;
    expect(deployment.merkleDrop).to.be.a("string");
    expect(deployment.token).to.be.a("string");
    expect(deployment.chainId).to.be.a("string");

    // fetch merkle proof for the test cosmos address
    const merkleRes = await fetch(`${FRONTEND_URL}/api/merkle?address=${TEST_COSMOS_ADDRESS}`);
    expect(merkleRes.ok, "merkle API should return 200").to.be.true;
    merkleData = await merkleRes.json() as MerkleResponse;
    expect(merkleData.index).to.be.a("number");
    expect(merkleData.amount).to.be.a("string");
    expect(merkleData.proof).to.be.an("array");

    // connect to anvil
    provider = new ethers.JsonRpcProvider(ANVIL_RPC);
    signer = await provider.getSigner(FIRST_ANVIL_ADDRESS);
    deployerAddress = FIRST_ANVIL_ADDRESS;

    // derive cosmos keypair from anvil mnemonic using cosmos HD path
    const hdNode = ethers.HDNodeWallet.fromPhrase(ANVIL_MNEMONIC, undefined, COSMOS_PATH);
    const privateKeyBytes = ethers.getBytes(hdNode.privateKey);
    const keyPair = cosmosKeyPairFromPrivateKey(privateKeyBytes);
    expect(keyPair.cosmosAddress).to.equal(TEST_COSMOS_ADDRESS);

    const destination = FIRST_ANVIL_ADDRESS;
    const message = buildClaimMessage(
      keyPair.cosmosAddress,
      destination,
      deployment.merkleDrop,
      Number(deployment.chainId),
    );
    const { signature, pubkey } = await signAdr036Message(keyPair, message);

    claimArgs = {
      pubkeyHex: bytesToHex(pubkey),
      signatureHex: bytesToHex(signature),
      cosmosAddress: keyPair.cosmosAddress,
      destination,
    };
  });

  it("should claim tokens for the test cosmos address", async function () {
    const merkleDrop = new ethers.Contract(deployment.merkleDrop, MERKLE_DROP_ABI, signer);
    const tx = await merkleDrop.claim(
      merkleData.index,
      merkleData.amount,
      merkleData.proof,
      claimArgs.destination,
      claimArgs.pubkeyHex,
      claimArgs.signatureHex,
      claimArgs.cosmosAddress,
    );
    await tx.wait();

    // verify claimed flag
    const isClaimed = await merkleDrop.claimed(merkleData.index);
    expect(isClaimed).to.be.true;

    // verify token balance
    const token = new ethers.Contract(deployment.token, ERC20_ABI, provider);
    const balance: bigint = await token.balanceOf(claimArgs.destination);
    expect(balance > 0n).to.be.true;
  });

  it("should reject a duplicate claim", async function () {
    const merkleDrop = new ethers.Contract(deployment.merkleDrop, MERKLE_DROP_ABI, signer);
    let reverted = false;
    try {
      const tx = await merkleDrop.claim(
        merkleData.index,
        merkleData.amount,
        merkleData.proof,
        claimArgs.destination,
        claimArgs.pubkeyHex,
        claimArgs.signatureHex,
        claimArgs.cosmosAddress,
      );
      await tx.wait();
    } catch {
      reverted = true;
    }
    expect(reverted, "duplicate claim should have reverted").to.be.true;
  });

  it("should claim tokens via multisig (2-of-3)", async function () {
    // derive 3 keypairs from anvil mnemonic at cosmos paths 1, 2, 3
    const keyPairs = [1, 2, 3].map(i => {
      const path = `m/44'/118'/0'/0/${i}`;
      const hdNode = ethers.HDNodeWallet.fromPhrase(ANVIL_MNEMONIC, undefined, path);
      return cosmosKeyPairFromPrivateKey(ethers.getBytes(hdNode.privateKey));
    });

    const pubkeys = keyPairs.map(kp => kp.compressedPublicKey);
    const threshold = 2;
    const { address: multisigAddress } = deriveMultisigAddress(pubkeys, threshold);

    // fetch merkle proof for multisig address
    const merkleRes = await fetch(`${FRONTEND_URL}/api/merkle?address=${multisigAddress}`);
    expect(merkleRes.ok, `merkle API should return 200 for multisig address ${multisigAddress}`).to.be.true;
    const multisigMerkle = await merkleRes.json() as MerkleResponse;

    const destination = SECOND_ANVIL_ADDRESS;
    const message = buildClaimMessage(
      multisigAddress,
      destination,
      deployment.merkleDrop,
      Number(deployment.chainId),
    );

    // sign with signers 0 and 1 (2-of-3 threshold)
    const sig0 = await signAdr036MessageAs(keyPairs[0], multisigAddress, message);
    const sig1 = await signAdr036MessageAs(keyPairs[1], multisigAddress, message);

    const merkleDrop = new ethers.Contract(deployment.merkleDrop, MERKLE_DROP_ABI, signer);
    const token = new ethers.Contract(deployment.token, ERC20_ABI, provider);

    const balanceBefore: bigint = await token.balanceOf(destination);

    const tx = await merkleDrop.claimMultisig({
      index: multisigMerkle.index,
      amount: multisigMerkle.amount,
      proof: multisigMerkle.proof,
      destination,
      compressedPubkeys: pubkeys.map(p => bytesToHex(p)),
      threshold,
      signatures: [bytesToHex(sig0.signature), bytesToHex(sig1.signature)],
      signerIndices: [0, 1],
      cosmosAddress: multisigAddress,
    });
    await tx.wait();

    // verify claimed flag
    const isClaimed = await merkleDrop.claimed(multisigMerkle.index);
    expect(isClaimed).to.be.true;

    // verify token balance
    const balanceAfter: bigint = await token.balanceOf(destination);
    expect(balanceAfter - balanceBefore).to.equal(BigInt(multisigMerkle.amount));
  });

  it("should reject a duplicate multisig claim", async function () {
    const keyPairs = [1, 2, 3].map(i => {
      const path = `m/44'/118'/0'/0/${i}`;
      const hdNode = ethers.HDNodeWallet.fromPhrase(ANVIL_MNEMONIC, undefined, path);
      return cosmosKeyPairFromPrivateKey(ethers.getBytes(hdNode.privateKey));
    });

    const pubkeys = keyPairs.map(kp => kp.compressedPublicKey);
    const threshold = 2;
    const { address: multisigAddress } = deriveMultisigAddress(pubkeys, threshold);

    const merkleRes = await fetch(`${FRONTEND_URL}/api/merkle?address=${multisigAddress}`);
    expect(merkleRes.ok).to.be.true;
    const multisigMerkle = await merkleRes.json() as MerkleResponse;

    const destination = SECOND_ANVIL_ADDRESS;
    const message = buildClaimMessage(
      multisigAddress,
      destination,
      deployment.merkleDrop,
      Number(deployment.chainId),
    );

    const sig0 = await signAdr036MessageAs(keyPairs[0], multisigAddress, message);
    const sig1 = await signAdr036MessageAs(keyPairs[1], multisigAddress, message);

    const merkleDrop = new ethers.Contract(deployment.merkleDrop, MERKLE_DROP_ABI, signer);

    let reverted = false;
    try {
      const tx = await merkleDrop.claimMultisig({
        index: multisigMerkle.index,
        amount: multisigMerkle.amount,
        proof: multisigMerkle.proof,
        destination,
        compressedPubkeys: pubkeys.map(p => bytesToHex(p)),
        threshold,
        signatures: [bytesToHex(sig0.signature), bytesToHex(sig1.signature)],
        signerIndices: [0, 1],
        cosmosAddress: multisigAddress,
      });
      await tx.wait();
    } catch {
      reverted = true;
    }
    expect(reverted, "duplicate multisig claim should have reverted").to.be.true;
  });

  it("should pause, forbid ERC20 recovery for NIL, and withdraw remainder to deployer", async function () {
    const merkleDrop = new ethers.Contract(deployment.merkleDrop, MERKLE_DROP_ABI, signer);
    const token = new ethers.Contract(deployment.token, ERC20_ABI, provider);

    // Pause contract
    const alreadyPaused: boolean = await merkleDrop.paused();
    if (!alreadyPaused) {
      const tx = await merkleDrop.pause();
      await tx.wait();
    }

    // Ensure recoverERC20 cannot be used for the NIL token
    let reverted = false;
    try {
      const tx = await merkleDrop.recoverERC20(deployment.token, deployerAddress, 1n);
      await tx.wait();
    } catch {
      reverted = true;
    }
    expect(reverted, "recoverERC20 should revert for NIL token").to.be.true;

    // Withdraw remainder via recoverUnclaimedTokens
    const beforeDeployer: bigint = await token.balanceOf(deployerAddress);
    const beforeContract: bigint = await token.balanceOf(deployment.merkleDrop);

    if (beforeContract > 0n) {
      const tx = await merkleDrop.recoverUnclaimedTokens(deployerAddress, beforeContract);
      await tx.wait();
    }

    const afterDeployer: bigint = await token.balanceOf(deployerAddress);
    const afterContract: bigint = await token.balanceOf(deployment.merkleDrop);

    expect(afterContract, "contract should be emptied").to.equal(0n);
    expect(afterDeployer - beforeDeployer, "deployer balance should increase by remainder").to.equal(beforeContract);
  });
});
