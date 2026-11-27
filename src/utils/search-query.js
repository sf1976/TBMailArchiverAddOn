/**
 * Parser & Matcher für erweiterte Suchsyntax im Mail-Archiver:
 * - "Begriff Begriff"       -> exakte Phrase (Groß-/Kleinschreibung ignoriert)
 * - -Begriff                -> Begriff ausschließen
 * - -"Begriff Begriff"      -> exakte Phrase ausschließen
 * - from:wert / -from:wert  -> Absender ein-/ausschließen
 * - to:wert / -to:wert      -> Empfänger ein-/ausschließen
 * - subject:wert / -subject:wert -> Betreff ein-/ausschließen
 */

function stripHtmlBasic(html) {
    if (!html) return '';
    return String(html)
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"');
}

function normalizeWhitespace(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Zerlegt eine Benutzereingabe in strukturierte Suchregeln und eine saubere Server-Query.
 */
export function parseSearchQuery(rawInput = '') {
    const raw = String(rawInput || '').trim();
    const result = {
        raw,
        includeTerms: [],
        includePhrases: [],
        excludeTerms: [],
        excludePhrases: [],
        fieldIncludes: { from: [], to: [], subject: [] },
        fieldExcludes: { from: [], to: [], subject: [] },
        apiQuery: '',
        hasRefinement: false,
    };

    if (!raw) {
        return result;
    }

    // Token-Muster:
    // Optional "-" + optional "(from|to|subject):" + entweder "Phrase in Anführungszeichen" oder einzelnes Wort
    const tokenRe = /(-)?(?:(from|to|subject):)?(?:"([^"]*)"|'([^']*)'|(\S+))/gi;
    const apiParts = [];
    let match;

    while ((match = tokenRe.exec(raw)) !== null) {
        const isNegated = Boolean(match[1]);
        const field = match[2] ? match[2].toLowerCase() : null;
        const quotedDouble = match[3];
        const quotedSingle = match[4];
        const bare = match[5];
        const isQuoted = quotedDouble !== undefined || quotedSingle !== undefined;
        const value = (quotedDouble ?? quotedSingle ?? bare ?? '').trim();

        if (!value) {
            continue;
        }

        if (field) {
            if (isNegated) {
                result.fieldExcludes[field].push(value);
                result.hasRefinement = true;
            } else {
                result.fieldIncludes[field].push(value);
                if (isQuoted || field === 'subject' || field === 'to') {
                    result.hasRefinement = true;
                }
                // Für die Server-API nur den Suchwert mitgeben (bei from: auch als from:wert falls ohne Leerzeichen)
                if (field === 'from' && !/\s/.test(value)) {
                    apiParts.push(`from:${value}`);
                } else {
                    apiParts.push(value);
                }
            }
            continue;
        }

        if (isNegated) {
            result.hasRefinement = true;
            if (isQuoted) {
                result.excludePhrases.push(value);
            } else {
                result.excludeTerms.push(value);
            }
            continue;
        }

        if (isQuoted) {
            result.includePhrases.push(value);
            result.hasRefinement = true;
            apiParts.push(value);
        } else {
            result.includeTerms.push(value);
            apiParts.push(value);
        }
    }

    result.apiQuery = apiParts.join(' ').trim();
    return result;
}

/**
 * Prüft, ob eine E-Mail (Suchtreffer aus der API) alle geparsten Suchregeln erfüllt.
 */
export function matchesSearchQuery(email, parsed) {
    if (!parsed || !parsed.hasRefinement) {
        return true;
    }

    const subject = normalizeWhitespace(email?.subject || '');
    const from = normalizeWhitespace(email?.from || '');
    const to = normalizeWhitespace([email?.to, email?.cc].filter(Boolean).join(' '));
    const folder = normalizeWhitespace(email?.folder || '');
    const bodySource = [
        email?.snippet,
        email?.preview,
        email?.bodyPreview,
        email?.textBody,
        email?.htmlBody ? stripHtmlBasic(email.htmlBody) : '',
    ].filter(Boolean).join(' ');
    const body = normalizeWhitespace(bodySource);
    const hasBodyText = body.length > 0;
    const haystack = normalizeWhitespace([subject, from, to, folder, body].filter(Boolean).join(' '));

    // 1. Feld-Ausschlüsse (-from:, -to:, -subject:)
    for (const val of parsed.fieldExcludes.from) {
        if (from.includes(normalizeWhitespace(val))) return false;
    }
    for (const val of parsed.fieldExcludes.to) {
        if (to.includes(normalizeWhitespace(val))) return false;
    }
    for (const val of parsed.fieldExcludes.subject) {
        if (subject.includes(normalizeWhitespace(val))) return false;
    }

    // 2. Allgemeine Ausschlüsse (-Begriff und -"Begriff Begriff")
    for (const term of parsed.excludeTerms) {
        const needle = normalizeWhitespace(term);
        if (needle && haystack.includes(needle)) {
            return false;
        }
    }
    for (const phrase of parsed.excludePhrases) {
        const needle = normalizeWhitespace(phrase);
        if (needle && haystack.includes(needle)) {
            return false;
        }
    }

    // 3. Feld-Einschlüsse (from:, to:, subject:)
    for (const val of parsed.fieldIncludes.from) {
        if (!from.includes(normalizeWhitespace(val))) return false;
    }
    for (const val of parsed.fieldIncludes.to) {
        if (!to.includes(normalizeWhitespace(val))) return false;
    }
    for (const val of parsed.fieldIncludes.subject) {
        if (!subject.includes(normalizeWhitespace(val))) return false;
    }

    // 4. Exakte Phrasen ("Begriff Begriff")
    for (const phrase of parsed.includePhrases) {
        const needle = normalizeWhitespace(phrase);
        if (!needle) continue;
        if (haystack.includes(needle)) {
            continue;
        }
        // Wenn die API-Liste überhaupt keinen Body/Snippet mitgeliefert hat,
        // nicht fälschlich Treffer verwerfen, die der Server im Body gefunden hat.
        if (hasBodyText) {
            return false;
        }
        // Ohne Body-Text zumindest prüfen, ob überhaupt ein Wort in den Metadaten vorkommt,
        // sonst dem Server-Treffer vertrauen.
    }

    // 5. Positive Einzelbegriffe (nur streng prüfen, wenn Body vorhanden ist)
    if (hasBodyText) {
        for (const term of parsed.includeTerms) {
            const needle = normalizeWhitespace(term);
            if (needle && !haystack.includes(needle)) {
                return false;
            }
        }
    }

    return true;
}
