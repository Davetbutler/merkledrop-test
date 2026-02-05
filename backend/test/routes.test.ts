import express, { Express } from "express";
import request from "supertest";
import eligibilityRouter from "../src/routes/eligibility";
import authorizeRouter from "../src/routes/authorize";
import { initializeSigner } from "../src/lib/signer";

describe("routes", () => {
  let app: Express;
  const testPrivateKey = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

  beforeAll(() => {
    // set up environment
    process.env.CHAIN_ID = "31337";
    process.env.MERKLE_DROP_ADDRESS = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512";
    process.env.AUTHORIZATION_TTL = "300";

    // initialize signer
    initializeSigner(testPrivateKey);

    // set up express app
    app = express();
    app.use(express.json());
    app.use("/api/eligibility", eligibilityRouter);
    app.use("/api/authorize", authorizeRouter);
  });

  describe("GET /api/eligibility/:cosmosAddress", () => {
    it("should return 400 for invalid cosmos address format", async () => {
      const response = await request(app)
        .get("/api/eligibility/invalid-address")
        .expect(400);

      expect(response.body.error).toBe("Invalid cosmos address format");
    });

    it("should return 400 for cosmos address with wrong prefix", async () => {
      const response = await request(app)
        .get("/api/eligibility/cosmos1qg5ega6dykkxc307y25pecuufrjkxkaggkkxc7")
        .expect(400);

      expect(response.body.error).toBe("Invalid cosmos address format");
    });

    it("should return 400 for empty address", async () => {
      const response = await request(app)
        .get("/api/eligibility/%20")
        .expect(400);

      expect(response.body.error).toBe("Invalid cosmos address format");
    });

    it("should return 200 with eligible field for valid address format", async () => {
      // uses the mock snapshot address
      const response = await request(app)
        .get("/api/eligibility/nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja")
        .expect(200);

      expect(response.body).toHaveProperty("eligible");
      // this address is in the mock snapshot
      expect(response.body.eligible).toBe(true);
    });

    it("should return eligible=false for address not in snapshot", async () => {
      // valid format but not in snapshot (derived from different private key)
      const response = await request(app)
        .get("/api/eligibility/nillion1navfnxx0ywpgtdjevkkmk2k79lvr37jtfchn3l")
        .expect(200);

      expect(response.body.eligible).toBe(false);
    });
  });

  describe("POST /api/authorize", () => {
    it("should return 400 for missing required fields", async () => {
      const response = await request(app)
        .post("/api/authorize")
        .send({})
        .expect(400);

      expect(response.body.error).toBe("Missing required fields");
    });

    it("should return 400 for missing destination", async () => {
      const response = await request(app)
        .post("/api/authorize")
        .send({
          cosmosAddress: "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja",
          signature: "test",
          pubkey: "test",
        })
        .expect(400);

      expect(response.body.error).toBe("Missing required fields");
    });

    it("should return 400 for invalid cosmos address", async () => {
      const response = await request(app)
        .post("/api/authorize")
        .send({
          cosmosAddress: "invalid",
          destination: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          signature: "test",
          pubkey: "test",
        })
        .expect(400);

      expect(response.body.error).toBe("Invalid cosmos address format");
    });

    it("should return 400 for invalid EVM destination", async () => {
      const response = await request(app)
        .post("/api/authorize")
        .send({
          cosmosAddress: "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja",
          destination: "not-an-address",
          signature: "test",
          pubkey: "test",
        })
        .expect(400);

      expect(response.body.error).toBe("Invalid EVM destination address");
    });

    it("should return 404 for non-eligible cosmos address with valid inputs", async () => {
      // valid format but not in snapshot (derived from different private key)
      const response = await request(app)
        .post("/api/authorize")
        .send({
          cosmosAddress: "nillion1navfnxx0ywpgtdjevkkmk2k79lvr37jtfchn3l",
          destination: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          signature: "dGVzdA==",
          pubkey: "dGVzdA==",
        })
        .expect(404);

      expect(response.body.error).toBe("Address not eligible for claim");
    });

    it("should return 401 for eligible address with invalid signature", async () => {
      // for eligible address, we get past eligibility check and fail at signature verification
      const response = await request(app)
        .post("/api/authorize")
        .send({
          cosmosAddress: "nillion15yk64u7zc9g9k2yr2wmzeva5qgwxps6yaj3uja",
          destination: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
          signature: "dGVzdHNpZw==",
          pubkey: "dGVzdHB1Yg==",
        })
        .expect(401);

      expect(response.body.error).toBe("Invalid signature");
    });
  });
});
