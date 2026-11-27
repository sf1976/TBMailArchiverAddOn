/**
 * Hilfsfunktionen zum Parsen von E-Mail-Adressen und Erstellen von
 * Thunderbird Compose-Payloads (browser.compose.beginNew).
 */

/**
 * Zerlegt einen Adress-String wie '"Max Mustermann" <max@example.com>' oder 'max@example.com'
 * in { name, email, formatted }.
 */
export function parseAddress(raw) {
    if (!raw) {
        return { name: '', email: '', formatted: '' };
    }
    if (typeof raw === 'object' && raw !== null) {
        const email = String(raw.email || raw.address || '').trim();
        const name = String(raw.name || raw.displayName || '').trim();
        return {
            name,
            email,
            formatted: name && email ? `${name} <${email}>` : (email || name),
        };
    }

    const text = String(raw).trim();
    const match = text.match(/^(?:"?([^"<]*?)"?\s*)?<([^<>\s]+@[^<>\s]+)>$/);
    if (match) {
        const name = (match[1] || '').trim().replace(/^["']|["']$/g, '');
        const email = match[2].trim();
        return {
            name,
            email,
            formatted: name ? `${name} <${email}>` : email,
        };
    }

    const bareEmail = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
    if (bareEmail) {
        const email = bareEmail[0].trim();
        return { name: '', email, formatted: email };
    }

    return { name: text, email: '', formatted: text };
}

/**
 * Normalisiert eine Liste (Array oder kommaseparierter String) von Adressen.
 */
export function parseAddressList(value) {
    if (!value) {
        return [];
    }
    const entries = Array.isArray(value)
        ? value
        : String(value).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);

    const seen = new Set();
    const result = [];
    for (const entry of entries) {
        const parsed = parseAddress(entry);
        const key = (parsed.email || parsed.formatted).toLowerCase();
        if (!key || seen.has(key)) {
            continue;
        }
        seen.add(key);
        result.push(parsed);
    }
    return result;
}

export function extractSender(message) {
    if (!message) {
        return { name: '', email: '', formatted: '' };
    }
    const raw = message.from ?? message.sender ?? message.fromAddress ?? '';
    if (typeof raw === 'string' && message.fromName && !raw.includes('<')) {
        return parseAddress(`${message.fromName} <${raw}>`);
    }
    return parseAddress(raw);
}

export function formatQuotePlainText(message) {
    const sender = extractSender(message);
    const dateVal = message.sentDate || message.receivedDate || '';
    const dateStr = dateVal ? new Date(dateVal).toLocaleString('de-DE') : 'unbekanntes Datum';
    const subject = message.subject || '(Kein Betreff)';
    const body = String(message.textBody || stripHtmlToText(message.htmlBody || '')).trim();
    const quotedLines = body
        ? body.split(/\r?\n/).map((line) => `> ${line}`).join('\n')
        : '>';

    return `\n\nAm ${dateStr} schrieb ${sender.formatted || 'Unbekannt'} (${subject}):\n${quotedLines}`;
}

export function stripHtmlToText(html) {
    if (!html) {
        return '';
    }
    return String(html)
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function normalizeExcludeSet(excludeEmail) {
    return new Set(
        parseAddressList(excludeEmail)
            .map((a) => a.email.toLowerCase())
            .filter(Boolean)
    );
}

/**
 * Erstellt die Details für browser.compose.beginNew(null, details).
 * mode: 'new_to_sender' | 'reply' | 'reply_all' | 'forward'
 */
export function buildComposeDetails(message, mode = 'new_to_sender', options = {}) {
    const sender = extractSender(message);
    const includeQuote = options.includeQuote !== false;
    const replyPrefix = String(options.replyPrefix || 'Re:').trim() || 'Re:';
    const forwardPrefix = String(options.forwardPrefix || 'Fwd:').trim() || 'Fwd:';
    const rawSubject = String(message?.subject || '').trim();
    const stripPrefix = (prefixRe, text) => text.replace(prefixRe, '').trim();

    if (mode === 'new_to_sender') {
        return {
            to: sender.formatted ? [sender.formatted] : [],
            subject: '',
            plainTextBody: '',
            isPlainText: false,
        };
    }

    if (mode === 'reply' || mode === 'reply_all') {
        const cleanSubj = stripPrefix(/^(re|aw):\s*/i, rawSubject);
        const subject = cleanSubj ? `${replyPrefix} ${cleanSubj}` : replyPrefix;

        const to = sender.formatted ? [sender.formatted] : [];
        let cc = [];
        if (mode === 'reply_all') {
            const ownEmails = normalizeExcludeSet(options.excludeEmail);
            const senderEmail = sender.email.toLowerCase();
            const allRecipients = [
                ...parseAddressList(message?.to),
                ...parseAddressList(message?.cc),
            ];
            cc = allRecipients
                .filter((addr) => {
                    const lower = addr.email.toLowerCase();
                    return lower && lower !== senderEmail && !ownEmails.has(lower);
                })
                .map((addr) => addr.formatted);
        }

        const details = {
            to,
            subject,
            isPlainText: true,
            plainTextBody: includeQuote ? formatQuotePlainText(message) : '',
        };
        if (cc.length > 0) {
            details.cc = cc;
        }
        return details;
    }

    if (mode === 'forward') {
        const cleanSubj = stripPrefix(/^(fwd|wg):\s*/i, rawSubject);
        const subject = cleanSubj ? `${forwardPrefix} ${cleanSubj}` : forwardPrefix;
        const dateVal = message?.sentDate || message?.receivedDate || '';
        const dateStr = dateVal ? new Date(dateVal).toLocaleString('de-DE') : '';
        const toList = parseAddressList(message?.to).map((a) => a.formatted).join(', ');
        const body = String(message?.textBody || stripHtmlToText(message?.htmlBody || '')).trim();
        const headerBlock = [
            '\n\n-------- Weitergeleitete Nachricht (aus Mail-Archiver) --------',
            `Von: ${sender.formatted || 'Unbekannt'}`,
            dateStr ? `Datum: ${dateStr}` : null,
            toList ? `An: ${toList}` : null,
            `Betreff: ${rawSubject || '(Kein Betreff)'}`,
            '',
            body,
        ].filter((line) => line !== null).join('\n');

        return {
            to: [],
            subject,
            isPlainText: true,
            plainTextBody: headerBlock,
        };
    }

    return {
        to: sender.formatted ? [sender.formatted] : [],
        subject: '',
    };
}
