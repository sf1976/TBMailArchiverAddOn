import test from 'node:test';
import assert from 'node:assert/strict';

import {
    MailArchiverClient,
    MailArchiverApiError,
    buildSearchQueryString,
    normalizeSearchResponse,
} from '../src/api/mailarchiver-client.js';

import {
    parseAddress,
    parseAddressList,
    extractSender,
    buildComposeDetails,
} from '../src/utils/compose-helper.js';

import {
    exportSettingsPayload,
    parseImportedSettingsPayload,
    sanitizeSettings,
} from '../src/storage/settings.js';

import {
    parseSearchQuery,
    matchesSearchQuery,
} from '../src/utils/search-query.js';

import {
    extractHighlightTerms,
    prepareHtmlForPreview,
} from '../src/utils/highlight.js';

import {
    t,
} from '../src/utils/i18n.js';

import {
    colorLuminance,
    detectThunderbirdThemeMode,
} from '../src/utils/theme.js';

test('buildSearchQueryString baut saubere Parameter für /api/v1/emails', () => {
    const qs = buildSearchQueryString({
        q: '  from:kunde@example.com Rechnung  ',
        startDate: '2026-01-01',
        endDate: '2026-11-26',
        accountId: 4,
        direction: 'incoming',
        page: 2,
        pageSize: 50,
        sortBy: 'sentDate',
        sortOrder: 'desc',
    });

    const params = new URLSearchParams(qs);
    assert.equal(params.get('q'), 'from:kunde@example.com Rechnung');
    assert.equal(params.get('from'), '2026-01-01');
    assert.equal(params.get('to'), '2026-11-26');
    assert.equal(params.get('accountId'), '4');
    assert.equal(params.get('direction'), 'incoming');
    assert.equal(params.get('page'), '2');
    assert.equal(params.get('pageSize'), '50');
});

test('MailArchiverClient unterstützt frei konfigurierbare URL, API-Pfad und Auth-Header', async () => {
    const calls = [];
    const mockFetch = async (url, init) => {
        calls.push({ url, init });
        if (url.includes('/custom-api/v2/emails')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    items: [{ id: 'm1', subject: 'Angebot', from: 'Max <max@example.com>' }],
                    page: 1,
                    pageSize: 25,
                    totalItems: 1,
                    totalPages: 1,
                }),
            };
        }
        return { ok: false, status: 404, text: async () => 'Not Found' };
    };

    const client = new MailArchiverClient({
        baseUrl: 'https://archiv.example.org/',
        apiPathPrefix: 'custom-api/v2/',
        authHeaderName: 'X-API-Key',
        authHeaderPrefix: '',
        apiKey: 'ma_test_secret',
        fetchImpl: mockFetch,
    });

    const res = await client.searchMessages({ q: 'Angebot' });
    assert.equal(res.totalItems, 1);
    assert.equal(res.items[0].id, 'm1');
    assert.equal(calls[0].init.headers['X-API-Key'], 'ma_test_secret');
    assert.ok(calls[0].url.startsWith('https://archiv.example.org/custom-api/v2/emails?'));

    await assert.rejects(
        () => client.getAccounts(),
        (err) => err instanceof MailArchiverApiError && err.status === 404 && err.code === 'API_DISABLED_OR_NOT_FOUND'
    );
});

test('MailArchiverClient verlangt konfigurierte baseUrl', async () => {
    const client = new MailArchiverClient({ baseUrl: '', apiKey: 'ma_test' });
    await assert.rejects(
        () => client.getAccounts(),
        (err) => err instanceof MailArchiverApiError && err.code === 'MISSING_BASE_URL'
    );
});

test('parseAddress & parseAddressList erkennen Name und E-Mail zuverlässig', () => {
    assert.deepEqual(parseAddress('"Max Mustermann" <max@example.de>'), {
        name: 'Max Mustermann',
        email: 'max@example.de',
        formatted: 'Max Mustermann <max@example.de>',
    });
    assert.deepEqual(parseAddress('info@example.com'), {
        name: '',
        email: 'info@example.com',
        formatted: 'info@example.com',
    });

    const list = parseAddressList('A <a@test.de>, "B, Firma" <b@test.de>, a@test.de');
    assert.equal(list.length, 2);
    assert.equal(list[1].email, 'b@test.de');
});

test('buildComposeDetails unterstützt konfigurierbare Antwort-/Weiterleitungs-Präfixe und mehrere eigene Adressen', () => {
    const mail = {
        id: '42',
        from: 'Erika Muster <erika@kunde.de>',
        to: ['vertrieb@example.com', 'ich@example.com', 'alias@example.com'],
        cc: ['kollege@kunde.de'],
        subject: 'Anfrage Sicherungen',
        sentDate: '2026-11-26T10:00:00Z',
        textBody: 'Hallo Team,\nbitte um Angebot.',
    };

    const sender = extractSender(mail);
    assert.equal(sender.email, 'erika@kunde.de');

    const reply = buildComposeDetails(mail, 'reply', { includeQuote: true, replyPrefix: 'AW:' });
    assert.deepEqual(reply.to, ['Erika Muster <erika@kunde.de>']);
    assert.equal(reply.subject, 'AW: Anfrage Sicherungen');
    assert.match(reply.plainTextBody, /> Hallo Team,/);

    const replyAll = buildComposeDetails(mail, 'reply_all', {
        includeQuote: false,
        excludeEmail: 'ich@example.com, alias@example.com',
    });
    assert.deepEqual(replyAll.cc, ['vertrieb@example.com', 'kollege@kunde.de']);
    assert.equal(replyAll.plainTextBody, '');

    const fwd = buildComposeDetails(mail, 'forward', { forwardPrefix: 'WG:' });
    assert.equal(fwd.subject, 'WG: Anfrage Sicherungen');
    assert.match(fwd.plainTextBody, /Weitergeleitete Nachricht/);
});

test('Einstellungen lassen sich als Vorlage (ohne API-Key) exportieren und wieder importieren', () => {
    const settings = sanitizeSettings({
        baseUrl: 'http://192.168.10.20:5000/',
        webUiUrl: 'https://archiv.example.local/',
        apiKey: 'ma_geheim',
        displayName: 'Firmenarchiv',
        pageSize: 50,
        replyPrefix: 'AW:',
    });
    assert.equal(settings.baseUrl, 'http://192.168.10.20:5000');

    const exported = exportSettingsPayload(settings, { includeApiKey: false });
    assert.equal(exported.settings.apiKey, '');
    assert.equal(exported.settings.displayName, 'Firmenarchiv');

    const reimported = parseImportedSettingsPayload(JSON.stringify(exported));
    assert.equal(reimported.baseUrl, 'http://192.168.10.20:5000');
    assert.equal(reimported.webUiUrl, 'https://archiv.example.local');
    assert.equal(reimported.replyPrefix, 'AW:');
    assert.equal(reimported.apiKey, '');
});

test('manifest ist universell (keine hardcodierte Firma/IP, HTTP & HTTPS erlaubt, kein upgrade-insecure-requests)', async () => {
    const { readFileSync } = await import('node:fs');
    const raw = readFileSync(new URL('../manifest.json', import.meta.url), 'utf8');
    const manifest = JSON.parse(raw);
    const csp = manifest.content_security_policy?.extension_pages || '';

    assert.ok(!/eska/i.test(raw), 'Manifest darf keine ESKA-spezifischen Strings enthalten');
    assert.ok(!/192\.168\./.test(raw), 'Manifest darf keine feste interne IP enthalten');
    assert.ok(csp.length > 0 && !/upgrade-insecure-requests/i.test(csp));
    assert.ok(manifest.host_permissions.includes('https://*/*'));
    assert.ok(manifest.host_permissions.includes('http://*/*'));
    assert.ok(!manifest.permissions.includes('spaces'));
});

test('normalizeSearchResponse verarbeitet unterschiedliche API-Antwortformate', () => {
    const normalized = normalizeSearchResponse({ messages: [{ id: 1 }, { id: 2 }], totalCount: 50 }, 1, 25);
    assert.equal(normalized.items.length, 2);
    assert.equal(normalized.totalItems, 50);
    assert.equal(normalized.totalPages, 2);
});

test('parseSearchQuery & matchesSearchQuery unterstützen -Begriff, -"Phrase" und "Begriff Begriff"', () => {
    const parsed = parseSearchQuery('"Sicherung 5x20" -Newsletter -"Auto Reply" -from:noreply@example.com');
    assert.equal(parsed.hasRefinement, true);
    assert.deepEqual(parsed.includePhrases, ['Sicherung 5x20']);
    assert.deepEqual(parsed.excludeTerms, ['Newsletter']);
    assert.deepEqual(parsed.excludePhrases, ['Auto Reply']);
    assert.deepEqual(parsed.fieldExcludes.from, ['noreply@example.com']);
    assert.equal(parsed.apiQuery, 'Sicherung 5x20');

    const goodMail = {
        subject: 'Angebot Sicherung 5x20 flink',
        from: 'Kunde <kunde@example.com>',
        textBody: 'Bitte senden Sie uns 100 Stück.',
    };
    const wrongOrderMail = {
        subject: '5x20 Halterung für Sicherung',
        from: 'Kunde <kunde@example.com>',
        textBody: 'Kein zusammenhängender Ausdruck.',
    };
    const excludedTermMail = {
        subject: 'Newsletter: Sicherung 5x20 neu',
        from: 'Info <info@example.com>',
        textBody: 'Monatlicher Newsletter.',
    };
    const excludedPhraseMail = {
        subject: 'Auto Reply: Sicherung 5x20',
        from: 'Kunde <kunde@example.com>',
        textBody: 'Abwesend.',
    };
    const excludedFromMail = {
        subject: 'Sicherung 5x20',
        from: 'System <noreply@example.com>',
        textBody: 'Automatische Nachricht.',
    };

    assert.equal(matchesSearchQuery(goodMail, parsed), true);
    assert.equal(matchesSearchQuery(wrongOrderMail, parsed), false);
    assert.equal(matchesSearchQuery(excludedTermMail, parsed), false);
    assert.equal(matchesSearchQuery(excludedPhraseMail, parsed), false);
    assert.equal(matchesSearchQuery(excludedFromMail, parsed), false);
});

test('MailArchiverClient.searchMessages filtert -Begriff und "exakte Phrase" zuverlässig', async () => {
    const calledUrls = [];
    const mockFetch = async (url) => {
        calledUrls.push(url);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                items: [
                    { id: '1', subject: 'Angebot Sicherung 5x20', from: 'a@example.com', textBody: 'Normaler Text' },
                    { id: '2', subject: 'Angebot Sicherung 5x20', from: 'b@example.com', textBody: 'Storno Rechnung' },
                    { id: '3', subject: '5x20 und Sicherung getrennt', from: 'c@example.com', textBody: 'Getrennt' },
                ],
                page: 1,
                pageSize: 100,
                totalItems: 3,
                totalPages: 1,
            }),
        };
    };

    const client = new MailArchiverClient({
        baseUrl: 'https://archiv.example.org',
        apiKey: 'ma_secret',
        fetchImpl: mockFetch,
    });

    const res = await client.searchMessages({ q: '"Sicherung 5x20" -Storno', page: 1, pageSize: 25 });
    assert.equal(res.refined, true);
    assert.equal(res.totalItems, 1);
    assert.equal(res.items[0].id, '1');
    // Server-Query darf kein "-Storno" enthalten
    assert.ok(!calledUrls[0].includes('-Storno'));
    assert.ok(calledUrls[0].includes('Sicherung+5x20') || calledUrls[0].includes('Sicherung%205x20'));
});

test('MailArchiverClient.searchMessages unterstützt hasAttachmentsOnly Filter', async () => {
    const mockFetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
            items: [
                { id: '10', subject: 'Ohne Anhang', hasAttachments: false },
                { id: '11', subject: 'Mit PDF', hasAttachments: true },
            ],
            page: 1,
            pageSize: 100,
            totalItems: 2,
            totalPages: 1,
        }),
    });
    const client = new MailArchiverClient({
        baseUrl: 'https://archiv.example.org',
        apiKey: 'ma_secret',
        fetchImpl: mockFetch,
    });
    const res = await client.searchMessages({ hasAttachmentsOnly: true, page: 1, pageSize: 25 });
    assert.equal(res.refined, true);
    assert.equal(res.totalItems, 1);
    assert.equal(res.items[0].id, '11');
});

test('extractHighlightTerms extrahiert positive Phrasen & Begriffe ohne Ausschlüsse', () => {
    const terms = extractHighlightTerms('"Sicherung 5x20" Angebot -Newsletter -from:noreply@example.com');
    assert.deepEqual(terms, ['Sicherung 5x20', 'Angebot']);
});

test('Mehrere Archiv-Profile werden sauber verwaltet und beim Vorlagen-Export bereinigt', () => {
    const settings = sanitizeSettings({
        activeProfileId: 'p2',
        profiles: [
            { id: 'p1', name: 'Firma A', baseUrl: 'https://a.example.com', apiKey: 'ma_secret_a' },
            { id: 'p2', name: 'Firma B', baseUrl: 'https://b.example.com', apiKey: 'ma_secret_b' },
        ],
    });
    assert.equal(settings.baseUrl, 'https://b.example.com');
    assert.equal(settings.displayName, 'Firma B');
    assert.equal(settings.profiles.length, 2);

    const exported = exportSettingsPayload(settings, { includeApiKey: false });
    assert.equal(exported.settings.apiKey, '');
    assert.equal(exported.settings.profiles[0].apiKey, '');
    assert.equal(exported.settings.profiles[1].apiKey, '');
});

test('i18n liefert deutsche und englische Übersetzungen', () => {
    assert.equal(t('btnPrint', 'de'), 'Drucken');
    assert.equal(t('btnPrint', 'en'), 'Print');
    assert.equal(t('searchBtn', 'en'), 'Search');
    assert.equal(t('btnLoadMore', 'de'), 'Weitere Treffer durchsuchen');
    assert.equal(t('btnMailLight', 'en'), 'Original colors');
});

test('MailArchiverClient cached Suchseiten, Prefetch und Nachrichtendetails für 0-ms-Blättern', async () => {
    let searchCalls = 0;
    let detailCalls = 0;
    const mockFetch = async (url) => {
        if (url.includes('/emails/m99')) {
            detailCalls += 1;
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 'm99', subject: 'Detail', textBody: 'Inhalt' }),
            };
        }
        searchCalls += 1;
        const page = Number(new URL(url).searchParams.get('page') || 1);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                items: [{ id: `m${page}`, subject: `Seite ${page}` }],
                page,
                pageSize: 25,
                totalItems: 15000,
                totalPages: 600,
            }),
        };
    };

    const client = new MailArchiverClient({
        baseUrl: 'https://archiv.example.org',
        apiKey: 'ma_secret',
        fetchImpl: mockFetch,
    });

    const p1 = await client.searchMessages({ q: 'Rechnung', page: 1, pageSize: 25 });
    assert.equal(p1.fromCache, false);
    assert.equal(p1.totalItems, 15000);
    assert.equal(searchCalls, 1);

    // Zweiter Aufruf derselben Seite kommt sofort aus Cache
    const p1Cached = await client.searchMessages({ q: 'Rechnung', page: 1, pageSize: 25 });
    assert.equal(p1Cached.fromCache, true);
    assert.equal(searchCalls, 1);

    // Prefetch von Seite 2 macht anschließendes Blättern sofortig
    await client.prefetchSearchPage({ q: 'Rechnung', page: 2, pageSize: 25 });
    assert.equal(searchCalls, 2);
    const p2 = await client.searchMessages({ q: 'Rechnung', page: 2, pageSize: 25 });
    assert.equal(p2.fromCache, true);
    assert.equal(p2.items[0].id, 'm2');
    assert.equal(searchCalls, 2);

    // Detail-Cache & getCachedMessage
    const msg1 = await client.getMessage('m99');
    const msg2 = await client.getMessage('m99');
    assert.equal(msg1.subject, 'Detail');
    assert.equal(msg2.subject, 'Detail');
    assert.equal(client.getCachedMessage('m99')?.id, 'm99');
    assert.equal(detailCalls, 1);

    // clearCache leert alle Caches
    client.clearCache();
    assert.equal(client.getCachedMessage('m99'), undefined);
});

test('MailArchiverClient.searchMessages unterstützt paralleles Batching, onProgress, Cache-Blättern & expandScan', async () => {
    const requestedPages = [];
    const mockFetch = async (url) => {
        const page = Number(new URL(url).searchParams.get('page') || 1);
        requestedPages.push(page);
        const items = Array.from({ length: 100 }, (_, i) => ({
            id: `p${page}-${i}`,
            subject: i % 10 === 0 ? `Treffer P${page}-${i}` : `Storno P${page}-${i}`,
            from: 'test@example.com',
            textBody: i % 10 === 0 ? 'Gültige Rechnung' : 'Storno',
        }));
        return {
            ok: true,
            status: 200,
            json: async () => ({
                items,
                page,
                pageSize: 100,
                totalItems: 10000,
                totalPages: 100,
            }),
        };
    };

    const client = new MailArchiverClient({
        baseUrl: 'https://archiv.example.org',
        apiKey: 'ma_secret',
        fetchImpl: mockFetch,
    });

    const progressUpdates = [];
    const res1 = await client.searchMessages(
        { q: 'Rechnung -Storno', page: 1, pageSize: 25, maxRefineItems: 300 },
        undefined,
        { onProgress: (partial) => progressUpdates.push(partial) }
    );

    assert.equal(res1.refined, true);
    assert.equal(res1.scannedTotal, 300);
    assert.equal(res1.serverTotal, 10000);
    assert.equal(res1.totalItems, 30); // 10 Treffer je 100er Batch * 3 Batches
    assert.equal(res1.hasMoreToScan, true);
    assert.ok(progressUpdates.length >= 1, 'Mindestens ein onProgress-Zwischenstand nach Batch 1 erwartet');
    assert.equal(res1.items[0].id, 'p1-0', 'Reihenfolge der Batches muss trotz Parallelität stabil bleiben');

    // Blättern auf Seite 2 kommt sofort aus dem refinedCache ohne neue HTTP-Calls
    const callsBeforePage2 = requestedPages.length;
    const res2 = await client.searchMessages({ q: 'Rechnung -Storno', page: 2, pageSize: 25, maxRefineItems: 300 });
    assert.equal(res2.fromCache, true);
    assert.equal(res2.page, 2);
    assert.equal(res2.items.length, 5);
    assert.equal(requestedPages.length, callsBeforePage2);

    // expandScan durchsucht das nächste Fenster (Batches 4..6) nahtlos weiter
    const resExpanded = await client.searchMessages(
        { q: 'Rechnung -Storno', page: 1, pageSize: 25, maxRefineItems: 300 },
        undefined,
        { expandScan: true }
    );
    assert.equal(resExpanded.scannedTotal, 600);
    assert.equal(resExpanded.totalItems, 60);
    assert.equal(resExpanded.hasMoreToScan, true);
});

test('Theme-Erkennung unterscheidet helle und dunkle Thunderbird-Themes zuverlässig', () => {
    assert.ok(colorLuminance('#0b1120') < 0.2);
    assert.ok(colorLuminance('#ffffff') > 0.9);
    assert.equal(detectThunderbirdThemeMode({ colors: { frame: '#1c1b22', toolbar: '#2b2a33' } }), 'dark');
    assert.equal(detectThunderbirdThemeMode({ colors: { frame: '#f9f9fb', toolbar: '#ffffff' } }), 'light');
    assert.equal(detectThunderbirdThemeMode({ colors: { toolbar_text: '#f5f5f5' } }), 'dark');
    assert.equal(detectThunderbirdThemeMode({}), null);
});

test('prepareHtmlForPreview injiziert Dark-Mode-Stylesheet sauber in HTML-Mails', () => {
    const html = '<html><head><title>Mail</title></head><body><p>Hallo Welt</p></body></html>';
    const darkOut = prepareHtmlForPreview(html, { darkMode: true });
    assert.match(darkOut, /data-ma-preview-theme="dark"/);
    assert.match(darkOut, /invert\(0\.88\)/);
    assert.match(darkOut, /hue-rotate\(180deg\)/);

    const lightOut = prepareHtmlForPreview(html, { darkMode: false });
    assert.match(lightOut, /data-ma-preview-theme="light"/);
    assert.ok(!lightOut.includes('invert(0.88)'));
});

test('sanitizeSettings unterstützt darkMailPreview und Suchtiefe bis 2000', () => {
    const defaults = sanitizeSettings({});
    assert.equal(defaults.darkMailPreview, true);

    const custom = sanitizeSettings({ darkMailPreview: false, maxRefineItems: 2000 });
    assert.equal(custom.darkMailPreview, false);
    assert.equal(custom.maxRefineItems, 2000);
});
