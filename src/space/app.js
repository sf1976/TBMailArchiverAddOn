import { MailArchiverClient } from '../api/mailarchiver-client.js';
import { loadSettings } from '../storage/settings.js';
import { extractSender, parseAddressList } from '../utils/compose-helper.js';

const state = {
    settings: null,
    client: null,
    items: [],
    page: 1,
    totalPages: 1,
    totalItems: 0,
    refined: false,
    scannedTotal: 0,
    hasAttachmentsOnly: false,
    activeRange: '',
    forceViewMode: null, // null | 'html' | 'text'
    savedSearches: [],
    selectedId: null,
    selectedMessage: null,
    searchAbort: null,
    detailAbort: null,
};

const els = {
    brandTitle: document.getElementById('brand-title'),
    connectionSubtitle: document.getElementById('connection-subtitle'),
    searchForm: document.getElementById('search-form'),
    searchInput: document.getElementById('search-input'),
    toggleFilters: document.getElementById('toggle-filters'),
    resetFilters: document.getElementById('reset-filters'),
    filtersPanel: document.getElementById('filters-panel'),
    filterAccount: document.getElementById('filter-account'),
    filterDirection: document.getElementById('filter-direction'),
    filterStartDate: document.getElementById('filter-start-date'),
    filterEndDate: document.getElementById('filter-end-date'),
    filterSort: document.getElementById('filter-sort'),
    openSettingsBtn: document.getElementById('open-settings-btn'),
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
    prevPage: document.getElementById('prev-page'),
    nextPage: document.getElementById('next-page'),
    pageIndicator: document.getElementById('page-indicator'),
    messageList: document.getElementById('message-list'),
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
    detailHtmlFrame: document.getElementById('detail-html-frame'),
    detailTextBody: document.getElementById('detail-text-body'),
    btnNewToSender: document.getElementById('btn-new-to-sender'),
    btnReply: document.getElementById('btn-reply'),
    btnReplyAll: document.getElementById('btn-reply-all'),
    btnForward: document.getElementById('btn-forward'),
    btnSearchSender: document.getElementById('btn-search-sender'),
    btnCopySender: document.getElementById('btn-copy-sender'),
    btnToggleView: document.getElementById('btn-toggle-view'),
    btnDownloadEml: document.getElementById('btn-download-eml'),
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

function applyDisplayPreferences(settings) {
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

async function initClient() {
    state.settings = await loadSettings();
    applyDisplayPreferences(state.settings);
    els.connectionSubtitle.textContent = 'Archivierte E-Mails durchsuchen';

    state.client = new MailArchiverClient({
        baseUrl: state.settings.baseUrl,
        apiPathPrefix: state.settings.apiPathPrefix,
        authHeaderName: state.settings.authHeaderName,
        authHeaderPrefix: state.settings.authHeaderPrefix,
        apiKey: state.settings.apiKey,
        timeoutMs: (state.settings.timeoutSeconds || 15) * 1000,
    });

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
    try {
        const accounts = await state.client.getAccounts();
        els.filterAccount.innerHTML = '<option value="">Alle Postfächer</option>';
        for (const acc of accounts) {
            const opt = document.createElement('option');
            opt.value = String(acc.id ?? acc.accountId ?? '');
            opt.textContent = acc.emailAddress || acc.email || acc.name || `Konto #${opt.value}`;
            els.filterAccount.appendChild(opt);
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

function renderList() {
    els.resultsCount.textContent = state.refined
        ? `${state.totalItems.toLocaleString('de-DE')} Treffer (gefiltert aus ${state.scannedTotal.toLocaleString('de-DE')})`
        : `${state.totalItems.toLocaleString('de-DE')} Treffer`;
    els.pageIndicator.textContent = `${state.page} / ${Math.max(1, state.totalPages)}`;
    els.prevPage.disabled = state.page <= 1;
    els.nextPage.disabled = state.page >= state.totalPages;

    els.messageList.innerHTML = '';
    if (!state.items.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'Keine archivierten E-Mails für diese Suche gefunden.';
        els.messageList.appendChild(empty);
        return;
    }

    for (const item of state.items) {
        const sender = extractSender(item);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'message-item' + (String(item.id) === String(state.selectedId) ? ' is-selected' : '');
        btn.dataset.id = String(item.id);

        const top = document.createElement('div');
        top.className = 'msg-row-top';
        const senderEl = document.createElement('span');
        senderEl.className = 'msg-sender';
        senderEl.textContent = sender.name || sender.email || 'Unbekannter Absender';
        const dateEl = document.createElement('span');
        dateEl.className = 'msg-date';
        dateEl.textContent = formatShortDate(item.sentDate || item.receivedDate);
        top.append(senderEl, dateEl);

        const subjectEl = document.createElement('div');
        subjectEl.className = 'msg-subject';
        subjectEl.textContent = item.subject || '(Kein Betreff)';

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
        els.messageList.appendChild(btn);
    }
}

async function runSearch(page = 1) {
    if (!state.client || !state.settings?.baseUrl || !state.settings?.apiKey) {
        const ok = await initClient();
        if (!ok) return;
    }

    if (state.searchAbort) {
        state.searchAbort.abort();
    }
    state.searchAbort = new AbortController();

    els.resultsCount.textContent = 'Suche läuft…';
    try {
        const res = await state.client.searchMessages(currentSearchParams(page), state.searchAbort.signal);
        hideBanner();
        state.items = res.items;
        state.page = res.page;
        state.totalPages = res.totalPages;
        state.totalItems = res.totalItems;
        state.refined = Boolean(res.refined);
        state.scannedTotal = Number(res.scannedTotal || 0);
        renderList();
    } catch (err) {
        if (err?.name === 'AbortError') return;
        showBanner(err.message || 'Suche fehlgeschlagen.');
        els.resultsCount.textContent = 'Fehler';
    }
}

function renderMessageDetail(msg) {
    state.selectedMessage = msg;
    els.detailEmpty.classList.add('hidden');
    els.detailContent.classList.remove('hidden');

    const sender = extractSender(msg);
    els.detailSubject.textContent = msg.subject || '(Kein Betreff)';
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

    if (els.btnToggleView) {
        els.btnToggleView.disabled = !(hasHtml && hasText);
        els.btnToggleView.textContent = (hasHtml && !(preferPlain && hasText)) ? 'Als Text' : 'Als HTML';
    }

    if (hasHtml && !(preferPlain && hasText)) {
        els.detailTextBody.classList.add('hidden');
        els.detailHtmlFrame.classList.remove('hidden');
        els.detailHtmlFrame.srcdoc = String(msg.htmlBody);
    } else {
        els.detailHtmlFrame.classList.add('hidden');
        els.detailHtmlFrame.srcdoc = '';
        els.detailTextBody.classList.remove('hidden');
        els.detailTextBody.textContent = msg.textBody || '(Kein Nachrichteninhalt vorhanden)';
    }
}

async function selectMessage(id) {
    state.selectedId = id;
    state.forceViewMode = null;
    renderList();

    if (state.detailAbort) {
        state.detailAbort.abort();
    }
    state.detailAbort = new AbortController();

    try {
        const msg = await state.client.getMessage(id, state.detailAbort.signal);
        renderMessageDetail(msg);
    } catch (err) {
        if (err?.name === 'AbortError') return;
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
    try {
        await browser.runtime.sendMessage({
            type: 'MAILARCHIV_COMPOSE',
            mode,
            mail: state.selectedMessage,
        });
    } catch (err) {
        showToast('Verfassen-Fenster konnte nicht geöffnet werden: ' + (err?.message || ''));
    }
}

// Event-Listener
els.searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runSearch(1);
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

els.chipHasAttachments?.addEventListener('click', () => {
    state.hasAttachmentsOnly = !state.hasAttachmentsOnly;
    syncQuickChips();
    runSearch(1);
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

for (const ctrl of [els.filterAccount, els.filterDirection, els.filterStartDate, els.filterEndDate, els.filterSort]) {
    ctrl.addEventListener('change', () => runSearch(1));
}

els.prevPage.addEventListener('click', () => {
    if (state.page > 1) runSearch(state.page - 1);
});

els.nextPage.addEventListener('click', () => {
    if (state.page < state.totalPages) runSearch(state.page + 1);
});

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
    if (e.key === '/' && document.activeElement !== els.searchInput && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
        return;
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && state.items.length > 0 && document.activeElement?.tagName !== 'INPUT') {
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

// Reagieren, wenn Einstellungen gespeichert wurden
browser.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    const relevant = [
        'apiKey', 'baseUrl', 'apiPathPrefix', 'authHeaderName', 'authHeaderPrefix',
        'timeoutSeconds', 'pageSize', 'displayName', 'defaultSort', 'defaultDirection',
        'preferPlainText', 'advancedSearch', 'maxRefineItems',
    ];
    if (relevant.some((key) => key in changes)) {
        const ok = await initClient();
        if (ok && (changes.apiKey || changes.baseUrl || changes.apiPathPrefix || changes.pageSize || changes.defaultSort || changes.defaultDirection || changes.advancedSearch || changes.maxRefineItems)) {
            runSearch(1);
        } else if (state.selectedMessage && changes.preferPlainText) {
            renderMessageDetail(state.selectedMessage);
        }
    }
});

async function bootstrap() {
    if (els.addonVersion && typeof browser !== 'undefined' && browser.runtime?.getManifest) {
        els.addonVersion.textContent = `v${browser.runtime.getManifest().version}`;
    }
    const storedSaved = await browser.storage.local.get(['savedSearches']);
    if (Array.isArray(storedSaved.savedSearches)) {
        state.savedSearches = storedSaved.savedSearches;
        renderSavedSearches();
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
