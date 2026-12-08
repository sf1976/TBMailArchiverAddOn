import { parseSearchQuery } from './search-query.js';

function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extrahiert alle positiven Suchbegriffe & Phrasen aus der Benutzereingabe (ohne -Ausschlüsse).
 */
export function extractHighlightTerms(rawQuery = '') {
    const parsed = parseSearchQuery(rawQuery);
    const terms = [
        ...parsed.includePhrases,
        ...parsed.includeTerms,
        ...parsed.fieldIncludes.subject,
        ...parsed.fieldIncludes.from,
        ...parsed.fieldIncludes.to,
    ]
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 2);

    // Längere Begriffe zuerst, damit Phrasen vor Einzelwörtern matchen
    return [...new Set(terms)].sort((a, b) => b.length - a.length);
}

export function buildHighlightRegex(terms) {
    if (!Array.isArray(terms) || terms.length === 0) {
        return null;
    }
    const pattern = terms.map(escapeRegExp).join('|');
    return new RegExp(`(${pattern})`, 'gi');
}

/**
 * Rendert Text sicher als DOM-Fragment mit <mark class="ma-hl"> Hervorhebungen (ohne innerHTML).
 */
export function renderHighlightedText(container, text, terms) {
    container.textContent = '';
    const str = String(text ?? '');
    const re = buildHighlightRegex(terms);
    if (!re || !str) {
        container.textContent = str;
        return;
    }

    let lastIndex = 0;
    let match;
    while ((match = re.exec(str)) !== null) {
        if (match.index > lastIndex) {
            container.appendChild(document.createTextNode(str.slice(lastIndex, match.index)));
        }
        const mark = document.createElement('mark');
        mark.className = 'ma-hl';
        mark.textContent = match[0];
        container.appendChild(mark);
        lastIndex = match.index + match[0].length;
        if (match[0].length === 0) break;
    }
    if (lastIndex < str.length) {
        container.appendChild(document.createTextNode(str.slice(lastIndex)));
    }
}

/**
 * Hebt Suchbegriffe sicher in HTML-Inhalten für ein sandboxed iframe hervor (nur in Textknoten).
 */
export function highlightHtmlString(html, terms) {
    const raw = String(html || '');
    const re = buildHighlightRegex(terms);
    if (!re || !raw || typeof DOMParser === 'undefined') {
        return raw;
    }
    try {
        const doc = new DOMParser().parseFromString(raw, 'text/html');
        const style = doc.createElement('style');
        style.textContent = 'mark.ma-hl{background:#fef08a;color:#000;padding:0 2px;border-radius:2px;}';
        (doc.head || doc.documentElement).appendChild(style);

        const skipTags = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TITLE', 'MARK']);
        const walker = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let node;
        while ((node = walker.nextNode())) {
            const parent = node.parentElement;
            if (!parent || skipTags.has(parent.tagName)) continue;
            if (node.nodeValue && re.test(node.nodeValue)) {
                textNodes.push(node);
            }
            re.lastIndex = 0;
        }

        for (const textNode of textNodes) {
            const text = textNode.nodeValue || '';
            const frag = doc.createDocumentFragment();
            let lastIdx = 0;
            let m;
            re.lastIndex = 0;
            while ((m = re.exec(text)) !== null) {
                if (m.index > lastIdx) {
                    frag.appendChild(doc.createTextNode(text.slice(lastIdx, m.index)));
                }
                const mark = doc.createElement('mark');
                mark.className = 'ma-hl';
                mark.textContent = m[0];
                frag.appendChild(mark);
                lastIdx = m.index + m[0].length;
                if (m[0].length === 0) break;
            }
            if (lastIdx < text.length) {
                frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
            }
            textNode.parentNode?.replaceChild(frag, textNode);
        }

        return '<!DOCTYPE html>' + doc.documentElement.outerHTML;
    } catch (_) {
        return raw;
    }
}

const DARK_MAIL_PREVIEW_CSS = [
    'html{color-scheme:dark;background:#fff !important;color:#111 !important;filter:invert(0.88) hue-rotate(180deg);min-height:100%;}',
    'body{background:transparent !important;margin:14px 16px;}',
    'img,picture,video,svg,canvas,iframe,[style*="background-image"]{filter:invert(1) hue-rotate(180deg);}',
    'mark.ma-hl{filter:invert(1) hue-rotate(180deg);background:#fde047 !important;color:#000 !important;padding:0 2px;border-radius:2px;}',
].join('');

const LIGHT_MAIL_BASE_CSS = 'html{color-scheme:light;}body{margin:14px 16px;}';

/**
 * Bereitet HTML-E-Mail-Inhalte für das sandboxed Vorschau-iframe auf:
 * optionales Suchbegriff-Highlighting + augenfreundliches Dark-Mode-Rendering.
 */
export function prepareHtmlForPreview(html, { terms = [], darkMode = false } = {}) {
    const raw = String(html || '');
    if (!raw) {
        return '';
    }

    let output = Array.isArray(terms) && terms.length > 0
        ? highlightHtmlString(raw, terms)
        : raw;

    const styleTag = `<style data-ma-preview-theme="${darkMode ? 'dark' : 'light'}">${darkMode ? DARK_MAIL_PREVIEW_CSS : LIGHT_MAIL_BASE_CSS}</style>`;

    if (/<\/head>/i.test(output)) {
        return output.replace(/<\/head>/i, `${styleTag}</head>`);
    }
    if (/<head[^>]*>/i.test(output)) {
        return output.replace(/<head[^>]*>/i, (m) => `${m}${styleTag}`);
    }
    if (/<html[^>]*>/i.test(output)) {
        return output.replace(/<html[^>]*>/i, (m) => `${m}<head>${styleTag}</head>`);
    }
    return `<!DOCTYPE html><html><head><meta charset="UTF-8">${styleTag}</head><body>${output}</body></html>`;
}
