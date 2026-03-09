import {readFileSync, writeFileSync} from "fs";
import {Snapshot, SnapshotEntry} from "./types";
import {DEFAULT_API, DENOM, BASE_DELAY_MS, sleep, fetchWithRetry} from "./lib/fetch";

const DEFAULT_MIN_BALANCE = 1_000_000n; // 1 NIL
const TX_PAGE_LIMIT = 100; // cosmos tx search caps at 100 per page

interface TxResponse {
    code: number;
    txhash: string;
}

interface TxSearchResult {
    tx_responses: TxResponse[];
    txs: any[];
    pagination: {total: string};
    total: string;
}

interface MsgTransfer {
    "@type": string;
    sender: string;
    token: {denom: string; amount: string};
}

function parseArgs(): {snapshotPath: string; api: string; minBalance: bigint} {
    let snapshotPath: string | null = null;
    let api = DEFAULT_API;
    let minBalance = DEFAULT_MIN_BALANCE;

    for (let i = 2; i < process.argv.length; i++) {
        const arg = process.argv[i];
        if (arg === "--api" && process.argv[i + 1]) {
            api = process.argv[++i];
        } else if (arg === "--min-balance" && process.argv[i + 1]) {
            minBalance = BigInt(process.argv[++i]);
        } else if (!arg.startsWith("--")) {
            snapshotPath = arg;
        }
    }

    if (!snapshotPath) {
        console.error("Usage: npx ts-node scripts/adjust-ibc-outflows.ts <snapshot.json> [--api <url>] [--min-balance <unil>]");
        process.exit(1);
    }

    return {snapshotPath, api, minBalance};
}

function loadSnapshot(path: string): Snapshot {
    const raw = JSON.parse(readFileSync(path, "utf-8"));
    if (Array.isArray(raw)) {
        throw new Error("snapshot file is in legacy array format (no height field). re-run parse-snapshot.ts first.");
    }
    if (!raw.height || !Array.isArray(raw.entries)) {
        throw new Error("invalid snapshot format: expected { height, entries[] }");
    }
    return raw as Snapshot;
}

// fetches all outbound IBC MsgTransfer txs from startHeight to latest.
// returns a map of sender address → total outbound unil.
async function fetchOutboundIBCTransfers(api: string, startHeight: string): Promise<Map<string, bigint>> {
    const outflows = new Map<string, bigint>();
    const minHeight = (BigInt(startHeight) + 1n).toString();

    console.log(`querying outbound IBC transfers from height ${minHeight}...`);

    // cosmos tx search uses 1-based page numbering
    let page = 1;
    let totalTxs = 0;
    let fetched = 0;

    while (true) {
        const query = encodeURIComponent(`tx.height>=${minHeight} AND message.action='/ibc.applications.transfer.v1.MsgTransfer'`);
        const url = `${api}/cosmos/tx/v1beta1/txs?query=${query}&pagination.limit=${TX_PAGE_LIMIT}&page=${page}&order_by=ORDER_BY_ASC`;

        const resp = await fetchWithRetry(url);
        if (!resp.ok) {
            throw new Error(`failed to query txs: HTTP ${resp.status}`);
        }
        const result: TxSearchResult = await resp.json();

        if (page === 1) {
            totalTxs = parseInt(result.total || result.pagination?.total || "0", 10);
            console.log(`  total matching txs: ${totalTxs}`);
            if (totalTxs === 0) break;
        }

        for (let i = 0; i < result.tx_responses.length; i++) {
            const txResp = result.tx_responses[i];
            if (txResp.code !== 0) continue;

            const tx = result.txs[i];
            const messages: MsgTransfer[] = tx?.body?.messages ?? [];

            for (const msg of messages) {
                if (msg["@type"] !== "/ibc.applications.transfer.v1.MsgTransfer") continue;
                if (msg.token?.denom !== DENOM) continue;

                const amount = BigInt(msg.token.amount);
                if (amount > 0n) {
                    outflows.set(msg.sender, (outflows.get(msg.sender) || 0n) + amount);
                }
            }
        }

        fetched += result.tx_responses.length;
        if (fetched >= totalTxs) break;

        page++;
        if (page % 5 === 0) {
            console.log(`  fetched ${fetched}/${totalTxs} txs (page ${page})...`);
        }
        await sleep(BASE_DELAY_MS);
    }

    console.log(`  ${outflows.size} unique senders with outbound IBC transfers\n`);
    return outflows;
}

async function main() {
    const {snapshotPath, api, minBalance} = parseArgs();
    const snapshot = loadSnapshot(snapshotPath);

    if (snapshot.outflowsAdjusted) {
        console.log("snapshot already has outflows adjusted, skipping.");
        return;
    }

    console.log(`snapshot height: ${snapshot.height}`);
    console.log(`entries: ${snapshot.entries.length}`);
    console.log(`api: ${api}`);
    console.log(`min balance: ${minBalance} unil (${Number(minBalance) / 1_000_000} NIL)\n`);

    const outflows = await fetchOutboundIBCTransfers(api, snapshot.height);
    if (outflows.size === 0) {
        console.log("no outbound IBC transfers found after snapshot height, nothing to adjust.");
        return;
    }

    let addressesAdjusted = 0;
    let entriesRemoved = 0;
    let totalDeducted = 0n;
    const adjusted: SnapshotEntry[] = [];

    for (const entry of snapshot.entries) {
        const outflow = outflows.get(entry.cosmosAddress);
        if (!outflow) {
            adjusted.push({...entry, index: adjusted.length});
            continue;
        }

        const original = BigInt(entry.amount);
        const remaining = original - outflow;
        totalDeducted += outflow > original ? original : outflow;
        addressesAdjusted++;

        if (remaining < minBalance) {
            entriesRemoved++;
            console.log(`  removed: ${entry.cosmosAddress} (balance ${original} - outflow ${outflow} = ${remaining})`);
            continue;
        }

        console.log(`  adjusted: ${entry.cosmosAddress} (${original} → ${remaining}, deducted ${outflow})`);
        adjusted.push({
            index: adjusted.length,
            cosmosAddress: entry.cosmosAddress,
            amount: remaining.toString(),
        });
    }

    // check for outflows from addresses not in the snapshot
    const snapshotAddrs = new Set(snapshot.entries.map((e) => e.cosmosAddress));
    let outsideSnapshot = 0;
    for (const [addr] of outflows) {
        if (!snapshotAddrs.has(addr)) {
            outsideSnapshot++;
        }
    }

    console.log("\n--- summary ---");
    console.log(`  addresses with outbound IBC: ${outflows.size}`);
    console.log(`  addresses adjusted in snapshot: ${addressesAdjusted}`);
    console.log(`  addresses not in snapshot: ${outsideSnapshot}`);
    console.log(`  entries removed (below min balance): ${entriesRemoved}`);
    console.log(`  total deducted: ${totalDeducted} unil (${Number(totalDeducted) / 1_000_000} NIL)`);
    console.log(`  entries: ${snapshot.entries.length} → ${adjusted.length}`);

    writeFileSync(snapshotPath, JSON.stringify({height: snapshot.height, entries: adjusted, outflowsAdjusted: true}, null, 2));
    console.log(`\nupdated ${snapshotPath}`);
}

if (require.main === module) {
    main().catch((err) => {
        console.error("fatal:", err);
        process.exit(1);
    });
}
