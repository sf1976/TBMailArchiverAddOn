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
export const ALLOWED_THEMES = ['system', 'light', 'dark'];
export const ALLOWED_LANGUAGES = ['auto', 'de', 'en'];

export function sanitizeProfile(raw = {}, fallbackIndex = 1) {
    const id = String(raw?.id || `profile-${fallbackIndex}`).trim() || `profile-${fallbackIndex}`;
    const name = String(raw?.name || raw?.displayName || `Archiv ${fallbackIndex}`).trim().slice(0, 60) || `Archiv ${fallbackIndex}`;
    return {
        id,
        name,
        baseUrl: normalizeBaseUrl(raw?.baseUrl),
        webUiUrl: normalizeBaseUrl(raw?.webUiUrl),
        apiPathPrefix: normalizeApiPathPrefix(raw?.apiPathPrefix),
        authHeaderName: String(raw?.authHeaderName || DEFAULT_AUTH_HEADER_NAME).trim() || DEFAULT_AUTH_HEADER_NAME,
        authHeaderPrefix: String(raw?.authHeaderPrefix ?? DEFAULT_AUTH_HEADER_PREFIX).trim(),
        apiKey: String(raw?.apiKey || '').trim(),
    };
}

export const DEFAULT_SETTINGS = {
    // Aktive Verbindungsdaten (synchron zum aktiven Profil)
    baseUrl: DEFAULT_BASE_URL,
    webUiUrl: '',
    apiPathPrefix: DEFAULT_API_PATH_PREFIX,
    authHeaderName: DEFAULT_AUTH_HEADER_NAME,
    authHeaderPrefix: DEFAULT_AUTH_HEADER_PREFIX,
    apiKey: '',
    timeoutSeconds: Math.round(DEFAULT_TIMEOUT_MS / 1000),

    // Mehrere Archiv-Profile
    profiles: [],
    activeProfileId: 'default',

    // Darstellung, Sprache & Verhalten
    displayName: 'Mail-Archiver',
    theme: 'system',
    darkMailPreview: true,
    language: 'auto',
    pageSize: 25,
    defaultSort: 'sentDate:desc',
    defaultDirection: '',
    autoLoadOnOpen: true,
    preferPlainText: false,
    advancedSearch: true,
    maxRefineItems: 500,
    highlightSearchTerms: true,

    // Antworten & Verfassen
    ownEmail: '',
    includeQuoteOnReply: true,
    forwardWithAttachments: true,
    replyPrefix: 'Re:',
    forwardPrefix: 'Fwd:',
};

export function sanitizeSettings(raw = {}) {
    const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
    const sortVal = ALLOWED_SORTS.includes(merged.defaultSort) ? merged.defaultSort : DEFAULT_SETTINGS.defaultSort;
    const dirVal = ALLOWED_DIRECTIONS.includes(merged.defaultDirection) ? merged.defaultDirection : '';
    const themeVal = ALLOWED_THEMES.includes(merged.theme) ? merged.theme : 'system';
    const langVal = ALLOWED_LANGUAGES.includes(merged.language) ? merged.language : 'auto';
    const timeoutSec = Math.min(120, Math.max(5, Number.parseInt(merged.timeoutSeconds ?? 15, 10) || 15));

    const displayName = String(merged.displayName || DEFAULT_SETTINGS.displayName).trim().slice(0, 60) || DEFAULT_SETTINGS.displayName;

    let profiles = Array.isArray(merged.profiles) && merged.profiles.length > 0
        ? merged.profiles.map((p, idx) => sanitizeProfile(p, idx + 1))
        : [sanitizeProfile({
            id: 'default',
            name: displayName,
            baseUrl: merged.baseUrl,
            webUiUrl: merged.webUiUrl,
            apiPathPrefix: merged.apiPathPrefix,
            authHeaderName: merged.authHeaderName,
            authHeaderPrefix: merged.authHeaderPrefix,
            apiKey: merged.apiKey,
        }, 1)];

    // Eindeutige Profil-IDs garantieren
    const seenIds = new Set();
    profiles = profiles.filter((p) => {
        if (seenIds.has(p.id)) return false;
        seenIds.add(p.id);
        return true;
    });

    const activeProfile = profiles.find((p) => p.id === merged.activeProfileId) || profiles[0];

    return {
        baseUrl: activeProfile.baseUrl,
        webUiUrl: activeProfile.webUiUrl,
        apiPathPrefix: activeProfile.apiPathPrefix,
        authHeaderName: activeProfile.authHeaderName,
        authHeaderPrefix: activeProfile.authHeaderPrefix,
        apiKey: activeProfile.apiKey,
        timeoutSeconds: timeoutSec,

        profiles,
        activeProfileId: activeProfile.id,

        displayName: activeProfile.name || displayName,
        theme: themeVal,
        darkMailPreview: merged.darkMailPreview !== false,
        language: langVal,
        pageSize: Math.min(100, Math.max(10, Number.parseInt(merged.pageSize ?? 25, 10) || 25)),
        defaultSort: sortVal,
        defaultDirection: dirVal,
        autoLoadOnOpen: merged.autoLoadOnOpen !== false,
        preferPlainText: merged.preferPlainText === true,
        advancedSearch: merged.advancedSearch !== false,
        maxRefineItems: Math.min(2000, Math.max(100, Number.parseInt(merged.maxRefineItems ?? 500, 10) || 500)),
        highlightSearchTerms: merged.highlightSearchTerms !== false,

        ownEmail: String(merged.ownEmail || '').trim(),
        includeQuoteOnReply: merged.includeQuoteOnReply !== false,
        forwardWithAttachments: merged.forwardWithAttachments !== false,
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
    const merged = { ...current, ...(partial || {}) };

    // Falls kein explizites profiles-Array übergeben wurde, aktives Profil mit Einzelwerten aktualisieren
    if (!Array.isArray(partial?.profiles)) {
        const targetId = merged.activeProfileId || current.activeProfileId;
        merged.profiles = current.profiles.map((p) => (p.id === targetId ? {
            ...p,
            name: partial?.displayName !== undefined ? partial.displayName : p.name,
            baseUrl: partial?.baseUrl !== undefined ? partial.baseUrl : p.baseUrl,
            webUiUrl: partial?.webUiUrl !== undefined ? partial.webUiUrl : p.webUiUrl,
            apiPathPrefix: partial?.apiPathPrefix !== undefined ? partial.apiPathPrefix : p.apiPathPrefix,
            authHeaderName: partial?.authHeaderName !== undefined ? partial.authHeaderName : p.authHeaderName,
            authHeaderPrefix: partial?.authHeaderPrefix !== undefined ? partial.authHeaderPrefix : p.authHeaderPrefix,
            apiKey: partial?.apiKey !== undefined ? partial.apiKey : p.apiKey,
        } : p));
    }

    const next = sanitizeSettings(merged);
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
        clean.profiles = clean.profiles.map((p) => ({ ...p, apiKey: '' }));
    }
    return {
        schema: 'mail-archiver-thunderbird-config',
        version: 3,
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
