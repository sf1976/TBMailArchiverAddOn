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
    } = {}) {
        this.baseUrl = normalizeBaseUrl(baseUrl);
        this.apiPathPrefix = normalizeApiPathPrefix(apiPathPrefix);
        this.authHeaderName = String(authHeaderName || DEFAULT_AUTH_HEADER_NAME).trim() || DEFAULT_AUTH_HEADER_NAME;
        this.authHeaderPrefix = String(authHeaderPrefix ?? DEFAULT_AUTH_HEADER_PREFIX).trim();
        this.apiKey = String(apiKey || '').trim();
        this.timeoutMs = Math.min(120000, Math.max(3000, Number.parseInt(timeoutMs || DEFAULT_TIMEOUT_MS, 10) || DEFAULT_TIMEOUT_MS));
        this._customFetch = Boolean(fetchImpl);
        this.fetchImpl = fetchImpl || globalThis.fetch.bind(globalThis);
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
                const proxied = await globalThis.browser.runtime.sendMessage({
                    type: 'MAILARCHIV_API_FETCH',
                    url,
                    method,
                    headers,
                    responseType,
                    timeoutMs: this.timeoutMs,
                });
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

    async searchMessages(params = {}, signal = undefined) {
        const useAdvancedSyntax = params.advancedSearch !== false;
        const parsed = useAdvancedSyntax ? parseSearchQuery(params.q || '') : { hasRefinement: false, apiQuery: params.q || '' };
        const requireAttachments = params.hasAttachmentsOnly === true;

        if (!parsed.hasRefinement && !requireAttachments) {
            const qs = buildSearchQueryString(params);
            const data = await this.request(this.endpoint(`/emails?${qs}`), { signal });
            return normalizeSearchResponse(data, params.page || 1, params.pageSize || 25);
        }

        // Erweiterte Suche mit -Ausschluss, "exakter Phrase", Feldfiltern oder Nur-mit-Anhang:
        // Server-Kandidaten mit bereinigter Query abrufen und lokal exakt filtern.
        const targetPage = Math.max(1, Number.parseInt(params.page || 1, 10) || 1);
        const targetPageSize = Math.min(100, Math.max(1, Number.parseInt(params.pageSize || 25, 10) || 25));
        const maxScanItems = Math.min(1000, Math.max(100, Number.parseInt(params.maxRefineItems || 500, 10) || 500));
        const batchSize = 100;
        const maxBatches = Math.ceil(maxScanItems / batchSize);

        const matched = [];
        let scannedTotal = 0;
        let serverTotal = 0;

        for (let batchPage = 1; batchPage <= maxBatches; batchPage += 1) {
            const qs = buildSearchQueryString({
                ...params,
                q: parsed.apiQuery,
                page: batchPage,
                pageSize: batchSize,
            });
            const data = await this.request(this.endpoint(`/emails?${qs}`), { signal });
            const normalized = normalizeSearchResponse(data, batchPage, batchSize);
            serverTotal = normalized.totalItems;
            scannedTotal += normalized.items.length;

            for (const item of normalized.items) {
                if (requireAttachments && !item.hasAttachments) {
                    continue;
                }
                if (matchesSearchQuery(item, parsed)) {
                    matched.push(item);
                }
            }

            if (normalized.items.length < batchSize || batchPage >= normalized.totalPages) {
                break;
            }
        }

        const totalItems = matched.length;
        const totalPages = Math.max(1, Math.ceil(totalItems / targetPageSize));
        const safePage = Math.min(targetPage, totalPages);
        const start = (safePage - 1) * targetPageSize;

        return {
            items: matched.slice(start, start + targetPageSize),
            page: safePage,
            pageSize: targetPageSize,
            totalItems,
            totalPages,
            refined: true,
            scannedTotal,
            serverTotal,
        };
    }

    async getMessage(id, signal = undefined) {
        if (!id) {
            throw new MailArchiverApiError('Keine Nachrichten-ID angegeben.', 400, 'INVALID_ID');
        }
        const data = await this.request(this.endpoint(`/emails/${encodeURIComponent(String(id))}`), { signal });
        return normalizeEmail(data?.email && typeof data.email === 'object' ? data.email : data);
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
