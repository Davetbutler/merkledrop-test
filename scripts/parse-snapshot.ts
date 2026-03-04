import {writeFileSync} from "fs";
import {createHash} from "crypto";
import {bech32} from "bech32";
import {SnapshotEntry} from "./types";

const DEFAULT_API = "https://nillion-api.polkachu.com";

// destination chain REST APIs for querying IBC bridged holders.
// trust assumption: we rely on a single RPC per chain. if the RPC returns
// manipulated data, the snapshot will be incorrect. in production, consider
// cross-checking results against a second independent RPC endpoint.
const IBC_CHAIN_APIS: Record<string, string> = {
    "osmosis-1": "https://osmosis-api.polkachu.com",
    "cosmoshub-4": "https://cosmos-rest.publicnode.com",
};
// bridge address on Cosmos Hub — not a user wallet, exclude from IBC holder queries
const IBC_BRIDGE_ADDRESSES = new Set([
    "cosmos18459fefellctc42rkvmffxr7n79zw2nsgu0kml",
]);
// osmosis LP pool module accounts — nobody can claim on behalf of a pool
const IBC_LP_POOL_ADDRESSES = new Set([
    "osmo180scutt0p6cs9ndn44yuvjwq6nmm33y4cn6peh8s5l2ns4z0qzdstvv3ew", // pool 3090
    "osmo1h7pupxkej6hxzzak4gz6v5q4cmywg5yfp7ptlgjsky9kmepd9xxqmtl3u9", // pool 2854
    "osmo1ghvnk2w8nycvdywv4acfuvsz0a9jg0a9gsueky4q7lglhxhvkfuqpdk05m", // pool 2856
]);
const DENOM = "unil";
const PAGE_LIMIT = 1000;
// 1 NIL = 1_000_000 unil
const DEFAULT_MIN_BALANCE = 1_000_000n;
const MAX_RETRIES = 10;
const BASE_DELAY_MS = 500;

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string, headers?: Record<string, string>): Promise<Response> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        let resp: Response;
        try {
            resp = await fetch(url, headers ? {headers} : undefined);
        } catch (err: any) {
            // retry transient network errors (DNS, connection reset, timeout)
            if (attempt < MAX_RETRIES - 1) {
                const delay = BASE_DELAY_MS * Math.pow(2, attempt);
                console.log(`  network error (attempt ${attempt + 1}/${MAX_RETRIES}): ${err.message ?? err}, retrying in ${delay}ms...`);
                await sleep(delay);
                continue;
            }
            throw new Error(`network error after ${MAX_RETRIES} retries: ${url}: ${err.message ?? err}`);
        }
        if (resp.status === 429) {
            const delay = BASE_DELAY_MS * Math.pow(2, attempt);
            await sleep(delay);
            continue;
        }
        return resp;
    }
    throw new Error(`rate limited after ${MAX_RETRIES} retries: ${url}`);
}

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

const VESTING_ACCOUNT_TYPES = new Set([
    "/cosmos.vesting.v1beta1.ContinuousVestingAccount",
    "/cosmos.vesting.v1beta1.DelayedVestingAccount",
    "/cosmos.vesting.v1beta1.PeriodicVestingAccount",
    "/cosmos.vesting.v1beta1.PermanentLockedAccount",
    "/cosmos.vesting.v1beta1.BaseVestingAccount",
]);

interface VestingAccountInfo {
    address: string;
    originalVesting: bigint;
}

interface AccountsResponse extends PaginatedResponse<any> {
    accounts: any[];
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

async function fetchVestingAccounts(api: string, headers?: Record<string, string>): Promise<VestingAccountInfo[]> {
    console.log("fetching vesting accounts...");
    const accounts = await fetchPaginated<any>(
        `${api}/cosmos/auth/v1beta1/accounts`,
        (json: AccountsResponse) => json.accounts,
        headers,
    );

    const vestingAccounts: VestingAccountInfo[] = [];
    for (const acct of accounts) {
        if (!VESTING_ACCOUNT_TYPES.has(acct["@type"])) continue;

        const baseVesting = acct.base_vesting_account;
        if (!baseVesting?.base_account?.address) continue;

        const address = baseVesting.base_account.address;
        let originalVesting = 0n;
        for (const coin of baseVesting.original_vesting ?? []) {
            if (coin.denom === DENOM) {
                originalVesting += BigInt(coin.amount);
            }
        }

        vestingAccounts.push({address, originalVesting});
    }

    console.log(`  ${vestingAccounts.length} vesting accounts found\n`);
    return vestingAccounts;
}

async function fetchAccountBankBalance(api: string, address: string, headers?: Record<string, string>): Promise<bigint> {
    const url = `${api}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${DENOM}`;
    const resp = await fetchWithRetry(url, headers);
    if (!resp.ok) return 0n;
    const json = await resp.json();
    const amount = json?.balance?.amount;
    if (!amount) return 0n;
    return BigInt(amount);
}

interface ModuleAccount {
    name: string;
    base_account: { address: string };
}

interface ModuleAccountsResponse {
    accounts: ModuleAccount[];
}

async function fetchModuleAccounts(api: string, headers?: Record<string, string>): Promise<Set<string>> {
    console.log("fetching module accounts...");
    const url = `${api}/cosmos/auth/v1beta1/module_accounts`;
    const resp = await fetchWithRetry(url, headers);
    if (!resp.ok) throw new Error(`failed to fetch module accounts: HTTP ${resp.status}`);
    const json: ModuleAccountsResponse = await resp.json();

    const excluded = new Set<string>();
    for (const acct of json.accounts) {
        const addr = acct.base_account?.address;
        if (addr) {
            excluded.add(addr);
            console.log(`  ${acct.name}: ${addr}`);
        }
    }
    console.log(`  ${excluded.size} module accounts\n`);
    return excluded;
}

interface IBCChannel {
    channel_id: string;
    port_id: string;
    counterparty: { channel_id: string; port_id: string };
    connection_hops: string[];
}

interface IBCChannelsResponse {
    channels: IBCChannel[];
    pagination: { next_key: string | null; total?: string };
}

export interface IBCChannelInfo {
    channelId: string;
    counterpartyChannelId: string;
    escrowAddress: string;
    chainId: string;
}

async function fetchIBCChannels(api: string, headers?: Record<string, string>): Promise<{ escrowAccounts: Set<string>; channels: IBCChannelInfo[] }> {
    console.log("fetching IBC channels...");
    const url = `${api}/ibc/core/channel/v1/channels?pagination.limit=100`;
    const resp = await fetchWithRetry(url, headers);
    if (!resp.ok) {
        console.log("  IBC not available, skipping\n");
        return {escrowAccounts: new Set(), channels: []};
    }
    const json: IBCChannelsResponse = await resp.json();

    const escrowAccounts = new Set<string>();
    const channels: IBCChannelInfo[] = [];

    for (const ch of json.channels) {
        const escrowUrl = `${api}/ibc/apps/transfer/v1/channels/${ch.channel_id}/ports/${ch.port_id}/escrow_address`;
        try {
            const escrowResp = await fetchWithRetry(escrowUrl, headers);
            if (!escrowResp.ok) continue;
            const escrowJson: any = await escrowResp.json();
            const addr = escrowJson.escrow_address;
            if (!addr) continue;

            escrowAccounts.add(addr);

            // resolve the chain ID for this connection
            let chainId = "";
            if (ch.connection_hops?.[0]) {
                const connUrl = `${api}/ibc/core/connection/v1/connections/${ch.connection_hops[0]}`;
                const connResp = await fetchWithRetry(connUrl, headers);
                if (connResp.ok) {
                    const connJson: any = await connResp.json();
                    const clientId = connJson.connection?.client_id;
                    if (clientId) {
                        const clientUrl = `${api}/ibc/core/client/v1/client_states/${clientId}`;
                        const clientResp = await fetchWithRetry(clientUrl, headers);
                        if (clientResp.ok) {
                            const clientJson: any = await clientResp.json();
                            chainId = clientJson.client_state?.chain_id || "";
                        }
                    }
                }
            }

            channels.push({
                channelId: ch.channel_id,
                counterpartyChannelId: ch.counterparty.channel_id,
                escrowAddress: addr,
                chainId,
            });
            console.log(`  ${ch.channel_id} -> ${chainId} (counterparty: ${ch.counterparty.channel_id}), escrow: ${addr}`);
        } catch {
            // skip channels where escrow lookup fails
        }
    }
    console.log(`  ${escrowAccounts.size} IBC escrow accounts, ${channels.length} channels\n`);
    return {escrowAccounts, channels};
}

export function ibcDenomHash(counterpartyChannelId: string): string {
    const path = `transfer/${counterpartyChannelId}/${DENOM}`;
    return "ibc/" + createHash("sha256").update(path).digest("hex").toUpperCase();
}

export function convertBech32Prefix(address: string, newPrefix: string): string {
    const decoded = bech32.decode(address);
    return bech32.encode(newPrefix, decoded.words);
}

async function fetchLatestHeight(api: string): Promise<string> {
    const resp = await fetchWithRetry(`${api}/cosmos/base/tendermint/v1beta1/blocks/latest`);
    if (!resp.ok) throw new Error(`failed to fetch latest height from ${api}: HTTP ${resp.status}`);
    const json: any = await resp.json();
    const height = json?.block?.header?.height;
    if (!height) throw new Error(`could not determine latest height from ${api}`);
    return height;
}

// tries path-param denom_owners, then falls back to query-param denom_owners_by_query (SDK v0.50+)
async function fetchDenomOwners(destApi: string, ibcDenom: string, headers?: Record<string, string>): Promise<DenomOwner[] | null> {
    // try the path-param variant first (widely supported)
    const testUrl = `${destApi}/cosmos/bank/v1beta1/denom_owners/${encodeURIComponent(ibcDenom)}?pagination.limit=1`;
    const testResp = await fetchWithRetry(testUrl, headers);
    if (testResp.ok) {
        const testJson: any = await testResp.json();
        if (!testJson.code && !testJson.error) {
            return fetchPaginated<DenomOwner>(
                `${destApi}/cosmos/bank/v1beta1/denom_owners/${encodeURIComponent(ibcDenom)}`,
                (json: DenomOwnersResponse) => json.denom_owners,
                headers,
            );
        }
    }

    // fallback: query-param variant (Cosmos SDK v0.50+, works on Osmosis)
    console.log(`    path-param denom_owners not supported, trying denom_owners_by_query...`);
    const queryUrl = `${destApi}/cosmos/bank/v1beta1/denom_owners_by_query?denom=${encodeURIComponent(ibcDenom)}&pagination.limit=1`;
    const queryResp = await fetchWithRetry(queryUrl, headers);
    if (!queryResp.ok) return null;
    const queryJson: any = await queryResp.json();
    if (queryJson.code || queryJson.error) return null;

    return fetchPaginated<DenomOwner>(
        `${destApi}/cosmos/bank/v1beta1/denom_owners_by_query?denom=${encodeURIComponent(ibcDenom)}`,
        (json: DenomOwnersResponse) => json.denom_owners,
        headers,
    );
}

async function fetchIBCBridgedHolders(
    channels: IBCChannelInfo[],
    bankBalances: Map<string, bigint>,
): Promise<Map<string, bigint>> {
    console.log("fetching IBC bridged holders...");
    const bridgedHolders = new Map<string, bigint>();

    // pin a single height per destination chain so all queries are consistent
    const chainHeaders = new Map<string, Record<string, string>>();

    for (const ch of channels) {
        const destApi = IBC_CHAIN_APIS[ch.chainId];
        if (!destApi) {
            console.log(`  ${ch.channelId} (${ch.chainId}): no API configured, skipping`);
            continue;
        }

        // check if this channel has meaningful escrow balance
        const escrowBalance = bankBalances.get(ch.escrowAddress) ?? 0n;
        if (escrowBalance === 0n) {
            console.log(`  ${ch.channelId} (${ch.chainId}): zero escrow, skipping`);
            continue;
        }

        // fetch and cache the height for this chain
        if (!chainHeaders.has(ch.chainId)) {
            try {
                const height = await fetchLatestHeight(destApi);
                chainHeaders.set(ch.chainId, {"x-cosmos-block-height": height});
                console.log(`  ${ch.chainId}: pinned to height ${height}`);
            } catch (err) {
                console.log(`  ${ch.chainId}: failed to fetch height, querying without pin: ${err}`);
                chainHeaders.set(ch.chainId, {});
            }
        }
        const destHeaders = chainHeaders.get(ch.chainId);

        const ibcDenom = ibcDenomHash(ch.counterpartyChannelId);
        console.log(`  ${ch.channelId} (${ch.chainId}): escrow ${escrowBalance} unil, denom ${ibcDenom.slice(0, 20)}...`);

        try {
            const owners = await fetchDenomOwners(destApi, ibcDenom, destHeaders);
            if (!owners) {
                console.log(`    ${ch.chainId} does not support denom_owners queries, skipping`);
                continue;
            }

            // sanity check: sum of holder balances should not exceed escrow
            let holderSum = 0n;
            for (const owner of owners) {
                holderSum += BigInt(owner.balance.amount);
            }
            if (holderSum > escrowBalance) {
                console.log(`    WARNING: holder sum (${holderSum}) exceeds escrow balance (${escrowBalance}) for ${ch.channelId}`);
            }

            let skippedBridge = 0;
            let skippedLP = 0;
            for (const owner of owners) {
                const amount = BigInt(owner.balance.amount);
                if (amount === 0n) continue;

                if (IBC_BRIDGE_ADDRESSES.has(owner.address)) {
                    skippedBridge++;
                    console.log(`    skipping bridge address: ${owner.address} (${amount} unil)`);
                    continue;
                }

                if (IBC_LP_POOL_ADDRESSES.has(owner.address)) {
                    skippedLP++;
                    console.log(`    skipping LP pool address: ${owner.address} (${amount} unil)`);
                    continue;
                }

                let nillionAddr: string;
                try {
                    nillionAddr = convertBech32Prefix(owner.address, "nillion");
                } catch {
                    console.log(`    skipping unconvertible address: ${owner.address}`);
                    continue;
                }

                bridgedHolders.set(nillionAddr, (bridgedHolders.get(nillionAddr) || 0n) + amount);
            }
            console.log(`    ${owners.length} holders, ${skippedBridge} bridge addresses skipped, ${skippedLP} LP pools skipped`);
        } catch (err) {
            console.log(`    failed to query ${ch.chainId}: ${err}`);
        }
    }

    console.log(`  ${bridgedHolders.size} unique bridged holders\n`);
    return bridgedHolders;
}

interface CommissionResponse {
    commission: { commission: RewardEntry[] };
}

export function valoperToAccount(valoper: string): string {
    const decoded = bech32.decode(valoper);
    return bech32.encode("nillion", decoded.words);
}

async function fetchValidatorCommissions(
    api: string,
    validators: string[],
    headers?: Record<string, string>,
): Promise<Map<string, bigint>> {
    console.log(`fetching validator commission for ${validators.length} validators...`);
    const commissions = new Map<string, bigint>();
    let skippedErrors = 0;

    for (let i = 0; i < validators.length; i++) {
        const valAddr = validators[i];
        const url = `${api}/cosmos/distribution/v1beta1/validators/${valAddr}/commission`;

        try {
            const resp = await fetchWithRetry(url, headers);
            if (!resp.ok) {
                skippedErrors++;
                continue;
            }
            const json: CommissionResponse = await resp.json();

            for (const entry of json.commission?.commission ?? []) {
                if (entry.denom !== DENOM) continue;
                const truncated = entry.amount.split(".")[0];
                const amount = BigInt(truncated);
                if (amount > 0n) {
                    const accountAddr = valoperToAccount(valAddr);
                    commissions.set(accountAddr, (commissions.get(accountAddr) || 0n) + amount);
                }
            }
        } catch {
            skippedErrors++;
        }

        if ((i + 1) % 10 === 0 || i === validators.length - 1) {
            console.log(`  processed ${i + 1}/${validators.length} validators...`);
        }
    }

    if (skippedErrors > 0) {
        console.log(`  skipped ${skippedErrors} validators due to errors`);
    }
    console.log(`  ${commissions.size} validators with pending commission\n`);
    return commissions;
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

    const [bankBalances, validators, vestingAccounts, moduleAccounts, ibcResult] = await Promise.all([
        fetchBankBalances(api, headers),
        fetchAllValidators(api, headers),
        fetchVestingAccounts(api, headers),
        fetchModuleAccounts(api, headers),
        fetchIBCChannels(api, headers),
    ]);

    const {escrowAccounts: ibcEscrowAccounts, channels: ibcChannels} = ibcResult;

    // combine all excluded addresses
    const excludedAccounts = new Set([...moduleAccounts, ...ibcEscrowAccounts]);

    const [delegations, unbonding, validatorCommissions] = await Promise.all([
        fetchDelegations(api, validators, headers),
        fetchUnbonding(api, validators, headers),
        fetchValidatorCommissions(api, validators, headers),
    ]);

    // collect unique delegator addresses for rewards query
    const delegatorAddrs = Array.from(new Set([
        ...delegations.keys(),
        ...unbonding.keys(),
    ]));
    const stakingRewards = await fetchStakingRewards(api, delegatorAddrs, headers);

    // fetch IBC bridged holders from destination chains
    const ibcBridgedHolders = await fetchIBCBridgedHolders(ibcChannels, bankBalances);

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
    for (const [addr, amount] of validatorCommissions) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }
    for (const [addr, amount] of ibcBridgedHolders) {
        totals.set(addr, (totals.get(addr) || 0n) + amount);
    }

    // cross-check vesting accounts against merged totals
    let vestingVerified = 0;
    let vestingAdded = 0;
    let vestingZeroOriginal = 0;
    let vestingZeroBalance = 0;
    for (const va of vestingAccounts) {
        if (totals.has(va.address)) {
            vestingVerified++;
            continue;
        }
        if (va.originalVesting === 0n) {
            vestingZeroOriginal++;
            continue;
        }

        // fallback: query bank balance directly
        const balance = await fetchAccountBankBalance(api, va.address, headers);
        if (balance > 0n) {
            totals.set(va.address, balance);
            vestingAdded++;
        } else {
            vestingZeroBalance++;
        }
    }
    console.log(`vesting account cross-check:`);
    console.log(`  total vesting accounts: ${vestingAccounts.length}`);
    console.log(`  already in totals: ${vestingVerified}`);
    console.log(`  zero original vesting: ${vestingZeroOriginal}`);
    console.log(`  zero bank balance: ${vestingZeroBalance}`);
    console.log(`  added via fallback: ${vestingAdded}\n`);

    // filter out module/escrow accounts and balances below minimum
    const entries: SnapshotEntry[] = [];
    let skippedExcluded = 0;
    let skippedDust = 0;
    for (const [addr, amount] of totals) {
        if (excludedAccounts.has(addr)) {
            skippedExcluded++;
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
    console.log(`  validator commission: ${validatorCommissions.size}`);
    console.log(`  IBC bridged holders: ${ibcBridgedHolders.size}`);
    console.log(`  vesting accounts: ${vestingAccounts.length} (${vestingVerified} verified, ${vestingAdded} added)`);
    console.log(`  merged unique accounts: ${totals.size}`);
    console.log(`  skipped (module/escrow accounts): ${skippedExcluded} (${moduleAccounts.size} module, ${ibcEscrowAccounts.size} IBC escrow)`);
    console.log(`  skipped (below min balance): ${skippedDust}`);
    console.log(`  final eligible accounts: ${entries.length}`);

    writeFileSync(outputPath, JSON.stringify(entries, null, 2));
    console.log(`\nwritten ${entries.length} entries to ${outputPath}`);
    console.log(`next: npx ts-node scripts/generate-merkle-tree.ts ${outputPath}`);
}

if (require.main === module) {
    main().catch((err) => {
        console.error("fatal:", err);
        process.exit(1);
    });
}
