import { parseAddress, buildComposeDetails } from './utils/compose-helper.js';
import { loadSettings } from './storage/settings.js';
import { MailArchiverClient } from './api/mailarchiver-client.js';
import { t } from './utils/i18n.js';

const SPACE_NAME = 'mailArchiverSpace';
const CTX_SEARCH_SELECTION = 'mailarchiver-search-selection';
const CTX_SEARCH_SENDER = 'mailarchiver-search-sender';
const MAX_FORWARD_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB Sicherheitsgrenze pro Anhang

let spaceInitPromise = null;

async function ensureMailArchivSpace() {
    if (!browser.spaces || typeof browser.spaces.create !== 'function') {
        return null;
    }
    if (spaceInitPromise) {
        return spaceInitPromise;
    }

    spaceInitPromise = (async () => {
        const settings = await loadSettings();
        const title = settings.displayName || 'Mail-Archiver';
        const existing = await browser.spaces.query({ name: SPACE_NAME });
        if (existing && existing.length > 0) {
            if (typeof browser.spaces.update === 'function') {
                await browser.spaces.update(existing[0].id, { title }).catch(() => {});
            }
            return existing[0];
        }

        try {
            return await browser.spaces.create(
                SPACE_NAME,
                { url: browser.runtime.getURL('src/space/index.html') },
                {
                    title,
                    defaultIcons: 'icons/mailarchiv.svg',
                    badgeText: '',
                }
            );
        } catch (err) {
            const retry = await browser.spaces.query({ name: SPACE_NAME });
            if (retry && retry.length > 0) {
                return retry[0];
            }
            throw err;
        }
    })().finally(() => {
        spaceInitPromise = null;
    });

    return spaceInitPromise;
}

async function ensureContextMenus() {
    if (!browser.menus || typeof browser.menus.create !== 'function') {
        return;
    }
    try {
        const settings = await loadSettings();
        await browser.menus.removeAll();
        browser.menus.create({
            id: CTX_SEARCH_SELECTION,
            title: t('ctxSearchSelection', settings.language),
            contexts: ['selection'],
        });
        browser.menus.create({
            id: CTX_SEARCH_SENDER,
            title: t('ctxSearchSender', settings.language),
            contexts: ['message_list'],
        });
    } catch (err) {
        console.warn('Mail-Archiver ContextMenus:', err);
    }
}

async function openMailArchivWithQuery(queryText = '') {
    const space = await ensureMailArchivSpace();
    if (queryText) {
        await browser.storage.local.set({
            pendingSearchQuery: String(queryText).trim(),
            pendingSearchTimestamp: Date.now(),
        });
    }

    if (space) {
        await browser.spaces.open(space.id);
    } else {
        await browser.tabs.create({ url: browser.runtime.getURL('src/space/index.html') });
    }

    if (queryText) {
        try {
            await browser.runtime.sendMessage({
                type: 'MAILARCHIV_RUN_SEARCH',
                query: String(queryText).trim(),
            });
        } catch (_) {
            // Space-Tab liest pendingSearchQuery beim Laden aus storage.local
        }
    }
}

browser.runtime.onInstalled.addListener(() => {
    ensureMailArchivSpace().catch((err) => console.error('Mail-Archiver Space-Init:', err));
    ensureContextMenus();
});

browser.runtime.onStartup.addListener(() => {
    ensureMailArchivSpace().catch((err) => console.error('Mail-Archiver Space-Startup:', err));
    ensureContextMenus();
});

browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.displayName || changes.activeProfileId || changes.profiles)) {
        ensureMailArchivSpace().catch(() => {});
    }
    if (area === 'local' && changes.language) {
        ensureContextMenus();
    }
});

ensureMailArchivSpace().catch((err) => console.error('Mail-Archiver Space:', err));
ensureContextMenus();

// Rechtsklick-Kontextmenü (markierter Text & Nachrichtenliste)
if (browser.menus && browser.menus.onClicked) {
    browser.menus.onClicked.addListener(async (info) => {
        try {
            if (info.menuItemId === CTX_SEARCH_SELECTION) {
                const raw = String(info.selectionText || '').trim();
                if (!raw) return;
                const query = /\s/.test(raw) ? `"${raw.replace(/"/g, '')}"` : raw;
                await openMailArchivWithQuery(query);
                return;
            }
            if (info.menuItemId === CTX_SEARCH_SENDER) {
                const firstMsg = info.selectedMessages?.messages?.[0];
                const sender = parseAddress(firstMsg?.author || '');
                const query = sender.email ? `from:${sender.email}` : (sender.name || '');
                await openMailArchivWithQuery(query);
            }
        } catch (err) {
            console.error('Kontextmenü-Suche fehlgeschlagen:', err);
        }
    });
}

// Button in einer geöffneten Thunderbird-Nachricht: sucht alle archivierten Mails des Absenders
if (browser.messageDisplayAction && browser.messageDisplayAction.onClicked) {
    browser.messageDisplayAction.onClicked.addListener(async (tab) => {
        try {
            const msg = await browser.messageDisplay.getDisplayedMessage(tab.id);
            const sender = parseAddress(msg?.author || '');
            const query = sender.email ? `from:${sender.email}` : (sender.name || '');
            await openMailArchivWithQuery(query);
        } catch (err) {
            console.error('Absender-Suche fehlgeschlagen:', err);
            await openMailArchivWithQuery('');
        }
    });
}

async function fetchForwardAttachments(mail, settings) {
    const rawAttachments = Array.isArray(mail?.attachments) ? mail.attachments : [];
    if (!mail?.id || rawAttachments.length === 0 || !settings.baseUrl || !settings.apiKey) {
        return [];
    }

    const client = new MailArchiverClient({
        baseUrl: settings.baseUrl,
        apiPathPrefix: settings.apiPathPrefix,
        authHeaderName: settings.authHeaderName,
        authHeaderPrefix: settings.authHeaderPrefix,
        apiKey: settings.apiKey,
        timeoutMs: (settings.timeoutSeconds || 15) * 1000,
        fetchImpl: globalThis.fetch.bind(globalThis),
    });

    const composeAttachments = [];
    for (const att of rawAttachments) {
        if (!att?.id) continue;
        try {
            const blob = await client.downloadAttachmentBlob(mail.id, att.id);
            if (!blob || blob.size > MAX_FORWARD_ATTACHMENT_BYTES) {
                continue;
            }
            const fileName = att.fileName || att.filename || att.name || `attachment-${att.id}`;
            const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
            composeAttachments.push({ file, name: fileName });
        } catch (err) {
            console.warn('Anhang für Weiterleitung übersprungen:', att?.fileName || att?.id, err);
        }
    }
    return composeAttachments;
}

const activeFetches = new Map();

// Nachrichten-Handler für API-Requests (umgeht UI-CORS-Restriktionen), Abort, Compose-Aktionen und Einstellungen
browser.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') {
        return undefined;
    }

    if (message.type === 'MAILARCHIV_API_ABORT') {
        const entry = message.requestId ? activeFetches.get(message.requestId) : null;
        if (entry) {
            entry.userAborted = true;
            entry.controller.abort();
            activeFetches.delete(message.requestId);
        }
        return Promise.resolve({ ok: true, aborted: Boolean(entry) });
    }

    if (message.type === 'MAILARCHIV_API_FETCH') {
        return (async () => {
            const timeoutMs = Math.min(120000, Math.max(3000, Number(message.timeoutMs) || 15000));
            const requestId = message.requestId ? String(message.requestId) : '';
            const controller = new AbortController();
            const stateEntry = { controller, userAborted: false };
            if (requestId) {
                activeFetches.set(requestId, stateEntry);
            }
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await fetch(message.url, {
                    method: message.method || 'GET',
                    headers: message.headers || {},
                    credentials: 'omit',
                    signal: controller.signal,
                });
                const responseType = message.responseType || 'json';
                if (responseType === 'blob') {
                    const buf = await res.arrayBuffer();
                    const bytes = Array.from(new Uint8Array(buf));
                    return {
                        ok: res.ok,
                        status: res.status,
                        contentType: res.headers.get('content-type') || 'application/octet-stream',
                        bytes,
                    };
                }
                const text = await res.text();
                return {
                    ok: res.ok,
                    status: res.status,
                    contentType: res.headers.get('content-type') || '',
                    text,
                };
            } catch (err) {
                if (stateEntry.userAborted) {
                    return {
                        ok: false,
                        status: 0,
                        aborted: true,
                    };
                }
                const isTimeout = err?.name === 'AbortError';
                return {
                    ok: false,
                    status: 0,
                    networkError: isTimeout
                        ? `Zeitüberschreitung nach ${Math.round(timeoutMs / 1000)} Sekunden`
                        : (err?.message || String(err)),
                };
            } finally {
                clearTimeout(timer);
                if (requestId && activeFetches.get(requestId) === stateEntry) {
                    activeFetches.delete(requestId);
                }
            }
        })();
    }

    if (message.type === 'MAILARCHIV_COMPOSE') {
        return (async () => {
            const settings = await loadSettings();
            const mode = message.mode || 'new_to_sender';
            const details = buildComposeDetails(message.mail, mode, {
                includeQuote: settings.includeQuoteOnReply,
                excludeEmail: settings.ownEmail,
                replyPrefix: settings.replyPrefix,
                forwardPrefix: settings.forwardPrefix,
            });

            let attachedCount = 0;
            if (mode === 'forward' && settings.forwardWithAttachments !== false) {
                const attachments = await fetchForwardAttachments(message.mail, settings);
                if (attachments.length > 0) {
                    details.attachments = attachments;
                    attachedCount = attachments.length;
                }
            }

            await browser.compose.beginNew(null, details);
            return { ok: true, attachedCount };
        })();
    }

    if (message.type === 'MAILARCHIV_OPEN_OPTIONS') {
        return browser.runtime.openOptionsPage().then(() => ({ ok: true }));
    }

    return undefined;
});
