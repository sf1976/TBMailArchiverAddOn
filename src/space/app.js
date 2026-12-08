import { MailArchiverClient } from '../api/mailarchiver-client.js';
import { loadSettings, saveSettings } from '../storage/settings.js';
import { extractSender, parseAddressList } from '../utils/compose-helper.js';
import { extractHighlightTerms, prepareHtmlForPreview, renderHighlightedText } from '../utils/highlight.js';
import { applyI18n, t } from '../utils/i18n.js';
import { applyResolvedTheme, watchSystemThemeChanges } from '../utils/theme.js';

const LARGE_RESULTS_THRESHOLD = 1000;
const FILTER_DEBOUNCE_MS = 180;
const PREFETCH_DELAY_MS = 220;

const state = {
    settings: null,
    client: null,
    resolvedTheme: 'light',
    items: [],
    page: 1,
    totalPages: 1,
    totalItems: 0,
    refined: false,
    scannedTotal: 0,
    serverTotal: 0,
    hasMoreToScan: false,
    scanning: false,
    fromCache: false,
    durationMs: 0,
    hasAttachmentsOnly: false,
    activeRange: '',
    forceViewMode: null, // null | 'html' | 'text'
    forceMailDarkMode: null, // null | true | false
    savedSearches: [],
    recentSearches: [],
    selectedId: null,
    selectedMessage: null,
    searchAbort: null,
    prefetchAbort: null,
    prefetchTimer: null,
    filterDebounceTimer: null,
    detailAbort: null,
    searchSeq: 0,
    detailSeq: 0,
    lastAccountKey: '',
};

const els = {
    brandTitle: document.getElementById('brand-title'),
    connectionSubtitle: document.getElementById('connection-subtitle'),
    searchForm: document.getElementById('search-form'),
    searchInput: document.getElementById('search-input'),
    recentSearchesDatalist: document.getElementById('recent-searches-datalist'),
    refreshSearch: document.getElementById('refresh-search'),
    toggleFilters: document.getElementById('toggle-filters'),
    resetFilters: document.getElementById('reset-filters'),
    filtersPanel: document.getElementById('filters-panel'),
    filterAccount: document.getElementById('filter-account'),
    filterDirection: document.getElementById('filter-direction'),
    filterStartDate: document.getElementById('filter-start-date'),
    filterEndDate: document.getElementById('filter-end-date'),
    filterSort: document.getElementById('filter-sort'),
    openSettingsBtn: document.getElementById('open-settings-btn'),
    profileSwitcher: document.getElementById('profile-switcher'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),
    addonVersion: document.getElementById('addon-version'),
    chipRange7d: document.getElementById('chip-range-7d'),
    chipRange30d: document.getElementById('chip-range-30d'),
    chipRangeYear: document.getElementById('chip-range-year'),
    chipHasAttachments: document.getElementById('chip-has-attachments'),
    chipSaveSearch: document.getElementById('chip-save-search'),
    savedSearchesList: document.getElementById('saved-searches-list'),
    bannerSettingsBtn: document.getElementById('banner-settings-btn'),
    setupBanner: document.getElementById('setup-banner'),
    setupBannerText: document.getElementById('setup-banner-text'),
    toastBar: document.getElementById('toast-bar'),
    resultsCount: document.getElementById('results-count'),
    firstPage: document.getElementById('first-page'),
    prevPage: document.getElementById('prev-page'),
    pageInput: document.getElementById('page-input'),
    pageTotal: document.getElementById('page-total'),
    nextPage: document.getElementById('next-page'),
    lastPage: document.getElementById('last-page'),
    listProgress: document.getElementById('list-progress'),
    largeResultsBar: document.getElementById('large-results-bar'),
    hintRange30d: document.getElementById('hint-range-30d'),
    hintRangeYear: document.getElementById('hint-range-year'),
    hintOpenFilters: document.getElementById('hint-open-filters'),
    messageList: document.getElementById('message-list'),
    loadMoreWrap: document.getElementById('load-more-wrap'),
    btnLoadMore: document.getElementById('btn-load-more'),
    detailEmpty: document.getElementById('detail-empty'),
    detailContent: document.getElementById('detail-content'),
    detailSubject: document.getElementById('detail-subject'),
    detailFrom: document.getElementById('detail-from'),
    detailTo: document.getElementById('detail-to'),
    detailCcLabel: document.getElementById('detail-cc-label'),
    detailCc: document.getElementById('detail-cc'),
    detailDate: document.getElementById('detail-date'),
    detailFolder: document.getElementById('detail-folder'),
    detailAttachments: document.getElementById('detail-attachments'),
    attachmentsList: document.getElementById('attachments-list'),
    detailProgress: document.getElementById('detail-progress'),
    detailBodyLoading: document.getElementById('detail-body-loading'),
    detailHtmlFrame: document.getElementById('detail-html-frame'),
    detailTextBody: document.getElementById('detail-text-body'),
    btnNewToSender: document.getElementById('btn-new-to-sender'),
    btnReply: document.getElementById('btn-reply'),
    btnReplyAll: document.getElementById('btn-reply-all'),
    btnForward: document.getElementById('btn-forward'),
    btnSearchSender: document.getElementById('btn-search-sender'),
    btnCopySender: document.getElementById('btn-copy-sender'),
    btnPrint: document.getElementById('btn-print'),
    btnToggleView: document.getElementById('btn-toggle-view'),
    btnToggleMailTheme: document.getElementById('btn-toggle-mail-theme'),
    btnDownloadEml: document.getElementById('btn-download-eml'),
    printFrame: document.getElementById('print-frame'),
};

let toastTimer = null;
function showToast(text) {
    els.toastBar.textContent = text;
    els.toastBar.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toastBar.classList.add('hidden'), 3200);
}

function showBanner(text) {
    els.setupBannerText.textContent = text;
    els.setupBanner.classList.remove('hidden');
}

function hideBanner() {
    els.setupBanner.classList.add('hidden');
}

function formatShortDate(iso) {
    if (!iso) return '–';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatLongDate(iso) {
    if (!iso) return '–';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('de-DE', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function openSettings() {
    browser.runtime.sendMessage({ type: 'MAILARCHIV_OPEN_OPTIONS' }).catch(() => {
        browser.runtime.openOptionsPage();
    });
}

async function applyTheme(theme = 'system') {
    const prevResolved = state.resolvedTheme;
    state.resolvedTheme = await applyResolvedTheme(theme || 'system');
    if (els.themeToggleBtn) {
        const icon = theme === 'dark' ? '🌙' : (theme === 'light' ? '☀️' : '🌗');
        els.themeToggleBtn.textContent = icon;
        els.themeToggleBtn.title = `Design: ${theme} (aktiv: ${state.resolvedTheme === 'dark' ? 'Dunkel' : 'Hell'} – Klick zum Wechseln)`;
    }
    if (prevResolved !== state.resolvedTheme && state.selectedMessage) {
        renderMessageDetail(state.selectedMessage);
    }
}

function renderProfileSwitcher(settings) {
    if (!els.profileSwitcher) return;
    const profiles = Array.isArray(settings.profiles) ? settings.profiles : [];
    if (profiles.length <= 1) {
        els.profileSwitcher.classList.add('hidden');
        return;
    }
    els.profileSwitcher.classList.remove('hidden');
    els.profileSwitcher.innerHTML = '';
    for (const p of profiles) {
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = p.name || p.baseUrl || p.id;
        opt.selected = p.id === settings.activeProfileId;
        els.profileSwitcher.appendChild(opt);
    }
}

function renderRecentSearches() {
    if (!els.recentSearchesDatalist) return;
    els.recentSearchesDatalist.innerHTML = '';
    for (const q of state.recentSearches) {
        const opt = document.createElement('option');
        opt.value = q;
        els.recentSearchesDatalist.appendChild(opt);
    }
}

function recordRecentSearch(query) {
    const clean = String(query || '').trim();
    if (clean.length < 2) return;
    state.recentSearches = [clean, ...state.recentSearches.filter((q) => q !== clean)].slice(0, 12);
    renderRecentSearches();
    browser.storage.local.set({ recentSearches: state.recentSearches }).catch(() => {});
}

async function applyDisplayPreferences(settings) {
    await applyTheme(settings.theme);
    applyI18n(document, settings.language);
    renderProfileSwitcher(settings);
    const title = settings.displayName || 'Mail-Archiver';
    document.title = title;
    if (els.brandTitle) {
        els.brandTitle.textContent = title;
    }
    if (settings.defaultSort) {
        els.filterSort.value = settings.defaultSort;
    }
    if (settings.defaultDirection !== undefined) {
        els.filterDirection.value = settings.defaultDirection;
    }
}

async function initClient({ forceReloadAccounts = false } = {}) {
    state.settings = await loadSettings();
    await applyDisplayPreferences(state.settings);
    els.connectionSubtitle.textContent = 'Archivierte E-Mails durchsuchen';

    const accountKey = JSON.stringify([
        state.settings.baseUrl,
        state.settings.apiPathPrefix,
        state.settings.authHeaderName,
        state.settings.authHeaderPrefix,
        state.settings.apiKey,
        state.settings.timeoutSeconds,
    ]);

    if (!state.client || state.lastAccountKey !== accountKey) {
        state.client = new MailArchiverClient({
            baseUrl: state.settings.baseUrl,
            apiPathPrefix: state.settings.apiPathPrefix,
            authHeaderName: state.settings.authHeaderName,
            authHeaderPrefix: state.settings.authHeaderPrefix,
            apiKey: state.settings.apiKey,
            timeoutMs: (state.settings.timeoutSeconds || 15) * 1000,
        });
    }

    if (!state.settings.baseUrl) {
        els.connectionSubtitle.textContent = 'Einmalige Einrichtung erforderlich';
        showBanner('Bitte trage einmalig die Server-URL deiner Mail-Archiver-Instanz und deinen API-Key in den Einstellungen ein.');
        return false;
    }

    if (!state.settings.apiKey) {
        els.connectionSubtitle.textContent = 'Einmalige Einrichtung erforderlich';
        showBanner('Bitte hinterlege einmalig deinen persönlichen Mail-Archiver API-Key in den Einstellungen.');
        return false;
    }

    hideBanner();
    if (!forceReloadAccounts && state.lastAccountKey === accountKey && els.filterAccount.options.length > 1) {
        return true;
    }

    try {
        const accounts = await state.client.getAccounts();
        state.lastAccountKey = accountKey;
        const previousSelection = els.filterAccount.value;
        els.filterAccount.innerHTML = '<option value="">Alle Postfächer</option>';
        for (const acc of accounts) {
            const opt = document.createElement('option');
            opt.value = String(acc.id ?? acc.accountId ?? '');
            opt.textContent = acc.emailAddress || acc.email || acc.name || `Konto #${opt.value}`;
            els.filterAccount.appendChild(opt);
        }
        if (previousSelection) {
            els.filterAccount.value = previousSelection;
        }
        els.connectionSubtitle.textContent = `Verbunden · ${accounts.length} ${accounts.length === 1 ? 'Postfach' : 'Postfächer'}`;
        return true;
    } catch (err) {
        els.connectionSubtitle.textContent = 'Nicht verbunden';
        showBanner(err.message || 'Verbindung zum Mail-Archiver fehlgeschlagen.');
        return false;
    }
}

function currentSearchParams(page = 1) {
    const [sortBy, sortOrder] = String(els.filterSort.value || state.settings?.defaultSort || 'sentDate:desc').split(':');
    return {
        q: els.searchInput.value.trim(),
        accountId: els.filterAccount.value,
        direction: els.filterDirection.value,
        startDate: els.filterStartDate.value,
        endDate: els.filterEndDate.value,
        sortBy,
        sortOrder,
        page,
        pageSize: state.settings?.pageSize || 25,
        advancedSearch: state.settings?.advancedSearch !== false,
        maxRefineItems: state.settings?.maxRefineItems || 500,
        hasAttachmentsOnly: state.hasAttachmentsOnly,
    };
}

function setListLoading(isLoading, { showSkeleton = false } = {}) {
    els.listProgress?.classList.toggle('hidden', !isLoading);
    els.messageList.classList.toggle('is-loading', isLoading && !showSkeleton);
    if (isLoading && showSkeleton) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 8; i += 1) {
            const sk = document.createElement('div');
            sk.className = 'skeleton-item';
            sk.innerHTML = '<div class="skeleton-line w-60"></div><div class="skeleton-line w-85"></div><div class="skeleton-line w-40"></div>';
            frag.appendChild(sk);
        }
        els.messageList.innerHTML = '';
        els.messageList.appendChild(frag);
    }
}

function updatePagerControls() {
    const totalPages = Math.max(1, state.totalPages);
    const currentPage = Math.min(Math.max(1, state.page), totalPages);
    if (els.pageInput) {
        els.pageInput.value = String(currentPage);
        els.pageInput.max = String(totalPages);
        els.pageInput.disabled = totalPages <= 1;
    }
    if (els.pageTotal) {
        els.pageTotal.textContent = `/ ${totalPages.toLocaleString('de-DE')}`;
    }
    if (els.firstPage) els.firstPage.disabled = currentPage <= 1;
    els.prevPage.disabled = currentPage <= 1;
    els.nextPage.disabled = currentPage >= totalPages;
    if (els.lastPage) els.lastPage.disabled = currentPage >= totalPages;
}

function updateResultsHeader() {
    const timingSuffix = state.scanning
        ? ' · prüfe weitere…'
        : (state.fromCache
            ? ' · ⚡ Cache'
            : (state.durationMs > 0 ? ` · ${state.durationMs} ms` : ''));

    if (state.refined) {
        const ofServer = state.serverTotal > state.scannedTotal
            ? ` / ${state.serverTotal.toLocaleString('de-DE')}`
            : '';
        els.resultsCount.textContent = `${state.totalItems.toLocaleString('de-DE')} Treffer (${state.scannedTotal.toLocaleString('de-DE')}${ofServer} geprüft)${timingSuffix}`;
    } else {
        els.resultsCount.textContent = `${state.totalItems.toLocaleString('de-DE')} Treffer${timingSuffix}`;
    }
    els.resultsCount.title = els.resultsCount.textContent;

    // Eingrenzen-Hinweis bei sehr großen Treffermengen (> 1.000) ohne Datumsfilter
    const effectiveTotal = state.refined ? state.serverTotal : state.totalItems;
    const hasDateFilter = Boolean(els.filterStartDate.value || els.filterEndDate.value);
    const showLargeHint = !state.scanning && effectiveTotal > LARGE_RESULTS_THRESHOLD && !hasDateFilter;
    els.largeResultsBar?.classList.toggle('hidden', !showLargeHint);

    // "Weitere Treffer durchsuchen" bei verfeinerter Suche mit weiteren Server-Treffern
    const showLoadMore = state.refined && state.hasMoreToScan && !state.scanning;
    els.loadMoreWrap?.classList.toggle('hidden', !showLoadMore);
    if (showLoadMore && els.btnLoadMore) {
        const nextStep = Math.min(
            state.settings?.maxRefineItems || 500,
            Math.max(0, state.serverTotal - state.scannedTotal)
        );
        els.btnLoadMore.disabled = false;
        els.btnLoadMore.textContent = `${t('btnLoadMore', state.settings?.language)} (+${nextStep.toLocaleString('de-DE')} von ${state.serverTotal.toLocaleString('de-DE')})`;
    }
}

function updateSelectionOnly(selectedId) {
    const targetId = String(selectedId ?? '');
    const nodes = els.messageList.querySelectorAll('.message-item');
    for (const node of nodes) {
        const isSel = node.dataset.id === targetId;
        node.classList.toggle('is-selected', isSel);
        node.setAttribute('aria-selected', String(isSel));
        if (isSel) {
            node.scrollIntoView({ block: 'nearest' });
        }
    }
}

function renderList() {
    updateResultsHeader();
    updatePagerControls();

    els.messageList.innerHTML = '';
    if (!state.items.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = state.scanning
            ? 'Durchsuche weitere Treffer…'
            : 'Keine archivierten E-Mails für diese Suche gefunden.';
        els.messageList.appendChild(empty);
        return;
    }

    const hlTerms = state.settings?.highlightSearchTerms !== false
        ? extractHighlightTerms(els.searchInput.value)
        : [];

    const frag = document.createDocumentFragment();
    const selectedIdStr = String(state.selectedId ?? '');

    for (const item of state.items) {
        const sender = extractSender(item);
        const isSelected = String(item.id) === selectedIdStr;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'option';
        btn.setAttribute('aria-selected', String(isSelected));
        btn.className = 'message-item' + (isSelected ? ' is-selected' : '');
        btn.dataset.id = String(item.id);

        const top = document.createElement('div');
        top.className = 'msg-row-top';
        const senderEl = document.createElement('span');
        senderEl.className = 'msg-sender';
        renderHighlightedText(senderEl, sender.name || sender.email || 'Unbekannter Absender', hlTerms);
        const dateEl = document.createElement('span');
        dateEl.className = 'msg-date';
        dateEl.textContent = formatShortDate(item.sentDate || item.receivedDate);
        top.append(senderEl, dateEl);

        const subjectEl = document.createElement('div');
        subjectEl.className = 'msg-subject';
        renderHighlightedText(subjectEl, item.subject || '(Kein Betreff)', hlTerms);

        const meta = document.createElement('div');
        meta.className = 'msg-meta';
        if (item.direction) {
            const dirBadge = document.createElement('span');
            const isOut = String(item.direction).toLowerCase() === 'outgoing';
            dirBadge.className = 'badge ' + (isOut ? 'badge-out' : 'badge-in');
            dirBadge.textContent = isOut ? 'Ausgehend' : 'Eingehend';
            meta.appendChild(dirBadge);
        }
        if (item.hasAttachments) {
            const attBadge = document.createElement('span');
            attBadge.className = 'badge badge-att';
            attBadge.textContent = 'Anhang';
            meta.appendChild(attBadge);
        }
        if (item.folder) {
            const folderEl = document.createElement('span');
            folderEl.textContent = item.folder;
            meta.appendChild(folderEl);
        }

        btn.append(top, subjectEl, meta);
        btn.addEventListener('click', () => selectMessage(item.id));
        frag.appendChild(btn);
    }

    els.messageList.appendChild(frag);
}

function cancelPrefetch() {
    clearTimeout(state.prefetchTimer);
    if (state.prefetchAbort) {
        state.prefetchAbort.abort();
        state.prefetchAbort = null;
    }
}

function scheduleNextPagePrefetch(params, currentPage, totalPages) {
    cancelPrefetch();
    if (!state.client || state.refined || currentPage >= totalPages) {
        return;
    }
    state.prefetchTimer = setTimeout(() => {
        state.prefetchAbort = new AbortController();
        state.client.prefetchSearchPage(
            { ...params, page: currentPage + 1 },
            state.prefetchAbort.signal
        );
    }, PREFETCH_DELAY_MS);
}

function prefetchAdjacentMessages(currentId) {
    if (!state.client || !state.items.length) return;
    const idx = state.items.findIndex((i) => String(i.id) === String(currentId));
    if (idx < 0) return;
    const nextItem = state.items[idx + 1];
    if (nextItem?.id) {
        state.client.prefetchMessage(nextItem.id);
    }
}

async function runSearch(page = 1, { forceRefresh = false, expandScan = false } = {}) {
    clearTimeout(state.filterDebounceTimer);
    cancelPrefetch();

    if (!state.client || !state.settings?.baseUrl || !state.settings?.apiKey) {
        const ok = await initClient();
        if (!ok) return;
    }

    if (forceRefresh) {
        state.client.clearCache();
    }

    if (state.searchAbort) {
        state.searchAbort.abort();
    }
    state.searchAbort = new AbortController();
    const mySeq = ++state.searchSeq;
    const params = currentSearchParams(page);

    if (params.q) {
        recordRecentSearch(params.q);
    }

    const showSkeleton = state.items.length === 0 && !expandScan;
    setListLoading(true, { showSkeleton });
    if (expandScan && els.btnLoadMore) {
        els.btnLoadMore.disabled = true;
        els.btnLoadMore.textContent = 'Durchsuche weitere Treffer…';
    }
    els.resultsCount.textContent = expandScan ? 'Durchsuche weitere Treffer…' : 'Suche läuft…';

    const applySearchResult = (res) => {
        if (mySeq !== state.searchSeq) return;
        hideBanner();
        state.items = res.items;
        state.page = res.page;
        state.totalPages = res.totalPages;
        state.totalItems = res.totalItems;
        state.refined = Boolean(res.refined);
        state.scannedTotal = Number(res.scannedTotal || 0);
        state.serverTotal = Number(res.serverTotal ?? res.totalItems ?? 0);
        state.hasMoreToScan = Boolean(res.hasMoreToScan);
        state.scanning = Boolean(res.scanning);
        state.fromCache = Boolean(res.fromCache);
        state.durationMs = Number(res.durationMs || 0);
        renderList();
    };

    try {
        const res = await state.client.searchMessages(params, state.searchAbort.signal, {
            forceRefresh,
            expandScan,
            onProgress: (partial) => {
                if (mySeq !== state.searchSeq) return;
                // Sofort erste Treffer sichtbar machen, Progress-Balken aber aktiv lassen
                els.messageList.classList.remove('is-loading');
                applySearchResult(partial);
            },
        });
        if (mySeq !== state.searchSeq) return;
        setListLoading(false);
        applySearchResult(res);
        scheduleNextPagePrefetch(params, res.page, res.totalPages);
        // Erste Nachricht auf neuer Seite schon vorladen für schnelleres Anklicken
        if (res.items.length > 0 && !state.selectedId) {
            state.client.prefetchMessage(res.items[0].id);
        }
    } catch (err) {
        if (err?.name === 'AbortError' || mySeq !== state.searchSeq) return;
        setListLoading(false);
        showBanner(err.message || 'Suche fehlgeschlagen.');
        els.resultsCount.textContent = 'Fehler';
    }
}

function scheduleDebouncedSearch(page = 1) {
    clearTimeout(state.filterDebounceTimer);
    state.filterDebounceTimer = setTimeout(() => {
        runSearch(page);
    }, FILTER_DEBOUNCE_MS);
}

function isEffectiveDarkMode() {
    return state.resolvedTheme === 'dark';
}

function shouldUseDarkMailPreview() {
    if (!isEffectiveDarkMode()) return false;
    if (state.forceMailDarkMode !== null) {
        return state.forceMailDarkMode;
    }
    return state.settings?.darkMailPreview !== false;
}

function renderMessageHeaderFields(msg) {
    const sender = extractSender(msg);
    const hlTerms = state.settings?.highlightSearchTerms !== false
        ? extractHighlightTerms(els.searchInput.value)
        : [];

    renderHighlightedText(els.detailSubject, msg.subject || '(Kein Betreff)', hlTerms);
    els.detailFrom.textContent = sender.formatted || '–';

    const toText = parseAddressList(msg.to).map((a) => a.formatted).join(', ');
    els.detailTo.textContent = toText || '–';

    const ccText = parseAddressList(msg.cc).map((a) => a.formatted).join(', ');
    if (ccText) {
        els.detailCcLabel.classList.remove('hidden');
        els.detailCc.classList.remove('hidden');
        els.detailCc.textContent = ccText;
    } else {
        els.detailCcLabel.classList.add('hidden');
        els.detailCc.classList.add('hidden');
    }

    els.detailDate.textContent = formatLongDate(msg.sentDate || msg.receivedDate);
    els.detailFolder.textContent = msg.folder || '–';
}

function renderMessagePreviewStub(summaryItem) {
    els.detailEmpty.classList.add('hidden');
    els.detailContent.classList.remove('hidden');
    renderMessageHeaderFields(summaryItem);
    els.detailAttachments.classList.add('hidden');
    els.attachmentsList.innerHTML = '';
    els.detailHtmlFrame.classList.add('hidden');
    els.detailTextBody.classList.add('hidden');
    els.detailProgress?.classList.remove('hidden');
    els.detailBodyLoading?.classList.remove('hidden');
}

function renderMessageDetail(msg) {
    state.selectedMessage = msg;
    els.detailEmpty.classList.add('hidden');
    els.detailContent.classList.remove('hidden');
    els.detailProgress?.classList.add('hidden');
    els.detailBodyLoading?.classList.add('hidden');

    renderMessageHeaderFields(msg);

    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    els.attachmentsList.innerHTML = '';
    if (attachments.length > 0) {
        els.detailAttachments.classList.remove('hidden');
        for (const att of attachments) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'attachment-chip';
            const filename = att.fileName || att.filename || att.name || `Anhang-${att.id}`;
            chip.textContent = filename;
            chip.addEventListener('click', () => triggerAttachmentDownload(msg.id, att.id, filename));
            els.attachmentsList.appendChild(chip);
        }
    } else {
        els.detailAttachments.classList.add('hidden');
    }

    const preferPlain = state.forceViewMode
        ? state.forceViewMode === 'text'
        : state.settings?.preferPlainText === true;
    const hasHtml = Boolean(msg.htmlBody && String(msg.htmlBody).trim() !== '');
    const hasText = Boolean(msg.textBody && String(msg.textBody).trim() !== '');
    const hlTerms = state.settings?.highlightSearchTerms !== false
        ? extractHighlightTerms(els.searchInput.value)
        : [];
    const showingHtml = hasHtml && !(preferPlain && hasText);

    if (els.btnToggleView) {
        els.btnToggleView.disabled = !(hasHtml && hasText);
        els.btnToggleView.textContent = showingHtml
            ? t('btnAsText', state.settings?.language)
            : t('btnAsHtml', state.settings?.language);
    }

    const useDarkMail = showingHtml && shouldUseDarkMailPreview();
    if (els.btnToggleMailTheme) {
        const showMailThemeToggle = showingHtml && isEffectiveDarkMode();
        els.btnToggleMailTheme.classList.toggle('hidden', !showMailThemeToggle);
        if (showMailThemeToggle) {
            els.btnToggleMailTheme.textContent = useDarkMail
                ? t('btnMailLight', state.settings?.language)
                : t('btnMailDark', state.settings?.language);
        }
    }

    if (showingHtml) {
        els.detailTextBody.classList.add('hidden');
        els.detailHtmlFrame.classList.remove('hidden');
        els.detailHtmlFrame.classList.toggle('is-original-light', !useDarkMail);
        els.detailHtmlFrame.srcdoc = prepareHtmlForPreview(String(msg.htmlBody), {
            terms: hlTerms,
            darkMode: useDarkMail,
        });
    } else {
        els.detailHtmlFrame.classList.add('hidden');
        els.detailHtmlFrame.srcdoc = '';
        els.detailTextBody.classList.remove('hidden');
        renderHighlightedText(els.detailTextBody, msg.textBody || '(Kein Nachrichteninhalt vorhanden)', hlTerms);
    }
}

async function selectMessage(id) {
    state.selectedId = id;
    state.forceViewMode = null;
    state.forceMailDarkMode = null;
    updateSelectionOnly(id);

    if (state.detailAbort) {
        state.detailAbort.abort();
    }
    state.detailAbort = new AbortController();
    const myDetailSeq = ++state.detailSeq;

    // 1. Sofortiger 0-ms-Treffer aus Detail-Cache?
    const cached = state.client?.getCachedMessage(id);
    if (cached) {
        renderMessageDetail(cached);
        prefetchAdjacentMessages(id);
        return;
    }

    // 2. Optimistische Sofort-Vorschau der Kopfdaten aus der Trefferliste
    const listSummary = state.items.find((item) => String(item.id) === String(id));
    if (listSummary) {
        renderMessagePreviewStub(listSummary);
    }

    try {
        const msg = await state.client.getMessage(id, state.detailAbort.signal);
        if (myDetailSeq !== state.detailSeq) return;
        renderMessageDetail(msg);
        prefetchAdjacentMessages(id);
    } catch (err) {
        if (err?.name === 'AbortError' || myDetailSeq !== state.detailSeq) return;
        els.detailProgress?.classList.add('hidden');
        els.detailBodyLoading?.classList.add('hidden');
        showToast(err.message || 'Nachricht konnte nicht geladen werden.');
    }
}

function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function triggerAttachmentDownload(messageId, attachmentId, filename) {
    try {
        const blob = await state.client.downloadAttachmentBlob(messageId, attachmentId);
        triggerBlobDownload(blob, filename);
    } catch (err) {
        showToast(err.message || 'Anhang konnte nicht geladen werden.');
    }
}

async function openCompose(mode) {
    if (!state.selectedMessage) return;
    const hasAtts = Array.isArray(state.selectedMessage.attachments) && state.selectedMessage.attachments.length > 0;
    if (mode === 'forward' && hasAtts && state.settings?.forwardWithAttachments !== false) {
        showToast(`Lade ${state.selectedMessage.attachments.length} Anhang/Anhänge für Weiterleitung…`);
    }
    try {
        const res = await browser.runtime.sendMessage({
            type: 'MAILARCHIV_COMPOSE',
            mode,
            mail: state.selectedMessage,
        });
        if (mode === 'forward' && res?.attachedCount > 0) {
            showToast(`Weiterleitung geöffnet (${res.attachedCount} Anhang/Anhänge übernommen).`);
        }
    } catch (err) {
        showToast('Verfassen-Fenster konnte nicht geöffnet werden: ' + (err?.message || ''));
    }
}

function escapeHtmlForPrint(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function printSelectedMessage() {
    const msg = state.selectedMessage;
    if (!msg || !els.printFrame) return;
    const sender = extractSender(msg).formatted || '–';
    const toText = parseAddressList(msg.to).map((a) => a.formatted).join(', ') || '–';
    const ccText = parseAddressList(msg.cc).map((a) => a.formatted).join(', ');
    const dateText = formatLongDate(msg.sentDate || msg.receivedDate);
    const attNames = (Array.isArray(msg.attachments) ? msg.attachments : [])
        .map((a) => a.fileName || a.filename || a.name)
        .filter(Boolean);
    const bodyHtml = msg.htmlBody && String(msg.htmlBody).trim() !== ''
        ? String(msg.htmlBody)
        : `<pre style="white-space:pre-wrap;font-family:sans-serif;font-size:13px;">${escapeHtmlForPrint(msg.textBody || '')}</pre>`;

    const docHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtmlForPrint(msg.subject || 'Mail-Archiver')}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#111;margin:20px;font-size:13px;}
.hdr{border-bottom:2px solid #cbd5e1;padding-bottom:12px;margin-bottom:16px;}
.hdr h1{font-size:18px;margin:0 0 8px;}
.hdr table{border-collapse:collapse;font-size:12.5px;}
.hdr td{padding:2px 8px 2px 0;vertical-align:top;}
.hdr td.lbl{font-weight:700;color:#475569;white-space:nowrap;}
</style></head><body>
<div class="hdr">
<h1>${escapeHtmlForPrint(msg.subject || '(Kein Betreff)')}</h1>
<table>
<tr><td class="lbl">Von:</td><td>${escapeHtmlForPrint(sender)}</td></tr>
<tr><td class="lbl">An:</td><td>${escapeHtmlForPrint(toText)}</td></tr>
${ccText ? `<tr><td class="lbl">CC:</td><td>${escapeHtmlForPrint(ccText)}</td></tr>` : ''}
<tr><td class="lbl">Datum:</td><td>${escapeHtmlForPrint(dateText)}</td></tr>
${msg.folder ? `<tr><td class="lbl">Ordner:</td><td>${escapeHtmlForPrint(msg.folder)}</td></tr>` : ''}
${attNames.length ? `<tr><td class="lbl">Anhänge:</td><td>${escapeHtmlForPrint(attNames.join(', '))}</td></tr>` : ''}
</table></div>
<div class="body">${bodyHtml}</div>
</body></html>`;

    els.printFrame.onload = () => {
        try {
            els.printFrame.contentWindow?.focus();
            els.printFrame.contentWindow?.print();
        } catch (err) {
            showToast('Drucken fehlgeschlagen: ' + (err?.message || ''));
        }
    };
    els.printFrame.srcdoc = docHtml;
}

// Event-Listener
els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(1);
});

els.refreshSearch?.addEventListener('click', () => {
    runSearch(state.page, { forceRefresh: true });
});

els.toggleFilters.addEventListener('click', () => {
    const isHidden = els.filtersPanel.classList.toggle('hidden');
    els.toggleFilters.setAttribute('aria-expanded', String(!isHidden));
});

els.resetFilters.addEventListener('click', () => {
    els.searchInput.value = '';
    els.filterAccount.value = '';
    els.filterDirection.value = state.settings?.defaultDirection || '';
    els.filterStartDate.value = '';
    els.filterEndDate.value = '';
    els.filterSort.value = state.settings?.defaultSort || 'sentDate:desc';
    state.hasAttachmentsOnly = false;
    state.activeRange = '';
    syncQuickChips();
    runSearch(1);
});

function toIsoDate(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function syncQuickChips() {
    for (const btn of [els.chipRange7d, els.chipRange30d, els.chipRangeYear]) {
        if (!btn) continue;
        btn.classList.toggle('is-active', btn.dataset.range === state.activeRange);
    }
    if (els.chipHasAttachments) {
        els.chipHasAttachments.classList.toggle('is-active', state.hasAttachmentsOnly);
        els.chipHasAttachments.setAttribute('aria-pressed', String(state.hasAttachmentsOnly));
    }
}

function applyDateRange(rangeKey) {
    if (state.activeRange === rangeKey) {
        state.activeRange = '';
        els.filterStartDate.value = '';
        els.filterEndDate.value = '';
    } else {
        state.activeRange = rangeKey;
        const now = new Date();
        const start = new Date(now);
        if (rangeKey === '7d') {
            start.setDate(now.getDate() - 7);
        } else if (rangeKey === '30d') {
            start.setDate(now.getDate() - 30);
        } else if (rangeKey === 'year') {
            start.setMonth(0, 1);
        }
        els.filterStartDate.value = toIsoDate(start);
        els.filterEndDate.value = toIsoDate(now);
    }
    syncQuickChips();
    runSearch(1);
}

for (const btn of [els.chipRange7d, els.chipRange30d, els.chipRangeYear]) {
    btn?.addEventListener('click', () => applyDateRange(btn.dataset.range));
}

els.hintRange30d?.addEventListener('click', () => applyDateRange('30d'));
els.hintRangeYear?.addEventListener('click', () => applyDateRange('year'));
els.hintOpenFilters?.addEventListener('click', () => {
    els.filtersPanel.classList.remove('hidden');
    els.toggleFilters.setAttribute('aria-expanded', 'true');
});

els.chipHasAttachments?.addEventListener('click', () => {
    state.hasAttachmentsOnly = !state.hasAttachmentsOnly;
    syncQuickChips();
    runSearch(1);
});

els.btnLoadMore?.addEventListener('click', () => {
    runSearch(state.page, { expandScan: true });
});

function renderSavedSearches() {
    if (!els.savedSearchesList) return;
    els.savedSearchesList.innerHTML = '';
    for (const entry of state.savedSearches) {
        const pill = document.createElement('span');
        pill.className = 'chip chip-saved';

        const labelBtn = document.createElement('span');
        labelBtn.textContent = `★ ${entry.label}`;
        labelBtn.addEventListener('click', () => {
            els.searchInput.value = entry.q || '';
            els.filterDirection.value = entry.direction || '';
            els.filterAccount.value = entry.accountId || '';
            els.filterStartDate.value = entry.startDate || '';
            els.filterEndDate.value = entry.endDate || '';
            state.hasAttachmentsOnly = Boolean(entry.hasAttachmentsOnly);
            state.activeRange = '';
            syncQuickChips();
            runSearch(1);
        });

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'chip-remove';
        delBtn.title = 'Gespeicherte Suche entfernen';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            state.savedSearches = state.savedSearches.filter((s) => s.id !== entry.id);
            await browser.storage.local.set({ savedSearches: state.savedSearches });
            renderSavedSearches();
        });

        pill.append(labelBtn, delBtn);
        els.savedSearchesList.appendChild(pill);
    }
}

els.chipSaveSearch?.addEventListener('click', async () => {
    const q = els.searchInput.value.trim();
    const hasFilter = Boolean(q || els.filterDirection.value || els.filterAccount.value || els.filterStartDate.value || state.hasAttachmentsOnly);
    if (!hasFilter) {
        showToast('Gib zuerst einen Suchbegriff oder Filter ein, um ihn zu merken.');
        return;
    }
    const labelParts = [];
    if (q) labelParts.push(q);
    if (state.hasAttachmentsOnly) labelParts.push('📎');
    if (els.filterDirection.value === 'incoming') labelParts.push('Eingang');
    if (els.filterDirection.value === 'outgoing') labelParts.push('Ausgang');
    const label = labelParts.join(' · ').slice(0, 34) || 'Filter';

    const entry = {
        id: String(Date.now()),
        label,
        q,
        direction: els.filterDirection.value,
        accountId: els.filterAccount.value,
        startDate: els.filterStartDate.value,
        endDate: els.filterEndDate.value,
        hasAttachmentsOnly: state.hasAttachmentsOnly,
    };
    state.savedSearches = [entry, ...state.savedSearches].slice(0, 8);
    await browser.storage.local.set({ savedSearches: state.savedSearches });
    renderSavedSearches();
    showToast(`Suche gespeichert: ${label}`);
});

els.btnToggleView?.addEventListener('click', () => {
    if (!state.selectedMessage) return;
    const currentlyShowingHtml = !els.detailHtmlFrame.classList.contains('hidden');
    state.forceViewMode = currentlyShowingHtml ? 'text' : 'html';
    renderMessageDetail(state.selectedMessage);
});

els.btnToggleMailTheme?.addEventListener('click', () => {
    if (!state.selectedMessage) return;
    state.forceMailDarkMode = !shouldUseDarkMailPreview();
    renderMessageDetail(state.selectedMessage);
});

els.btnPrint?.addEventListener('click', printSelectedMessage);

els.themeToggleBtn?.addEventListener('click', async () => {
    const order = ['system', 'light', 'dark'];
    const current = state.settings?.theme || 'system';
    const nextTheme = order[(order.indexOf(current) + 1) % order.length];
    state.settings = await saveSettings({ theme: nextTheme });
    await applyTheme(nextTheme);
});

els.profileSwitcher?.addEventListener('change', async () => {
    const targetId = els.profileSwitcher.value;
    if (!targetId) return;
    state.selectedId = null;
    state.selectedMessage = null;
    state.items = [];
    els.detailContent.classList.add('hidden');
    els.detailEmpty.classList.remove('hidden');
    await saveSettings({ activeProfileId: targetId });
    const ok = await initClient({ forceReloadAccounts: true });
    if (ok) runSearch(1);
});

for (const ctrl of [els.filterAccount, els.filterDirection, els.filterStartDate, els.filterEndDate, els.filterSort]) {
    ctrl.addEventListener('change', () => {
        if (ctrl === els.filterStartDate || ctrl === els.filterEndDate) {
            state.activeRange = '';
            syncQuickChips();
        }
        scheduleDebouncedSearch(1);
    });
}

function jumpToPage(rawPage) {
    const maxPage = Math.max(1, state.totalPages);
    const parsed = Number.parseInt(String(rawPage || 1), 10);
    const target = Number.isNaN(parsed) ? state.page : Math.min(maxPage, Math.max(1, parsed));
    if (els.pageInput) {
        els.pageInput.value = String(target);
    }
    if (target !== state.page) {
        runSearch(target);
    }
}

els.firstPage?.addEventListener('click', () => jumpToPage(1));
els.prevPage.addEventListener('click', () => {
    if (state.page > 1) runSearch(state.page - 1);
});
els.nextPage.addEventListener('click', () => {
    if (state.page < state.totalPages) runSearch(state.page + 1);
});
els.lastPage?.addEventListener('click', () => jumpToPage(state.totalPages));

els.pageInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        jumpToPage(els.pageInput.value);
        els.pageInput.blur();
    }
});
els.pageInput?.addEventListener('change', () => jumpToPage(els.pageInput.value));

els.openSettingsBtn.addEventListener('click', openSettings);
els.bannerSettingsBtn.addEventListener('click', openSettings);

els.btnNewToSender.addEventListener('click', () => openCompose('new_to_sender'));
els.btnReply.addEventListener('click', () => openCompose('reply'));
els.btnReplyAll.addEventListener('click', () => openCompose('reply_all'));
els.btnForward.addEventListener('click', () => openCompose('forward'));

els.btnSearchSender.addEventListener('click', () => {
    if (!state.selectedMessage) return;
    const sender = extractSender(state.selectedMessage);
    if (!sender.email) return;
    els.searchInput.value = `from:${sender.email}`;
    runSearch(1);
});

els.btnCopySender.addEventListener('click', async () => {
    if (!state.selectedMessage) return;
    const sender = extractSender(state.selectedMessage);
    const val = sender.formatted || sender.email;
    if (!val) return;
    try {
        await navigator.clipboard.writeText(val);
        showToast(`Absender kopiert: ${val}`);
    } catch (_) {
        showToast('Kopieren nicht möglich.');
    }
});

els.btnDownloadEml.addEventListener('click', async () => {
    if (!state.selectedMessage) return;
    try {
        const blob = await state.client.downloadEmlBlob(state.selectedMessage.id);
        const safeSubj = String(state.selectedMessage.subject || 'mailarchiv')
            .replace(/[^a-zA-Z0-9äöüÄÖÜß\-_ ]/g, '')
            .trim()
            .slice(0, 60) || 'mailarchiv';
        triggerBlobDownload(blob, `${safeSubj}.eml`);
    } catch (err) {
        showToast(err.message || '.eml konnte nicht geladen werden.');
    }
});

// Tastaturnavigation: "/" fokussiert Suche, Pfeil hoch/runter blättert in der Trefferliste
document.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isEditingInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

    if (e.key === '/' && !isEditingInput) {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
        return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && state.items.length > 0 && !isEditingInput) {
        e.preventDefault();
        const idx = state.items.findIndex((i) => String(i.id) === String(state.selectedId));
        const nextIdx = e.key === 'ArrowDown'
            ? Math.min(state.items.length - 1, idx + 1)
            : Math.max(0, idx <= 0 ? 0 : idx - 1);
        selectMessage(state.items[nextIdx].id);
    }
});

// Nachrichten aus dem Background-Script (z. B. "Absender im Mail-Archiver suchen")
browser.runtime.onMessage.addListener((message) => {
    if (message?.type === 'MAILARCHIV_RUN_SEARCH' && typeof message.query === 'string') {
        els.searchInput.value = message.query;
        runSearch(1);
    }
});

// Thunderbird- / System-Theme-Wechsel live übernehmen
watchSystemThemeChanges(() => {
    if ((state.settings?.theme || 'system') === 'system') {
        applyTheme('system');
    }
});

// Reagieren, wenn Einstellungen gespeichert wurden
browser.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    const relevant = [
        'apiKey', 'baseUrl', 'apiPathPrefix', 'authHeaderName', 'authHeaderPrefix',
        'timeoutSeconds', 'pageSize', 'displayName', 'defaultSort', 'defaultDirection',
        'preferPlainText', 'darkMailPreview', 'advancedSearch', 'maxRefineItems', 'theme', 'language',
        'highlightSearchTerms', 'profiles', 'activeProfileId', 'forwardWithAttachments',
    ];
    if (relevant.some((key) => key in changes)) {
        const connectionChanged = Boolean(changes.apiKey || changes.baseUrl || changes.apiPathPrefix || changes.activeProfileId || changes.profiles);
        const ok = await initClient({ forceReloadAccounts: connectionChanged });
        if (ok && (connectionChanged || changes.pageSize || changes.defaultSort || changes.defaultDirection || changes.advancedSearch || changes.maxRefineItems)) {
            runSearch(1, { forceRefresh: connectionChanged });
        } else if (state.selectedMessage && (changes.preferPlainText || changes.darkMailPreview || changes.highlightSearchTerms || changes.language || changes.theme)) {
            state.forceMailDarkMode = null;
            renderMessageDetail(state.selectedMessage);
        }
    }
});

async function bootstrap() {
    if (els.addonVersion && typeof browser !== 'undefined' && browser.runtime?.getManifest) {
        els.addonVersion.textContent = `v${browser.runtime.getManifest().version}`;
    }
    const stored = await browser.storage.local.get(['savedSearches', 'recentSearches']);
    if (Array.isArray(stored.savedSearches)) {
        state.savedSearches = stored.savedSearches;
        renderSavedSearches();
    }
    if (Array.isArray(stored.recentSearches)) {
        state.recentSearches = stored.recentSearches;
        renderRecentSearches();
    }
    syncQuickChips();

    const ok = await initClient();
    const pending = await browser.storage.local.get(['pendingSearchQuery', 'pendingSearchTimestamp']);
    const hasPending = Boolean(pending.pendingSearchQuery && (Date.now() - Number(pending.pendingSearchTimestamp || 0)) < 60000);
    if (hasPending) {
        els.searchInput.value = pending.pendingSearchQuery;
        await browser.storage.local.remove(['pendingSearchQuery', 'pendingSearchTimestamp']);
    }
    if (ok && (hasPending || state.settings?.autoLoadOnOpen !== false)) {
        await runSearch(1);
    }
}

bootstrap();
