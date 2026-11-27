import {
    DEFAULT_API_PATH_PREFIX,
    DEFAULT_AUTH_HEADER_NAME,
    DEFAULT_AUTH_HEADER_PREFIX,
    DEFAULT_BASE_URL,
    DEFAULT_TIMEOUT_MS,
    normalizeApiPathPrefix,
    normalizeBaseUrl,
} from '../api/mailarchiver-client.js';

export const ALLOWED_SORTS = ['sentDate:desc', 'sentDate:asc', 'subject:asc', 'from:asc'];
export const ALLOWED_DIRECTIONS = ['', 'incoming', 'outgoing'];

export const DEFAULT_SETTINGS = {
    // Verbindung
    baseUrl: DEFAULT_BASE_URL,
    webUiUrl: '',
    apiPathPrefix: DEFAULT_API_PATH_PREFIX,
    authHeaderName: DEFAULT_AUTH_HEADER_NAME,
    authHeaderPrefix: DEFAULT_AUTH_HEADER_PREFIX,
    apiKey: '',
    timeoutSeconds: Math.round(DEFAULT_TIMEOUT_MS / 1000),

    // Darstellung & Verhalten
    displayName: 'Mail-Archiver',
    pageSize: 25,
    defaultSort: 'sentDate:desc',
    defaultDirection: '',
    autoLoadOnOpen: true,
    preferPlainText: false,
    advancedSearch: true,
    maxRefineItems: 500,

    // Antworten & Verfassen
    ownEmail: '',
    includeQuoteOnReply: true,
    replyPrefix: 'Re:',
    forwardPrefix: 'Fwd:',
};

export function sanitizeSettings(raw = {}) {
    const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    const sortVal = ALLOWED_SORTS.includes(merged.defaultSort) ? merged.defaultSort : DEFAULT_SETTINGS.defaultSort;
    const dirVal = ALLOWED_DIRECTIONS.includes(merged.defaultDirection) ? merged.defaultDirection : '';
    const timeoutSec = Math.min(120, Math.max(5, Number.parseInt(merged.timeoutSeconds ?? 15, 10) || 15));

    return {
        baseUrl: normalizeBaseUrl(merged.baseUrl),
        webUiUrl: normalizeBaseUrl(merged.webUiUrl),
        apiPathPrefix: normalizeApiPathPrefix(merged.apiPathPrefix),
        authHeaderName: String(merged.authHeaderName || DEFAULT_AUTH_HEADER_NAME).trim() || DEFAULT_AUTH_HEADER_NAME,
        authHeaderPrefix: String(merged.authHeaderPrefix ?? DEFAULT_AUTH_HEADER_PREFIX).trim(),
        apiKey: String(merged.apiKey || '').trim(),
        timeoutSeconds: timeoutSec,

        displayName: String(merged.displayName || DEFAULT_SETTINGS.displayName).trim().slice(0, 60) || DEFAULT_SETTINGS.displayName,
        pageSize: Math.min(100, Math.max(10, Number.parseInt(merged.pageSize ?? 25, 10) || 25)),
        defaultSort: sortVal,
        defaultDirection: dirVal,
        autoLoadOnOpen: merged.autoLoadOnOpen !== false,
        preferPlainText: merged.preferPlainText === true,
        advancedSearch: merged.advancedSearch !== false,
        maxRefineItems: Math.min(1000, Math.max(100, Number.parseInt(merged.maxRefineItems ?? 500, 10) || 500)),

        ownEmail: String(merged.ownEmail || '').trim(),
        includeQuoteOnReply: merged.includeQuoteOnReply !== false,
        replyPrefix: String(merged.replyPrefix || 'Re:').trim().slice(0, 12) || 'Re:',
        forwardPrefix: String(merged.forwardPrefix || 'Fwd:').trim().slice(0, 12) || 'Fwd:',
    };
}

export async function loadSettings() {
    const stored = await browser.storage.local.get(Object.keys(DEFAULT_SETTINGS));
    return sanitizeSettings(stored);
}

export async function saveSettings(partial) {
    const current = await loadSettings();
    const next = sanitizeSettings({ ...current, ...(partial || {}) });
    await browser.storage.local.set(next);
    return next;
}

export async function resetSettings() {
    const next = sanitizeSettings(DEFAULT_SETTINGS);
    await browser.storage.local.set(next);
    return next;
}

export function exportSettingsPayload(settings, { includeApiKey = false } = {}) {
    const clean = sanitizeSettings(settings);
    if (!includeApiKey) {
        clean.apiKey = '';
    }
    return {
        schema: 'mail-archiver-thunderbird-config',
        version: 2,
        exportedAt: new Date().toISOString(),
        settings: clean,
    };
}

export function parseImportedSettingsPayload(jsonText) {
    const parsed = JSON.parse(String(jsonText || ''));
    if (!parsed || typeof parsed !== 'object') {
        throw new Error('Ungültiges JSON-Format.');
    }
    const candidate = parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
    return sanitizeSettings(candidate);
}
