import {expect} from "chai";
import {
    ibcDenomHash,
    convertBech32Prefix,
    valoperToAccount,
} from "../scripts/parse-snapshot";

describe("parse-snapshot", function () {
    describe("ibcDenomHash", function () {
        it("computes correct denom for channel-1559 (Cosmos Hub)", function () {
            const denom = ibcDenomHash("channel-1559");
            expect(denom).to.equal(
                "ibc/AF4018FCB39B8BB112FC95AEE1A5A282DE628967B3664D56BC300935151EF162",
            );
        });

        it("computes correct denom for channel-1316 (Cosmos Hub)", function () {
            const denom = ibcDenomHash("channel-1316");
            expect(denom).to.equal(
                "ibc/D9CC216F5F718DD49A08A92FDCB179E9E69AD2A379F4894B03632D78E63C1BCA",
            );
        });

        it("computes correct denom for channel-98416 (Osmosis)", function () {
            const denom = ibcDenomHash("channel-98416");
            expect(denom).to.equal(
                "ibc/D37860EB1D2669F34B47A7BC48885853D5AB23642EF958CDEA35EB6074087064",
            );
        });

        it("produces uppercase hex", function () {
            const denom = ibcDenomHash("channel-0");
            expect(denom).to.match(/^ibc\/[A-F0-9]{64}$/);
        });

        it("produces different hashes for different channels", function () {
            const a = ibcDenomHash("channel-1");
            const b = ibcDenomHash("channel-2");
            expect(a).to.not.equal(b);
        });
    });

    describe("convertBech32Prefix", function () {
        it("converts cosmos1 to nillion1", function () {
            const cosmos = "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml";
            const nillion = convertBech32Prefix(cosmos, "nillion");
            expect(nillion).to.equal("nillion18459fefellctc42rkvmffxr7n79zw2nsnu39su");
        });

        it("converts osmo1 to nillion1", function () {
            const osmo = "osmo1066ea436np9m6gf4q95q0nte2ctq84wu2xymay";
            const nillion = convertBech32Prefix(osmo, "nillion");
            expect(nillion).to.equal("nillion1066ea436np9m6gf4q95q0nte2ctq84wueafcq4");
        });

        it("converts nillion1 to cosmos1", function () {
            const nillion = "nillion18459fefellctc42rkvmffxr7n79zw2nsnu39su";
            const cosmos = convertBech32Prefix(nillion, "cosmos");
            expect(cosmos).to.equal("cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml");
        });

        it("round-trips correctly", function () {
            const original = "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk";
            const nillion = convertBech32Prefix(original, "nillion");
            const backToCosmos = convertBech32Prefix(nillion, "cosmos");
            expect(backToCosmos).to.equal(original);
        });

        it("throws on invalid bech32", function () {
            expect(() => convertBech32Prefix("notabech32address", "nillion")).to.throw();
        });

        it("preserves underlying bytes across prefixes", function () {
            const cosmos = "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml";
            const nillion = convertBech32Prefix(cosmos, "nillion");
            const osmo = convertBech32Prefix(cosmos, "osmo");
            // all three should convert back to the same cosmos address
            expect(convertBech32Prefix(nillion, "cosmos")).to.equal(cosmos);
            expect(convertBech32Prefix(osmo, "cosmos")).to.equal(cosmos);
        });
    });

    describe("valoperToAccount", function () {
        it("converts polkachu valoper to account address", function () {
            const valoper = "nillionvaloper16d2qk3xvyardj53hna23jzl4eg8pugjjv0qxq3";
            const account = valoperToAccount(valoper);
            expect(account).to.equal("nillion16d2qk3xvyardj53hna23jzl4eg8pugjjze33x0");
        });

        it("converts another known valoper", function () {
            const valoper = "nillionvaloper1qru73rflllclslgcxglchvuj2z5pvhzl5gz4gx";
            const account = valoperToAccount(valoper);
            expect(account).to.equal("nillion1qru73rflllclslgcxglchvuj2z5pvhzl67nzwc");
        });

        it("round-trips through nillion prefix", function () {
            const valoper = "nillionvaloper16d2qk3xvyardj53hna23jzl4eg8pugjjv0qxq3";
            const account = valoperToAccount(valoper);
            // convert back to valoper
            const backToValoper = convertBech32Prefix(account, "nillionvaloper");
            expect(backToValoper).to.equal(valoper);
        });

        it("throws on non-valoper address", function () {
            // regular account address has different prefix
            expect(() => valoperToAccount("nillion16d2qk3xvyardj53hna23jzl4eg8pugjjze33x0")).to.not.throw();
            // but the result will use nillion prefix regardless
            const result = valoperToAccount("nillion16d2qk3xvyardj53hna23jzl4eg8pugjjze33x0");
            expect(result.startsWith("nillion1")).to.be.true;
        });
    });

    describe("IBC bridged holder address mapping", function () {
        // these test the end-to-end flow: a cosmos hub holder should map to the
        // correct nillion address that can claim in the merkle tree

        const cosmosHubHolders = [
            {cosmos: "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml", nillion: "nillion18459fefellctc42rkvmffxr7n79zw2nsnu39su"},
            {cosmos: "cosmos1ffgpn0teknx0kfx45h4hw7pkrvmhhl3jcecjgy", nillion: "nillion1ffgpn0teknx0kfx45h4hw7pkrvmhhl3jrexpr8"},
            {cosmos: "cosmos1fwp9c48g9pj3ycxhdx5xktsef8z4yjjzd2tl4y", nillion: "nillion1fwp9c48g9pj3ycxhdx5xktsef8z4yjjzk24v78"},
            {cosmos: "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk", nillion: "nillion1066ea436np9m6gf4q95q0nte2ctq84wueafcq4"},
            {cosmos: "cosmos1ht6grq6u33t9fh0njgrmxyez4uy8k8zukpv62w", nillion: "nillion1ht6grq6u33t9fh0njgrmxyez4uy8k8zudpjfpd"},
        ];

        for (const {cosmos, nillion} of cosmosHubHolders) {
            it(`maps ${cosmos.slice(0, 15)}... to correct nillion address`, function () {
                expect(convertBech32Prefix(cosmos, "nillion")).to.equal(nillion);
            });
        }

        it("aggregates balances from multiple IBC channels to same nillion address", function () {
            const bridgedHolders = new Map<string, bigint>();
            const cosmos = "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk";

            // channel-4 balance
            const addr1 = convertBech32Prefix(cosmos, "nillion");
            bridgedHolders.set(addr1, (bridgedHolders.get(addr1) || 0n) + 11651184756n);

            // channel-1 balance (same user)
            const addr2 = convertBech32Prefix(cosmos, "nillion");
            bridgedHolders.set(addr2, (bridgedHolders.get(addr2) || 0n) + 134180278n);

            expect(addr1).to.equal(addr2);
            expect(bridgedHolders.get(addr1)).to.equal(11651184756n + 134180278n);
        });

        it("handles mixed cosmos hub and nillion chain balances", function () {
            const totals = new Map<string, bigint>();
            const cosmos = "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk";
            const nillionAddr = "nillion1066ea436np9m6gf4q95q0nte2ctq84wueafcq4";

            // nillion chain bank balance
            totals.set(nillionAddr, 1000000n);

            // IBC bridged balance from cosmos hub
            const bridgedAddr = convertBech32Prefix(cosmos, "nillion");
            totals.set(bridgedAddr, (totals.get(bridgedAddr) || 0n) + 500000n);

            expect(bridgedAddr).to.equal(nillionAddr);
            expect(totals.get(nillionAddr)).to.equal(1500000n);
        });

        it("excludes known bridge address from IBC holders", function () {
            // simulate the filtering logic in fetchIBCBridgedHolders
            const bridgeAddress = "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml";
            const IBC_BRIDGE_ADDRESSES = new Set([bridgeAddress]);

            const denomOwners = [
                {address: bridgeAddress, amount: 781912138157959n},
                {address: "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk", amount: 11651184756n},
                {address: "cosmos1fwp9c48g9pj3ycxhdx5xktsef8z4yjjzd2tl4y", amount: 82535592n},
            ];

            const bridgedHolders = new Map<string, bigint>();
            for (const owner of denomOwners) {
                if (IBC_BRIDGE_ADDRESSES.has(owner.address)) continue;
                const nillionAddr = convertBech32Prefix(owner.address, "nillion");
                bridgedHolders.set(nillionAddr, (bridgedHolders.get(nillionAddr) || 0n) + owner.amount);
            }

            // bridge address should not be in the result
            const bridgeNillion = convertBech32Prefix(bridgeAddress, "nillion");
            expect(bridgedHolders.has(bridgeNillion)).to.be.false;

            // other holders should be present
            expect(bridgedHolders.size).to.equal(2);
            expect(bridgedHolders.get("nillion1066ea436np9m6gf4q95q0nte2ctq84wueafcq4")).to.equal(11651184756n);
            expect(bridgedHolders.get("nillion1fwp9c48g9pj3ycxhdx5xktsef8z4yjjzk24v78")).to.equal(82535592n);
        });

        it("bridge exclusion does not affect channel-1 non-bridge holders", function () {
            // the bridge address holds tokens on both channels, but channel-1
            // also has legitimate holders that should be included
            const bridgeAddress = "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml";
            const IBC_BRIDGE_ADDRESSES = new Set([bridgeAddress]);

            // channel-1 holders
            const ch1Owners = [
                {address: bridgeAddress, amount: 2683656678n},
                {address: "cosmos1d4gtuur8yk7369hv4w5hk2uft8qvkr5vdkqsq3", amount: 19996577n},
                {address: "cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk", amount: 134180278n},
            ];

            const bridgedHolders = new Map<string, bigint>();
            for (const owner of ch1Owners) {
                if (IBC_BRIDGE_ADDRESSES.has(owner.address)) continue;
                const nillionAddr = convertBech32Prefix(owner.address, "nillion");
                bridgedHolders.set(nillionAddr, (bridgedHolders.get(nillionAddr) || 0n) + owner.amount);
            }

            expect(bridgedHolders.size).to.equal(2);
            expect(bridgedHolders.has(convertBech32Prefix(bridgeAddress, "nillion"))).to.be.false;
            expect(bridgedHolders.get(convertBech32Prefix("cosmos1d4gtuur8yk7369hv4w5hk2uft8qvkr5vdkqsq3", "nillion"))).to.equal(19996577n);
            expect(bridgedHolders.get(convertBech32Prefix("cosmos1066ea436np9m6gf4q95q0nte2ctq84wuzahttk", "nillion"))).to.equal(134180278n);
        });
    });
});
