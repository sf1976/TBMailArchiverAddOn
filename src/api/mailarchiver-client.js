import { matchesSearchQuery, parseSearchQuery } from '../utils/search-query.js';

/**
 * Universeller Read-Only REST-API-Client für s1t5/mail-archiver
 * Unterstützt frei konfigurierbare Server-URL, API-Pfad, Auth-Header und Timeout.
 */

export const DEFAULT_BASE_URL = '';
export const DEFAULT_API_PATH_PREFIX = '/api/v1';
export const DEFAULT_AUTH_HEADER_NAME = 'Authorization';
export const DEFAULT_AUTH_HEADER_PREFIX = 'Bearer';
export const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_SEARCH_CACHE_TTL_MS = 60_000;
const DEFAULT_REFINED_CACHE_TTL_MS = 90_000;
const DEFAULT_MESSAGE_CACHE_TTL_MS = 300_000;
const REFINED_CONCURRENCY = 3;

let bridgeRequestCounter = 0;

function createAbortError() {
    if (typeof DOMException !== 'undefined') {
        return new DOMException('Abgebrochen', 'AbortError');
    }
    const err = new Error('Abgebrochen');
    err.name = 'AbortError';
    return err;
}

class TimedLruCache {
    constructor(maxEntries = 60, ttlMs = 60_000) {
        this.maxEntries = maxEntries;
        this.ttlMs = ttlMs;
        this.map = new Map();
    }

    get(key) {
        const entry = this.map.get(key);
        if (!entry) return undefined;
        if (this.ttlMs > 0 && Date.now() - entry.ts > this.ttlMs) {
            this.map.delete(key);
            return undefined;
        }
        // LRU-Refresh: ans Ende schieben
        this.map.delete(key);
        this.map.set(key, entry);
        return entry.value;
    }

    set(key, value) {
        if (this.map.has(key)) {
            this.map.delete(key);
        }
        this.map.set(key, { value, ts: Date.now() });
        while (this.map.size > this.maxEntries) {
            const oldestKey = this.map.keys().next().value;
            this.map.delete(oldestKey);
        }
    }

    clear() {
        this.map.clear();
    }
}

export class MailArchiverApiError extends Error {
    constructor(message, status = 0, code = 'API_ERROR') {
        super(message);
        this.name = 'MailArchiverApiError';
        this.status = status;
        this.code = code;
    }
}

export function normalizeBaseUrl(url) {
    const cleaned = String(url ?? '').trim().replace(/\/+$/, '');
    if (!cleaned) {
        return '';
    }
    try {
        const parsed = new URL(cleaned);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return '';
        }
        return cleaned;
    } catch (_) {
        return cleaned;
    }
}

export function normalizeApiPathPrefix(prefix) {
    const cleaned = String(prefix ?? DEFAULT_API_PATH_PREFIX).trim().replace(/\/+$/, '');
    if (!cleaned) {
        return DEFAULT_API_PATH_PREFIX;
    }
    return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

export function buildSearchQueryString(params = {}) {
    const query = new URLSearchParams();

    if (params.q && String(params.q).trim() !== '') {
        query.set('q', String(params.q).trim());
    }
    if (params.startDate) {
        query.set('from', String(params.startDate).trim());
    }
    if (params.endDate) {
        query.set('to', String(params.endDate).trim());
    }
    if (params.accountId !== undefined && params.accountId !== null && String(params.accountId).trim() !== '') {
        query.set('accountId', String(params.accountId).trim());
    }
    if (params.folder && String(params.folder).trim() !== '') {
        query.set('folder', String(params.folder).trim());
    }
    if (params.direction && ['incoming', 'outgoing'].includes(String(params.direction))) {
        query.set('direction', String(params.direction));
    }

    const page = Math.max(1, Number.parseInt(params.page || 1, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(params.pageSize || 25, 10) || 25));
    query.set('page', String(page));
    query.set('pageSize', String(pageSize));

    if (params.sortBy) {
        query.set('sortBy', String(params.sortBy));
    }
    if (params.sortOrder) {
        query.set('sortOrder', String(params.sortOrder));
    }

    return query.toString();
}

function pick(raw, ...keys) {
    for (const key of keys) {
        if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') {
            return raw[key];
        }
    }
    return undefined;
}

export function normalizeAttachment(raw) {
    if (!raw || typeof raw !== 'object') {
        return raw;
    }
    return {
        ...raw,
        id: pick(raw, 'id', 'attachmentId'),
        fileName: pick(raw, 'fileName', 'filename', 'name') || `Anhang-${pick(raw, 'id', 'attachmentId') ?? ''}`,
    };
}

/**
 * Vereinheitlicht E-Mail-Objekte der API (Feldnamen können je nach Version variieren).
 */
export function normalizeEmail(raw) {
    if (!raw || typeof raw !== 'object') {
        return raw;
    }
    const direction = pick(raw, 'direction')
        ?? (raw.isOutgoing === true ? 'outgoing' : (raw.isOutgoing === false ? 'incoming' : undefined));
    const attachments = Array.isArray(raw.attachments) ? raw.attachments.map(normalizeAttachment) : [];

    return {
        ...raw,
        id: pick(raw, 'id', 'emailId'),
        subject: pick(raw, 'subject') ?? '',
        from: pick(raw, 'from', 'fromAddress', 'sender', 'emailFrom', 'fromDisplayName') ?? '',
        to: pick(raw, 'to', 'toAddresses', 'toRecipients', 'recipients') ?? '',
        cc: pick(raw, 'cc', 'ccAddresses', 'ccRecipients') ?? '',
        sentDate: pick(raw, 'sentDate', 'sentDateTime', 'date', 'emailDate', 'internalDate'),
        receivedDate: pick(raw, 'receivedDate', 'receivedDateTime'),
        folder: pick(raw, 'folder', 'folderName', 'folderPath'),
        direction,
        hasAttachments: pick(raw, 'hasAttachments') ?? attachments.length > 0,
        textBody: pick(raw, 'textBody', 'plainTextBody', 'bodyText', 'body', 'text'),
        htmlBody: pick(raw, 'htmlBody', 'bodyHtml', 'html', 'formattedHtmlBody'),
        attachments,
    };
}

export function normalizeSearchResponse(payload, fallbackPage = 1, fallbackPageSize = 25) {
    const rawItems = Array.isArray(payload?.items)
        ? payload.items
        : (Array.isArray(payload?.emails)
            ? payload.emails
            : (Array.isArray(payload?.messages)
                ? payload.messages
                : (Array.isArray(payload?.results)
                    ? payload.results
                    : (Array.isArray(payload?.data) ? payload.data : (Array.isArray(payload) ? payload : [])))));
    const items = rawItems.map(normalizeEmail);

    const page = Number(payload?.page ?? payload?.pageNumber ?? fallbackPage) || 1;
    const pageSize = Number(payload?.pageSize ?? fallbackPageSize) || fallbackPageSize;
    const totalItems = Number(payload?.totalItems ?? payload?.totalCount ?? payload?.total ?? payload?.totalResults ?? items.length) || 0;
    const totalPages = Number(payload?.totalPages ?? Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)))) || 1;

    return {
        items,
        page,
        pageSize,
        totalItems,
        totalPages,
    };
}

export class MailArchiverClient {
    constructor({
        baseUrl = DEFAULT_BASE_URL,
        apiPathPrefix = DEFAULT_API_PATH_PREFIX,
        authHeaderName = DEFAULT_AUTH_HEADER_NAME,
        authHeaderPrefix = DEFAULT_AUTH_HEADER_PREFIX,
        apiKey = '',
        timeoutMs = DEFAULT_TIMEOUT_MS,
        fetchImpl = null,
        cacheTtlMs = DEFAULT_SEARCH_CACHE_TTL_MS,
    } = {}) {
        this.baseUrl = normalizeBaseUrl(baseUrl);
        this.apiPathPrefix = normalizeApiPathPrefix(apiPathPrefix);
        this.authHeaderName = String(authHeaderName || DEFAULT_AUTH_HEADER_NAME).trim() || DEFAULT_AUTH_HEADER_NAME;
        this.authHeaderPrefix = String(authHeaderPrefix ?? DEFAULT_AUTH_HEADER_PREFIX).trim();
        this.apiKey = String(apiKey || '').trim();
        this.timeoutMs = Math.min(120000, Math.max(3000, Number.parseInt(timeoutMs || DEFAULT_TIMEOUT_MS, 10) || DEFAULT_TIMEOUT_MS));
        this._customFetch = Boolean(fetchImpl);
        this.fetchImpl = fetchImpl || globalThis.fetch.bind(globalThis);
        this._searchCache = new TimedLruCache(80, cacheTtlMs);
        this._refinedCache = new TimedLruCache(15, Math.max(cacheTtlMs, DEFAULT_REFINED_CACHE_TTL_MS));
        this._messageCache = new TimedLruCache(60, DEFAULT_MESSAGE_CACHE_TTL_MS);
        this._inflightMessages = new Map();
    }

    clearCache() {
        this._searchCache.clear();
        this._refinedCache.clear();
        this._messageCache.clear();
        this._inflightMessages.clear();
    }

    getCachedMessage(id) {
        if (!id) return undefined;
        return this._messageCache.get(String(id));
    }

    headers(extra = {}) {
        const result = {
            Accept: 'application/json',
            ...extra,
        };
        if (this.apiKey) {
            result[this.authHeaderName] = this.authHeaderPrefix
                ? `${this.authHeaderPrefix} ${this.apiKey}`
                : this.apiKey;
        }
        return result;
    }

    endpoint(subPath) {
        const suffix = subPath.startsWith('/') ? subPath : `/${subPath}`;
        return `${this.apiPathPrefix}${suffix}`;
    }

    async request(path, options = {}) {
        if (!this.baseUrl) {
            throw new MailArchiverApiError(
                'Es ist noch keine Server-URL konfiguriert. Bitte in den Add-on-Einstellungen die Adresse deiner Mail-Archiver-Instanz eintragen.',
                400,
                'MISSING_BASE_URL'
            );
        }

        if (!this.apiKey && !options.allowUnauthenticated) {
            throw new MailArchiverApiError(
                'Es ist noch kein API-Key hinterlegt. Bitte in den Add-on-Einstellungen einen persönlichen Mail-Archiver API-Key eintragen.',
                401,
                'MISSING_API_KEY'
            );
        }

        if (options.signal?.aborted) {
            throw createAbortError();
        }

        const url = `${this.baseUrl}${path}`;
        const method = options.method || 'GET';
        const headers = this.headers(options.headers || {});
        const responseType = options.responseType || 'json';

        // In Thunderbird Extension-Seiten über background.js ausführen (zuverlässiger bei host_permissions & CORS)
        const canUseBackgroundBridge = !this._customFetch
            && typeof globalThis.browser !== 'undefined'
            && typeof globalThis.browser.runtime?.sendMessage === 'function'
            && typeof globalThis.window !== 'undefined';

        let response;
        try {
            if (canUseBackgroundBridge) {
                const requestId = `req-${Date.now()}-${++bridgeRequestCounter}`;
                const signal = options.signal;
                let onAbort = null;

                const sendPromise = globalThis.browser.runtime.sendMessage({
                    type: 'MAILARCHIV_API_FETCH',
                    requestId,
                    url,
                    method,
                    headers,
                    responseType,
                    timeoutMs: this.timeoutMs,
                });

                const proxied = signal
                    ? await new Promise((resolve, reject) => {
                        onAbort = () => {
                            globalThis.browser.runtime.sendMessage({
                                type: 'MAILARCHIV_API_ABORT',
                                requestId,
                            }).catch(() => {});
                            reject(createAbortError());
                        };
                        if (signal.aborted) {
                            onAbort();
                            return;
                        }
                        signal.addEventListener('abort', onAbort, { once: true });
                        sendPromise.then(resolve, reject);
                    }).finally(() => {
                        if (onAbort) {
                            signal.removeEventListener('abort', onAbort);
                        }
                    })
                    : await sendPromise;

                if (proxied?.aborted) {
                    throw createAbortError();
                }
                if (!proxied || proxied.networkError) {
                    throw new Error(proxied?.networkError || 'Background-Fetch fehlgeschlagen');
                }
                response = {
                    ok: Boolean(proxied.ok),
                    status: Number(proxied.status || 0),
                    json: async () => JSON.parse(proxied.text || 'null'),
                    text: async () => String(proxied.text || ''),
                    blob: async () => new Blob([new Uint8Array(proxied.bytes || [])], { type: proxied.contentType || 'application/octet-stream' }),
                };
            } else {
                response = await this.fetchImpl(url, {
                    method,
                    headers,
                    credentials: 'omit',
                    signal: options.signal,
                });
            }
        } catch (err) {
            if (err?.name === 'AbortError') {
                throw err;
            }
            throw new MailArchiverApiError(
                `Verbindung zu ${this.baseUrl} fehlgeschlagen. Bitte Netzwerk, URL und HTTPS-Zertifikat prüfen (${err?.message || 'Netzwerkfehler'}).`,
                0,
                'NETWORK_ERROR'
            );
        }

        if (response.status === 401 || response.status === 403) {
            throw new MailArchiverApiError(
                'Zugriff verweigert (HTTP ' + response.status + '). Bitte den persönlichen API-Key und den Auth-Header in den Einstellungen prüfen.',
                response.status,
                'UNAUTHORIZED'
            );
        }

        if (response.status === 404) {
            throw new MailArchiverApiError(
                `Eintrag bzw. API-Endpunkt nicht gefunden (HTTP 404: ${path.split('?')[0]}). Falls alle Abfragen 404 liefern, bitte prüfen, ob im Mail-Archiver „Api__Enabled=true“ aktiviert und der API-Pfad korrekt ist.`,
                404,
                'API_DISABLED_OR_NOT_FOUND'
            );
        }

        if (!response.ok) {
            let detail = '';
            try {
                const text = await response.text();
                detail = text ? ` – ${text.slice(0, 200)}` : '';
            } catch (_) {}
            throw new MailArchiverApiError(
                `Mail-Archiver meldete HTTP ${response.status}${detail}`,
                response.status,
                'HTTP_ERROR'
            );
        }

        if (options.responseType === 'blob') {
            return response.blob();
        }
        if (options.responseType === 'text') {
            return response.text();
        }

        return response.json();
    }

    async getHealth() {
        return this.request(this.endpoint('/health'), { allowUnauthenticated: true });
    }

    async getAccounts() {
        const data = await this.request(this.endpoint('/accounts'));
        return Array.isArray(data) ? data : (Array.isArray(data?.items) ? data.items : (Array.isArray(data?.accounts) ? data.accounts : []));
    }

    async testConnection() {
        const accounts = await this.getAccounts();
        return {
            ok: true,
            accounts,
            accountCount: accounts.length,
        };
    }

    _refinedCacheKey(params = {}) {
        return JSON.stringify({
            q: String(params.q || '').trim(),
            accountId: String(params.accountId ?? ''),
            direction: String(params.direction ?? ''),
            folder: String(params.folder ?? ''),
            startDate: String(params.startDate ?? ''),
            endDate: String(params.endDate ?? ''),
            sortBy: String(params.sortBy ?? ''),
            sortOrder: String(params.sortOrder ?? ''),
            advancedSearch: params.advancedSearch !== false,
            hasAttachmentsOnly: params.hasAttachmentsOnly === true,
        });
    }

    _sliceRefinedState(entry, targetPage, targetPageSize, { fromCache = false, scanning = false, durationMs = 0 } = {}) {
        const totalItems = entry.matched.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / targetPageSize));
        const safePage = Math.min(targetPage, totalPages);
        const start = (safePage - 1) * targetPageSize;
        const hasMoreToScan = entry.serverTotal > entry.scannedTotal && entry.lastBatchPage < entry.serverTotalPages;

        return {
            items: entry.matched.slice(start, start + targetPageSize),
            page: safePage,
            pageSize: targetPageSize,
            totalItems,
            totalPages,
            refined: true,
            scannedTotal: entry.scannedTotal,
            serverTotal: entry.serverTotal,
            hasMoreToScan,
            scanning,
            fromCache,
            durationMs,
        };
    }

    async searchMessages(params = {}, signal = undefined, options = {}) {
        const startedAt = Date.now();
        const useAdvancedSyntax = params.advancedSearch !== false;
        const parsed = useAdvancedSyntax ? parseSearchQuery(params.q || '') : { hasRefinement: false, apiQuery: params.q || '' };
        const requireAttachments = params.hasAttachmentsOnly === true;
        const forceRefresh = options?.forceRefresh === true;
        const expandScan = options?.expandScan === true;
        const onProgress = typeof options?.onProgress === 'function' ? options.onProgress : null;

        if (!parsed.hasRefinement && !requireAttachments) {
            const qs = buildSearchQueryString(params);
            if (!forceRefresh) {
                const cached = this._searchCache.get(qs);
                if (cached) {
                    return { ...cached, fromCache: true, durationMs: 0 };
                }
            }
            const data = await this.request(this.endpoint(`/emails?${qs}`), { signal });
            const normalized = normalizeSearchResponse(data, params.page || 1, params.pageSize || 25);
            this._searchCache.set(qs, normalized);
            return { ...normalized, fromCache: false, durationMs: Date.now() - startedAt };
        }

        // Erweiterte Suche mit -Ausschluss, "exakter Phrase", Feldfiltern oder Nur-mit-Anhang:
        // Server-Kandidaten mit bereinigter Query abrufen, cachen und mit Parallelität + Progress filtern.
        const targetPage = Math.max(1, Number.parseInt(params.page || 1, 10) || 1);
        const targetPageSize = Math.min(100, Math.max(1, Number.parseInt(params.pageSize || 25, 10) || 25));
        const maxScanItems = Math.min(2000, Math.max(100, Number.parseInt(params.maxRefineItems || 500, 10) || 500));
        const batchSize = 100;
        const windowBatches = Math.max(1, Math.ceil(maxScanItems / batchSize));
        const cacheKey = this._refinedCacheKey(params);

        let state = !forceRefresh ? this._refinedCache.get(cacheKey) : undefined;

        // Sofortiger Cache-Treffer beim Blättern (Seite 1 -> 2 -> 3 ...) ohne erneutes Scannen
        if (state && !expandScan) {
            return this._sliceRefinedState(state, targetPage, targetPageSize, {
                fromCache: true,
                scanning: false,
                durationMs: 0,
            });
        }

        const startBatchPage = state && expandScan ? state.lastBatchPage + 1 : 1;
        if (!state || !expandScan) {
            state = {
                matched: [],
                scannedTotal: 0,
                serverTotal: 0,
                serverTotalPages: 1,
                lastBatchPage: 0,
            };
        }

        const filterItems = (items) => {
            const out = [];
            for (const item of items) {
                if (requireAttachments && !item.hasAttachments) {
                    continue;
                }
                if (matchesSearchQuery(item, parsed)) {
                    out.push(item);
                }
            }
            return out;
        };

        const fetchBatch = async (batchPage) => {
            const qs = buildSearchQueryString({
                ...params,
                q: parsed.apiQuery,
                page: batchPage,
                pageSize: batchSize,
            });
            const data = await this.request(this.endpoint(`/emails?${qs}`), { signal });
            return normalizeSearchResponse(data, batchPage, batchSize);
        };

        // 1. Ersten Batch dieses Scan-Fensters laden -> sofort erste Ergebnisse & serverTotal liefern!
        const firstBatch = await fetchBatch(startBatchPage);
        state.serverTotal = firstBatch.totalItems;
        state.serverTotalPages = Math.max(1, firstBatch.totalPages);
        state.scannedTotal += firstBatch.items.length;
        state.lastBatchPage = startBatchPage;
        state.matched.push(...filterItems(firstBatch.items));

        const endBatchPage = Math.min(startBatchPage + windowBatches - 1, state.serverTotalPages);
        const hasMoreInWindow = firstBatch.items.length >= batchSize && startBatchPage < endBatchPage;

        if (onProgress && hasMoreInWindow) {
            onProgress(this._sliceRefinedState(state, targetPage, targetPageSize, {
                fromCache: false,
                scanning: true,
                durationMs: Date.now() - startedAt,
            }));
        }

        // 2. Verbleibende Batches im Fenster parallel (Concurrency 3) laden und in Reihenfolge anfügen
        if (hasMoreInWindow) {
            const remainingPages = [];
            for (let p = startBatchPage + 1; p <= endBatchPage; p += 1) {
                remainingPages.push(p);
            }

            const batchResults = new Map();
            let nextEmitPage = startBatchPage + 1;
            let cursor = 0;

            const flushOrdered = () => {
                let flushed = false;
                while (batchResults.has(nextEmitPage)) {
                    const batch = batchResults.get(nextEmitPage);
                    batchResults.delete(nextEmitPage);
                    state.scannedTotal += batch.items.length;
                    state.lastBatchPage = nextEmitPage;
                    state.matched.push(...filterItems(batch.items));
                    nextEmitPage += 1;
                    flushed = true;
                }
                if (flushed && onProgress && nextEmitPage <= endBatchPage) {
                    onProgress(this._sliceRefinedState(state, targetPage, targetPageSize, {
                        fromCache: false,
                        scanning: true,
                        durationMs: Date.now() - startedAt,
                    }));
                }
            };

            const workerCount = Math.min(REFINED_CONCURRENCY, remainingPages.length);
            const workers = Array.from({ length: workerCount }, async () => {
                while (cursor < remainingPages.length) {
                    if (signal?.aborted) {
                        throw createAbortError();
                    }
                    const pageNum = remainingPages[cursor];
                    cursor += 1;
                    const batch = await fetchBatch(pageNum);
                    batchResults.set(pageNum, batch);
                    flushOrdered();
                }
            });

            await Promise.all(workers);
            flushOrdered();
        }

        this._refinedCache.set(cacheKey, state);

        return this._sliceRefinedState(state, targetPage, targetPageSize, {
            fromCache: false,
            scanning: false,
            durationMs: Date.now() - startedAt,
        });
    }

    async prefetchSearchPage(params = {}, signal = undefined) {
        const useAdvancedSyntax = params.advancedSearch !== false;
        const parsed = useAdvancedSyntax ? parseSearchQuery(params.q || '') : { hasRefinement: false };
        if (parsed.hasRefinement || params.hasAttachmentsOnly === true) {
            return;
        }
        const qs = buildSearchQueryString(params);
        if (this._searchCache.get(qs)) {
            return;
        }
        try {
            const data = await this.request(this.endpoint(`/emails?${qs}`), { signal });
            const normalized = normalizeSearchResponse(data, params.page || 1, params.pageSize || 25);
            this._searchCache.set(qs, normalized);
        } catch (_) {
            // Prefetch-Fehler still ignorieren
        }
    }

    async getMessage(id, signal = undefined, { forceRefresh = false } = {}) {
        if (!id) {
            throw new MailArchiverApiError('Keine Nachrichten-ID angegeben.', 400, 'INVALID_ID');
        }
        const key = String(id);
        if (!forceRefresh) {
            const cached = this._messageCache.get(key);
            if (cached) {
                return cached;
            }
            if (this._inflightMessages.has(key)) {
                return this._inflightMessages.get(key);
            }
        }

        const promise = (async () => {
            const data = await this.request(this.endpoint(`/emails/${encodeURIComponent(key)}`), { signal });
            const normalized = normalizeEmail(data?.email && typeof data.email === 'object' ? data.email : data);
            this._messageCache.set(key, normalized);
            return normalized;
        })();

        this._inflightMessages.set(key, promise);
        try {
            return await promise;
        } finally {
            if (this._inflightMessages.get(key) === promise) {
                this._inflightMessages.delete(key);
            }
        }
    }

    prefetchMessage(id) {
        if (!id) return;
        const key = String(id);
        if (this._messageCache.get(key) || this._inflightMessages.has(key)) {
            return;
        }
        this.getMessage(key).catch(() => {});
    }

    async downloadAttachmentBlob(messageId, attachmentId) {
        return this.request(
            this.endpoint(`/emails/${encodeURIComponent(String(messageId))}/attachments/${encodeURIComponent(String(attachmentId))}`),
            { responseType: 'blob', headers: { Accept: '*/*' } }
        );
    }

    async downloadEmlBlob(messageId) {
        const base = this.endpoint(`/emails/${encodeURIComponent(String(messageId))}`);
        const opts = { responseType: 'blob', headers: { Accept: 'message/rfc822, */*' } };
        try {
            return await this.request(`${base}/eml`, opts);
        } catch (err) {
            if (err instanceof MailArchiverApiError && err.status === 404) {
                return this.request(`${base}/raw`, opts);
            }
            throw err;
        }
    }
}
