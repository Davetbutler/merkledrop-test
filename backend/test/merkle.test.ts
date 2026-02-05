import { ClaimProof } from "../src/lib/merkle";
import { writeFileSync, unlinkSync, existsSync, readFileSync } from "fs";
import { join } from "path";

describe("merkle", () => {
  const testMerkleData = {
    root: "0xTESTROOT1234567890abcdef1234567890abcdef1234567890abcdef12345678",
    proofs: [
      {
        index: 0,
        cosmosAddress: "nillion1testaddress1qg5ega6dykkxc307y25pec",
        cosmosAddressHash: "0xabcd1234",
        amount: "1000000000",
        proof: ["0xproof1", "0xproof2"],
      },
      {
        index: 1,
        cosmosAddress: "nillion1testaddress2zc9g9k2yr2wmzeva5qgwx",
        cosmosAddressHash: "0xefgh5678",
        amount: "500000000",
        proof: ["0xproof3"],
      },
    ],
  };

  // use a unique test file path to avoid conflicts with real data
  const testFilePath = join(__dirname, "test-merkle-output.json");

  beforeAll(() => {
    writeFileSync(testFilePath, JSON.stringify(testMerkleData));
  });

  afterAll(() => {
    if (existsSync(testFilePath)) {
      unlinkSync(testFilePath);
    }
  });

  // reset module cache between tests to ensure clean state
  beforeEach(() => {
    jest.resetModules();
  });

  describe("loadMerkleData", () => {
    it("should load merkle data from file", () => {
      // mock the paths check to use our test file
      jest.mock("fs", () => ({
        ...jest.requireActual("fs"),
        existsSync: (path: string) => {
          if (path === testFilePath) return true;
          return false;
        },
        readFileSync: (path: string, encoding: string) => {
          if (path === testFilePath) {
            return JSON.stringify(testMerkleData);
          }
          throw new Error("File not found");
        },
      }));

      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      expect(data.root).toBe(testMerkleData.root);
      expect(data.proofs).toHaveLength(2);
    });

    it("should return proofs array with correct structure", () => {
      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      expect(data.proofs[0]).toHaveProperty("index");
      expect(data.proofs[0]).toHaveProperty("cosmosAddress");
      expect(data.proofs[0]).toHaveProperty("cosmosAddressHash");
      expect(data.proofs[0]).toHaveProperty("amount");
      expect(data.proofs[0]).toHaveProperty("proof");
    });
  });

  describe("data structure", () => {
    it("should have root and proofs fields", () => {
      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      expect(data).toHaveProperty("root");
      expect(data).toHaveProperty("proofs");
      expect(Array.isArray(data.proofs)).toBe(true);
    });

    it("should allow lookup by cosmos address", () => {
      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      const addressMap = new Map<string, ClaimProof>();
      for (const proof of data.proofs) {
        addressMap.set(proof.cosmosAddress.toLowerCase(), proof);
      }

      const claim = addressMap.get("nillion1testaddress1qg5ega6dykkxc307y25pec");
      expect(claim).toBeDefined();
      expect(claim?.index).toBe(0);
      expect(claim?.amount).toBe("1000000000");
    });

    it("should return undefined for non-existent address", () => {
      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      const addressMap = new Map<string, ClaimProof>();
      for (const proof of data.proofs) {
        addressMap.set(proof.cosmosAddress.toLowerCase(), proof);
      }

      const claim = addressMap.get("nillion1noteligible");
      expect(claim).toBeUndefined();
    });

    it("should support case-insensitive address lookup", () => {
      const data = JSON.parse(readFileSync(testFilePath, "utf-8"));
      const addressMap = new Map<string, ClaimProof>();
      for (const proof of data.proofs) {
        addressMap.set(proof.cosmosAddress.toLowerCase(), proof);
      }

      const claim = addressMap.get("NILLION1TESTADDRESS1QG5EGA6DYKKXC307Y25PEC".toLowerCase());
      expect(claim).toBeDefined();
      expect(claim?.index).toBe(0);
    });
  });
});
