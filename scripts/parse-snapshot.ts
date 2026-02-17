import {writeFileSync} from "fs";
import {SnapshotEntry} from "./types";

const DEFAULT_API = "https://nillion-api.polkachu.com";
const DENOM = "unil";
const PAGE_LIMIT = 1000;
// 1 NIL = 1_000_000 unil
const DEFAULT_MIN_BALANCE = 1_000_000n;
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 200;

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string, headers?: Record<string, string>): Promise<Response> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const resp = await fetch(url, headers ? {headers} : undefined);
        if (resp.status === 429) {
            const delay = BASE_DELAY_MS * Math.pow(2, attempt);
            // rate limited
            await sleep(delay);
            continue;
        }
        return resp;
    }
    throw new Error(`rate limited after ${MAX_RETRIES} retries: ${url}`);
}

// cosmos SDK module account addresses to exclude
const MODULE_ACCOUNTS = new Set([
    "nillion1fl48vsnmsdzcv85q5d2q4z5ajdha8yu3ag29cq", // fee_collector
    "nillion1tygms3xhhs3yv487phx3dw4a95jn7t7lfqxwe3", // distribution
    "nillion10d07y265gmmuvt4z0w9aw880jnsr700jx5j0ej", // gov
    "nillion1jv65s3grqf6v6jl3dp4t6c9t9rk99cd8t7ukfg", // bonded_tokens_pool
    "nillion1tl0w0fhfm3vlg8sq8v6t8ljg4hspakfqxqjh56", // not_bonded_tokens_pool
]);

interface DenomOwner {
    address: string;
    balance: { denom: string; amount: string };
}

interface PaginatedResponse<T> {
    pagination: { next_key: string | null; total?: string };
}

interface DenomOwnersResponse extends PaginatedResponse<DenomOwner> {
    denom_owners: DenomOwner[];
}

interface Delegation {
    delegation: { delegator_address: string; validator_address: string; shares: string };
    balance: { denom: string; amount: string };
}

interface DelegationsResponse extends PaginatedResponse<Delegation> {
    delegation_responses: Delegation[];
}

interface UnbondingEntry {
    creation_height: string;
    completion_time: string;
    initial_balance: string;
    balance: string;
}

interface UnbondingDelegation {
    delegator_address: string;
    validator_address: string;
    entries: UnbondingEntry[];
}

interface UnbondingResponse extends PaginatedResponse<UnbondingDelegation> {
    unbonding_responses: UnbondingDelegation[];
}

interface Validator {
    operator_address: string;
    status: string;
}

interface ValidatorsResponse extends PaginatedResponse<Validator> {
    validators: Validator[];
}

interface RewardEntry {
    denom: string;
    amount: string; // decimal string, e.g. "123456.789000000000000000"
}

interface DelegatorRewardsResponse {
    rewards: Array<{
        validator_address: string;
        reward: RewardEntry[];
    }>;
    total: RewardEntry[];
}

async function fetchPaginated<T>(
    baseUrl: string,
    extractItems: (json: any) => T[],
    headers?: Record<string, string>,
): Promise<T[]> {
    const all: T[] = [];
    let nextKey: string | null = null;
    let page = 0;

    while (true) {
        const sep = baseUrl.includes("?") ? "&" : "?";
        let url = `${baseUrl}${sep}pagination.limit=${PAGE_LIMIT}`;
        if (nextKey) {
            url += `&pagination.key=${encodeURIComponent(nextKey)}`;
        } else if (page === 0) {
            url += `&pagination.count_total=true`;
        }

        const resp = await fetchWithRetry(url, headers);
        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}: ${url}`);
        }
        const json = await resp.json();
        const items = extractItems(json);
        all.push(...items);

        if (page === 0 && json.pagination?.total) {
            console.log(`  total: ${json.pagination.total}`);
        }

        nextKey = json.pagination?.next_key || null;
        page++;
        if (!nextKey) break;

        if (page % 10 === 0) {
            console.log(`  fetched ${all.length} so far (page ${page})...`);
        }

        await sleep(BASE_DELAY_MS);
    }

    return all;
}

async function fetchBankBalances(api: string, headers?: Record<string, string>): Promise<Map<string, bigint>> {
    console.log("fetching bank balances...");
    const owners = await fetchPaginated<DenomOwner>(
        `${api}/cosmos/bank/v1beta1/denom_owners/${DENOM}`,
        (json: DenomOwnersResponse) => json.denom_owners,
        headers,
    );

    const balances = new Map<string, bigint>();
    for (const owner of owners) {
        const amount = BigInt(owner.balance.amount);
        if (amount > 0n) {
            balances.set(owner.address, amount);
        }
    }
    console.log(`  ${balances.size} accounts with bank balance\n`);
    return balances;
}

async function fetchAllValidators(api: string, headers?: Record<string, string>): Promise<string[]> {
    console.log("fetching validators...");
    const validators: string[] = [];

    // fetch all statuses
    for (const status of ["BOND_STATUS_BONDED", "BOND_STATUS_UNBONDING", "BOND_STATUS_UNBONDED"]) {
        const vals = await fetchPaginated<Validator>(
            `${api}/cosmos/staking/v1beta1/validators?status=${status}`,
            (json: ValidatorsResponse) => json.validators,
            headers,
        );
        for (const v of vals) {
            validators.push(v.operator_address);
        }
    }

    console.log(`  ${validators.length} validators\n`);
    return validators;
}

async function fetchDelegations(api: string, validators: string[], headers?: Record<string, string>): Promise<Map<string, bigint>> {
    console.log("fetching delegations...");
    const delegations = new Map<string, bigint>();
    let totalDelegations = 0;

    for (let i = 0; i < validators.length; i++) {
        const valAddr = validators[i];
        const dels = await fetchPaginated<Delegation>(
            `${api}/cosmos/staking/v1beta1/validators/${valAddr}/delegations`,
            (json: DelegationsResponse) => json.delegation_responses,
            headers,
        );

        for (const del of dels) {
            const amount = BigInt(del.balance.amount);
            if (amount > 0n) {
                const addr = del.delegation.delegator_address;
                delegations.set(addr, (delegations.get(addr) || 0n) + amount);
            }
        }
        totalDelegations += dels.length;

        if ((i + 1) % 10 === 0 || i === validators.length - 1) {
            console.log(`  processed ${i + 1}/${validators.length} validators (${totalDelegations} delegations)...`);
        }
    }

    console.log(`  ${delegations.size} delegators\n`);
    return delegations;
}

async function fetchUnbonding(api: string, validators: string[], headers?: Record<string, string>): Promise<Map<string, bigint>> {
    console.log("fetching unbonding delegations...");
    const unbonding = new Map<string, bigint>();
    let totalUnbonding = 0;

    for (let i = 0; i < validators.length; i++) {
        const valAddr = validators[i];
        const unbonds = await fetchPaginated<UnbondingDelegation>(
            `${api}/cosmos/staking/v1beta1/validators/${valAddr}/unbonding_delegations`,
            (json: UnbondingResponse) => json.unbonding_responses,
            headers,
        );

        for (const u of unbonds) {
            let total = 0n;
            for (const entry of u.entries) {
                total += BigInt(entry.balance);
            }
            if (total > 0n) {
                unbonding.set(u.delegator_address, (unbonding.get(u.delegator_address) || 0n) + total);
            }
        }
        totalUnbonding += unbonds.length;
    }

    console.log(`  ${unbonding.size} accounts with unbonding balance\n`);
    return unbonding;
}

async function fetchStakingRewards(
    api: string,
    delegators: string[],
    headers?: Record<string, string>,
): Promise<Map<string, bigint>> {
    console.log(`fetching pending staking rewards for ${delegators.length} delegators...`);
    const rewards = new Map<string, bigint>();
    let skippedErrors = 0;

    for (let i = 0; i < delegators.length; i++) {
        const addr = delegators[i];
        const url = `${api}/cosmos/distribution/v1beta1/delegators/${addr}/rewards`;

        try {
            const resp = await fetchWithRetry(url, headers);
            if (!resp.ok) {
                // some delegators may have been slashed/removed; skip gracefully
                skippedErrors++;
                continue;
            }
            const json: DelegatorRewardsResponse = await resp.json();

            // total contains the sum across all validators for each denom
            for (const entry of json.total) {
                if (entry.denom !== DENOM) continue;
                // rewards are decimal strings (e.g. "123456.789..."); truncate to integer
                const truncated = entry.amount.split(".")[0];
                const amount = BigInt(truncated);
                if (amount > 0n) {
                    rewards.set(addr, (rewards.get(addr) || 0n) + amount);
                }
            }
        } catch {
            skippedErrors++;
        }

        if ((i + 1) % 100 === 0 || i === delegators.length - 1) {
            console.log(`  processed ${i + 1}/${delegators.length} delegators...`);
        }

        // throttle to avoid rate limits — one request per delegator
        if ((i + 1) % 50 === 0) {
            await sleep(BASE_DELAY_MS);
        }
    }

    if (skippedErrors > 0) {
        console.log(`  skipped ${skippedErrors} delegators due to errors`);
    }
    console.log(`  ${rewards.size} accounts with pending rewards\n`);
    return rewards;
}

function parseArgs(): { api: string; minBalance: bigint; height: string | null; outputPath: string } {
    let api = DEFAULT_API;
    let minBalance = DEFAULT_MIN_BALANCE;
    let height: string | null = null;
    let outputPath = "snapshot-balances.json";

    for (let i = 2; i < process.argv.length; i++) {
        const arg = process.argv[i];
        if (arg === "--api" && process.argv[i + 1]) {
            api = process.argv[++i];
        } else if (arg === "--min-balance" && process.argv[i + 1]) {
            minBalance = BigInt(process.argv[++i]);
        } else if (arg === "--height" && process.argv[i + 1]) {
            height = process.argv[++i];
        } else if (arg === "--output" && process.argv[i + 1]) {
            outputPath = process.argv[++i];
        }
    }

    return {api, minBalance, height, outputPath};
}

async function main() {
    const {api, minBalance, height, outputPath} = parseArgs();
    let effectiveHeight = height;
    if (!effectiveHeight) {
        const latestResp = await fetchWithRetry(`${api}/cosmos/base/tendermint/v1beta1/blocks/latest`);
        if (!latestResp.ok) throw new Error(`failed to fetch latest height: HTTP ${latestResp.status}`);
        const latestJson: any = await latestResp.json();
        effectiveHeight = latestJson?.block?.header?.height;
        if (!effectiveHeight) throw new Error("could not determine latest block height");
    }
    const headers: Record<string, string> = {"x-cosmos-block-height": String(effectiveHeight)};

    console.log(`using API: ${api}`);
    console.log(`height: ${effectiveHeight}`);
    console.log(`min balance: ${minBalance} unil (${Number(minBalance) / 1_000_000} NIL)\n`);

    const [bankBalances, validators] = await Promise.all([
        fetchBankBalances(api, headers),
        fetchAllValidators(api, headers),
    ]);

    const [delegations, unbonding] = await Promise.all([
        fetchDelegations(api, validators, headers),
        fetchUnbonding(api, validators, headers),
    ]);

    // collect unique delegator addresses for rewards query
    const delegatorAddrs = Array.from(new Set([
        ...delegations.keys(),
        ...unbonding.keys(),
    ]));
    const stakingRewards = await fetchStakingRewards(api, delegatorAddrs, headers);

    // merge all sources into a single map
    const totals = new Map<string, bigint>();
    for (const [addr, amount] of bankBalances) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }
    for (const [addr, amount] of delegations) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }
    for (const [addr, amount] of unbonding) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }
    for (const [addr, amount] of stakingRewards) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }

    // filter out module accounts and balances below minimum
    const entries: SnapshotEntry[] = [];
    let skippedModule = 0;
    let skippedDust = 0;
    for (const [addr, amount] of totals) {
        if (MODULE_ACCOUNTS.has(addr)) {
            skippedModule++;
            continue;
        }
        if (amount < minBalance) {
            skippedDust++;
            continue;
        }

        entries.push({
            index: entries.length,
            cosmosAddress: addr,
            amount: amount.toString(),
        });
    }

    console.log("results:");
    console.log(`  bank accounts: ${bankBalances.size}`);
    console.log(`  delegators: ${delegations.size}`);
    console.log(`  unbonding: ${unbonding.size}`);
    console.log(`  pending rewards: ${stakingRewards.size}`);
    console.log(`  merged unique accounts: ${totals.size}`);
    console.log(`  skipped (module accounts): ${skippedModule}`);
    console.log(`  skipped (below min balance): ${skippedDust}`);
    console.log(`  final eligible accounts: ${entries.length}`);

    writeFileSync(outputPath, JSON.stringify(entries, null, 2));
    console.log(`\nwritten ${entries.length} entries to ${outputPath}`);
    console.log(`next: npx ts-node scripts/generate-merkle-tree.ts ${outputPath}`);
}

main().catch((err) => {
    console.error("fatal:", err);
    process.exit(1);
});
