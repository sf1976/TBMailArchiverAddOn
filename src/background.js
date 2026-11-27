import { parseAddress, buildComposeDetails } from './utils/compose-helper.js';
import { loadSettings } from './storage/settings.js';

const SPACE_NAME = 'mailArchiverSpace';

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
});

browser.runtime.onStartup.addListener(() => {
    ensureMailArchivSpace().catch((err) => console.error('Mail-Archiver Space-Startup:', err));
});

browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.displayName) {
        ensureMailArchivSpace().catch(() => {});
    }
});

ensureMailArchivSpace().catch((err) => console.error('Mail-Archiver Space:', err));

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

// Nachrichten-Handler für API-Requests (umgeht UI-CORS-Restriktionen), Compose-Aktionen und Einstellungen
browser.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') {
        return undefined;
    }

    if (message.type === 'MAILARCHIV_API_FETCH') {
        return (async () => {
            const timeoutMs = Math.min(120000, Math.max(3000, Number(message.timeoutMs) || 15000));
            const controller = new AbortController();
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
            }
        })();
    }

    if (message.type === 'MAILARCHIV_COMPOSE') {
        return (async () => {
            const settings = await loadSettings();
            const details = buildComposeDetails(message.mail, message.mode || 'new_to_sender', {
                includeQuote: settings.includeQuoteOnReply,
                excludeEmail: settings.ownEmail,
                replyPrefix: settings.replyPrefix,
                forwardPrefix: settings.forwardPrefix,
            });
            await browser.compose.beginNew(null, details);
            return { ok: true };
        })();
    }

    if (message.type === 'MAILARCHIV_OPEN_OPTIONS') {
        return browser.runtime.openOptionsPage().then(() => ({ ok: true }));
    }

    return undefined;
});
