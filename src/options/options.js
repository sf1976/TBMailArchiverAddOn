import { MailArchiverClient, normalizeBaseUrl } from '../api/mailarchiver-client.js';
import {
    exportSettingsPayload,
    loadSettings,
    parseImportedSettingsPayload,
    resetSettings,
    saveSettings,
} from '../storage/settings.js';

const form = document.getElementById('settings-form');
const baseUrlInput = document.getElementById('base-url');
const webUiUrlInput = document.getElementById('web-ui-url');
const apiPathPrefixInput = document.getElementById('api-path-prefix');
const authHeaderNameInput = document.getElementById('auth-header-name');
const authHeaderPrefixInput = document.getElementById('auth-header-prefix');
const timeoutSecondsInput = document.getElementById('timeout-seconds');
const apiKeyInput = document.getElementById('api-key');
const toggleKeyBtn = document.getElementById('toggle-key');

const displayNameInput = document.getElementById('display-name');
const pageSizeSelect = document.getElementById('page-size');
const defaultSortSelect = document.getElementById('default-sort');
const defaultDirectionSelect = document.getElementById('default-direction');
const autoLoadCheckbox = document.getElementById('auto-load');
const preferPlainCheckbox = document.getElementById('prefer-plain');
const advancedSearchCheckbox = document.getElementById('advanced-search');
const maxRefineItemsSelect = document.getElementById('max-refine-items');

const ownEmailInput = document.getElementById('own-email');
const replyPrefixInput = document.getElementById('reply-prefix');
const forwardPrefixInput = document.getElementById('forward-prefix');
const includeQuoteCheckbox = document.getElementById('include-quote');

const exportTemplateBtn = document.getElementById('export-template-btn');
const exportFullBtn = document.getElementById('export-full-btn');
const importBtn = document.getElementById('import-btn');
const importFileInput = document.getElementById('import-file');
const resetBtn = document.getElementById('reset-btn');

const testBtn = document.getElementById('test-btn');
const statusBox = document.getElementById('status-box');
const webLink = document.getElementById('mailarchiv-web-link');
const httpSsoWarning = document.getElementById('http-sso-warning');

function showStatus(text, isError = false) {
    statusBox.textContent = text;
    statusBox.classList.remove('hidden', 'is-success', 'is-error');
    statusBox.classList.add(isError ? 'is-error' : 'is-success');
}

function updateWebLink() {
    const webUi = normalizeBaseUrl(webUiUrlInput.value);
    const apiBase = normalizeBaseUrl(baseUrlInput.value);
    const target = webUi || apiBase;
    if (target) {
        webLink.href = `${target}/ApiKeys`;
        webLink.textContent = `${target}/ApiKeys`;
    } else {
        webLink.href = '#';
        webLink.textContent = 'Mail-Archiver Web-Portal (HTTPS-URL oben eintragen)';
    }

    if (httpSsoWarning) {
        const isPlainHttp = Boolean(target && target.toLowerCase().startsWith('http://'));
        httpSsoWarning.classList.toggle('hidden', !isPlainHttp);
    }
}

function populateForm(settings) {
    baseUrlInput.value = settings.baseUrl;
    webUiUrlInput.value = settings.webUiUrl;
    apiPathPrefixInput.value = settings.apiPathPrefix;
    authHeaderNameInput.value = settings.authHeaderName;
    authHeaderPrefixInput.value = settings.authHeaderPrefix;
    timeoutSecondsInput.value = String(settings.timeoutSeconds);
    apiKeyInput.value = settings.apiKey;

    displayNameInput.value = settings.displayName;
    pageSizeSelect.value = String(settings.pageSize);
    defaultSortSelect.value = settings.defaultSort;
    defaultDirectionSelect.value = settings.defaultDirection;
    autoLoadCheckbox.checked = settings.autoLoadOnOpen;
    preferPlainCheckbox.checked = settings.preferPlainText;
    advancedSearchCheckbox.checked = settings.advancedSearch;
    maxRefineItemsSelect.value = String(settings.maxRefineItems);

    ownEmailInput.value = settings.ownEmail;
    replyPrefixInput.value = settings.replyPrefix;
    forwardPrefixInput.value = settings.forwardPrefix;
    includeQuoteCheckbox.checked = settings.includeQuoteOnReply;
    updateWebLink();
}

function collectFormValues() {
    return {
        baseUrl: baseUrlInput.value.trim(),
        webUiUrl: webUiUrlInput.value.trim(),
        apiPathPrefix: apiPathPrefixInput.value.trim(),
        authHeaderName: authHeaderNameInput.value.trim(),
        authHeaderPrefix: authHeaderPrefixInput.value.trim(),
        timeoutSeconds: Number.parseInt(timeoutSecondsInput.value, 10) || 15,
        apiKey: apiKeyInput.value.trim(),

        displayName: displayNameInput.value.trim(),
        pageSize: Number.parseInt(pageSizeSelect.value, 10) || 25,
        defaultSort: defaultSortSelect.value,
        defaultDirection: defaultDirectionSelect.value,
        autoLoadOnOpen: autoLoadCheckbox.checked,
        preferPlainText: preferPlainCheckbox.checked,
        advancedSearch: advancedSearchCheckbox.checked,
        maxRefineItems: Number.parseInt(maxRefineItemsSelect.value, 10) || 500,

        ownEmail: ownEmailInput.value.trim(),
        replyPrefix: replyPrefixInput.value.trim(),
        forwardPrefix: forwardPrefixInput.value.trim(),
        includeQuoteOnReply: includeQuoteCheckbox.checked,
    };
}

async function init() {
    const settings = await loadSettings();
    populateForm(settings);
    const metaEl = document.getElementById('addon-meta');
    if (metaEl && typeof browser !== 'undefined' && browser.runtime?.getManifest) {
        const mf = browser.runtime.getManifest();
        const updateUrl = mf?.browser_specific_settings?.gecko?.update_url || '';
        metaEl.textContent = updateUrl
            ? `Version ${mf.version} · Auto-Update aktiv (${updateUrl})`
            : `Version ${mf.version} · Manuelle Updates`;
    }
}

baseUrlInput.addEventListener('input', updateWebLink);
webUiUrlInput.addEventListener('input', updateWebLink);

toggleKeyBtn.addEventListener('click', () => {
    const isPassword = apiKeyInput.type === 'password';
    apiKeyInput.type = isPassword ? 'text' : 'password';
    toggleKeyBtn.textContent = isPassword ? 'Verbergen' : 'Anzeigen';
});

function downloadJsonFile(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
}

exportTemplateBtn.addEventListener('click', () => {
    const payload = exportSettingsPayload(collectFormValues(), { includeApiKey: false });
    downloadJsonFile(payload, 'mail-archiver-vorlage.json');
    showStatus('Vorlage ohne API-Key wurde als JSON exportiert.');
});

exportFullBtn.addEventListener('click', () => {
    const payload = exportSettingsPayload(collectFormValues(), { includeApiKey: true });
    downloadJsonFile(payload, 'mail-archiver-backup.json');
    showStatus('Vollständiges Backup (inkl. API-Key) wurde als JSON exportiert.');
});

importBtn.addEventListener('click', () => {
    importFileInput.value = '';
    importFileInput.click();
});

importFileInput.addEventListener('change', async () => {
    const file = importFileInput.files?.[0];
    if (!file) return;
    try {
        const text = await file.text();
        const imported = parseImportedSettingsPayload(text);
        // Bestehenden API-Key beibehalten, falls die importierte Vorlage keinen enthält
        if (!imported.apiKey && apiKeyInput.value.trim()) {
            imported.apiKey = apiKeyInput.value.trim();
        }
        populateForm(imported);
        showStatus('Konfiguration geladen. Bitte prüfen und auf „Einstellungen speichern“ klicken.');
    } catch (err) {
        showStatus(`Import fehlgeschlagen: ${err?.message || 'Ungültige Datei'}`, true);
    }
});

resetBtn.addEventListener('click', async () => {
    const defaults = await resetSettings();
    populateForm(defaults);
    showStatus('Alle Einstellungen wurden auf die Standardwerte zurückgesetzt.');
});

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = collectFormValues();
    if (!normalizeBaseUrl(values.baseUrl)) {
        showStatus('Bitte eine gültige Server-URL (mit http:// oder https://) eintragen.', true);
        return;
    }

    const saved = await saveSettings(values);
    populateForm(saved);
    showStatus('Einstellungen wurden gespeichert.');
});

testBtn.addEventListener('click', async () => {
    const values = collectFormValues();
    const baseUrl = normalizeBaseUrl(values.baseUrl);
    if (!baseUrl) {
        showStatus('Bitte zuerst eine gültige Server-URL eintragen.', true);
        return;
    }
    if (!values.apiKey) {
        showStatus('Bitte zuerst einen persönlichen API-Key eintragen.', true);
        return;
    }

    testBtn.disabled = true;
    testBtn.textContent = 'Prüfe…';
    try {
        const client = new MailArchiverClient({
            baseUrl,
            apiPathPrefix: values.apiPathPrefix,
            authHeaderName: values.authHeaderName,
            authHeaderPrefix: values.authHeaderPrefix,
            apiKey: values.apiKey,
            timeoutMs: values.timeoutSeconds * 1000,
        });
        const result = await client.testConnection();
        const names = result.accounts
            .map((acc) => acc.emailAddress || acc.email || acc.name || acc.id)
            .filter(Boolean)
            .slice(0, 5);
        const suffix = names.length ? ` (${names.join(', ')})` : '';
        showStatus(`Verbindung erfolgreich! ${result.accountCount} Postfach/Postfächer verfügbar${suffix}.`);
    } catch (err) {
        showStatus(err.message || 'Verbindung fehlgeschlagen.', true);
    } finally {
        testBtn.disabled = false;
        testBtn.textContent = 'Verbindung testen';
    }
});

init();
