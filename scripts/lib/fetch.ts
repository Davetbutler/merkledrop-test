export const DEFAULT_API = "https://nillion-api.polkachu.com";
export const DENOM = "unil";
export const PAGE_LIMIT = 1000;
export const MAX_RETRIES = 10;
export const BASE_DELAY_MS = 500;

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithRetry(url: string, headers?: Record<string, string>): Promise<Response> {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        let resp: Response;
        try {
            resp = await fetch(url, headers ? {headers} : undefined);
        } catch (err: any) {
            if (attempt < MAX_RETRIES - 1) {
                const delay = BASE_DELAY_MS * Math.pow(2, attempt);
                console.log(`  network error (attempt ${attempt + 1}/${MAX_RETRIES}): ${err.message ?? err}, retrying in ${delay}ms...`);
                await sleep(delay);
                continue;
            }
            throw new Error(`network error after ${MAX_RETRIES} retries: ${url}: ${err.message ?? err}`);
        }
        if (resp.status === 429 || (resp.status >= 500 && resp.status !== 501)) {
            const delay = BASE_DELAY_MS * Math.pow(2, attempt);
            if (attempt < MAX_RETRIES - 1) {
                await sleep(delay);
                continue;
            }
        }
        return resp;
    }
    throw new Error(`failed after ${MAX_RETRIES} retries: ${url}`);
}

export async function fetchPaginated<T>(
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

        if (page % 5 === 0) {
            console.log(`    fetched ${all.length} so far (page ${page})...`);
        }

        await sleep(BASE_DELAY_MS);
    }

    return all;
}
