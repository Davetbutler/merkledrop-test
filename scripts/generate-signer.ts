import { ethers } from "ethers";

const wallet = ethers.Wallet.createRandom();

console.log("Generated new trusted signer:\n");
console.log("Address (for contract trustedSigner):");
console.log(`  ${wallet.address}\n`);
console.log("Private key (for backend .env BACKEND_PRIVATE_KEY):");
console.log(`  ${wallet.privateKey.slice(2)}\n`);
console.log("Add to backend/.env:");
console.log(`  BACKEND_PRIVATE_KEY=${wallet.privateKey.slice(2)}\n`);
console.log("Deploy contract with:");
console.log(`  TRUSTED_SIGNER=${wallet.address} npm run deploy:anvil`);
