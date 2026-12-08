/**
 * Leichtgewichtige Mehrsprachigkeit (Deutsch / Englisch) für Space, Options & Background.
 */

const DICT = {
    de: {
        subtitleDefault: 'Archivierte E-Mails durchsuchen',
        searchPlaceholder: 'Suchen: Begriff, "exakte Phrase", -ausschließen, from:absender@example.com …',
        searchBtn: 'Suchen',
        filterBtn: 'Filter',
        resetBtn: 'Zurücksetzen',
        settingsBtn: 'Einstellungen',
        range7d: 'Letzte 7 Tage',
        range30d: 'Letzte 30 Tage',
        rangeYear: 'Dieses Jahr',
        onlyAttachments: '📎 Nur mit Anhang',
        saveSearch: '★ Suche merken',
        accountLabel: 'Postfach',
        allAccounts: 'Alle Postfächer',
        directionLabel: 'Richtung',
        dirAll: 'Ein- & Ausgehend',
        dirIn: 'Eingehend',
        dirOut: 'Ausgehend',
        fromDate: 'Von Datum',
        toDate: 'Bis Datum',
        sortLabel: 'Sortierung',
        sortNewest: 'Neueste zuerst',
        sortOldest: 'Älteste zuerst',
        sortSubject: 'Betreff A–Z',
        sortFrom: 'Absender A–Z',
        prevBtn: 'Zurück',
        nextBtn: 'Weiter',
        emptyTitle: 'Keine E-Mail ausgewählt',
        emptyHint: 'Wähle links eine archivierte E-Mail aus, um Inhalt, Anhänge und Absender-Aktionen anzuzeigen.',
        btnNewToSender: 'Neue E-Mail an Absender',
        btnReply: 'Antworten',
        btnReplyAll: 'Allen antworten',
        btnForward: 'Weiterleiten',
        btnSearchSender: 'Alle Mails vom Absender',
        btnCopySender: 'Absender kopieren',
        btnPrint: 'Drucken',
        btnAsText: 'Als Text',
        btnAsHtml: 'Als HTML',
        btnMailDark: 'Mail dunkel',
        btnMailLight: 'Originalfarben',
        btnEml: '.eml laden',
        btnRefresh: 'Aktualisieren',
        btnLoadMore: 'Weitere Treffer durchsuchen',
        largeResultHint: 'Viele Treffer – grenze bei Bedarf per Zeitraum oder Filter ein:',
        pageFirstTitle: 'Erste Seite',
        pageLastTitle: 'Letzte Seite',
        pageInputTitle: 'Seitenzahl eingeben und Enter drücken',
        lblFrom: 'Von',
        lblTo: 'An',
        lblCc: 'CC',
        lblDate: 'Datum',
        lblFolder: 'Ordner',
        lblAttachments: 'Anhänge:',
        notConnected: 'Noch nicht verbunden:',
        openSettings: 'Einstellungen öffnen',
        ctxSearchSelection: 'Im Mail-Archiver suchen: "%s"',
        ctxSearchSender: 'Absender im Mail-Archiver suchen',
        // Options
        optTitle: 'Mail-Archiver – Einstellungen',
        optSub: 'Server-Profile, Darstellung, Sprache, Dark Mode, Antwortverhalten & Export konfigurieren.',
        secConnection: '1. Server-Profile & Verbindung',
        secDisplay: '2. Darstellung, Sprache & Suche',
        secCompose: '3. Antworten & Verfassen',
        secShare: '4. Konfiguration teilen / sichern',
        btnTest: 'Verbindung testen',
        btnSave: 'Einstellungen speichern',
    },
    en: {
        subtitleDefault: 'Search archived emails',
        searchPlaceholder: 'Search: term, "exact phrase", -exclude, from:sender@example.com …',
        searchBtn: 'Search',
        filterBtn: 'Filters',
        resetBtn: 'Reset',
        settingsBtn: 'Settings',
        range7d: 'Last 7 days',
        range30d: 'Last 30 days',
        rangeYear: 'This year',
        onlyAttachments: '📎 With attachment',
        saveSearch: '★ Save search',
        accountLabel: 'Account',
        allAccounts: 'All accounts',
        directionLabel: 'Direction',
        dirAll: 'Incoming & Outgoing',
        dirIn: 'Incoming',
        dirOut: 'Outgoing',
        fromDate: 'From date',
        toDate: 'To date',
        sortLabel: 'Sort by',
        sortNewest: 'Newest first',
        sortOldest: 'Oldest first',
        sortSubject: 'Subject A–Z',
        sortFrom: 'Sender A–Z',
        prevBtn: 'Prev',
        nextBtn: 'Next',
        emptyTitle: 'No email selected',
        emptyHint: 'Select an archived email on the left to view content, attachments and compose actions.',
        btnNewToSender: 'New email to sender',
        btnReply: 'Reply',
        btnReplyAll: 'Reply all',
        btnForward: 'Forward',
        btnSearchSender: 'All from sender',
        btnCopySender: 'Copy sender',
        btnPrint: 'Print',
        btnAsText: 'Plain text',
        btnAsHtml: 'HTML view',
        btnMailDark: 'Dark mail',
        btnMailLight: 'Original colors',
        btnEml: 'Download .eml',
        btnRefresh: 'Refresh',
        btnLoadMore: 'Scan more results',
        largeResultHint: 'Many results – narrow down by date range or filters:',
        pageFirstTitle: 'First page',
        pageLastTitle: 'Last page',
        pageInputTitle: 'Enter page number and press Enter',
        lblFrom: 'From',
        lblTo: 'To',
        lblCc: 'CC',
        lblDate: 'Date',
        lblFolder: 'Folder',
        lblAttachments: 'Attachments:',
        notConnected: 'Not connected:',
        openSettings: 'Open settings',
        ctxSearchSelection: 'Search in Mail-Archiver: "%s"',
        ctxSearchSender: 'Search sender in Mail-Archiver',
        // Options
        optTitle: 'Mail-Archiver – Settings',
        optSub: 'Configure server profiles, appearance, language, dark mode, compose options & export.',
        secConnection: '1. Server Profiles & Connection',
        secDisplay: '2. Appearance, Language & Search',
        secCompose: '3. Reply & Compose',
        secShare: '4. Share / Backup Configuration',
        btnTest: 'Test connection',
        btnSave: 'Save settings',
    },
};

export function resolveLanguage(pref = 'auto') {
    const clean = String(pref || 'auto').toLowerCase();
    if (clean === 'de' || clean === 'en') {
        return clean;
    }
    try {
        const uiLang = (typeof browser !== 'undefined' && browser.i18n?.getUILanguage?.())
            || (typeof navigator !== 'undefined' && navigator.language)
            || 'de';
        return String(uiLang).toLowerCase().startsWith('en') ? 'en' : 'de';
    } catch (_) {
        return 'de';
    }
}

export function t(key, langPref = 'auto') {
    const lang = resolveLanguage(langPref);
    return DICT[lang]?.[key] ?? DICT.de[key] ?? key;
}

export function applyI18n(root = document, langPref = 'auto') {
    const lang = resolveLanguage(langPref);
    if (root === document && document.documentElement) {
        document.documentElement.lang = lang;
    }
    root.querySelectorAll('[data-i18n]').forEach((el) => {
        const key = el.getAttribute('data-i18n');
        if (key) el.textContent = t(key, lang);
    });
    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (key) el.setAttribute('placeholder', t(key, lang));
    });
    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
        const key = el.getAttribute('data-i18n-title');
        if (key) el.setAttribute('title', t(key, lang));
    });
}
