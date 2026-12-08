/**
 * Erkennt und synchronisiert das effektive Design (hell / dunkel),
 * inklusive Erkennung des aktiven Thunderbird-Themes (browser.theme.getCurrent)
 * sowie OS-Systemeinstellung (prefers-color-scheme).
 */

function parseCssColorToRgb(color) {
    if (!color) return null;
    if (Array.isArray(color) && color.length >= 3) {
        return [Number(color[0]) || 0, Number(color[1]) || 0, Number(color[2]) || 0];
    }
    const str = String(color).trim().toLowerCase();
    if (!str) return null;

    // #rgb oder #rrggbb
    const hexMatch = str.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
        const hex = hexMatch[1];
        if (hex.length === 3) {
            return [
                Number.parseInt(hex[0] + hex[0], 16),
                Number.parseInt(hex[1] + hex[1], 16),
                Number.parseInt(hex[2] + hex[2], 16),
            ];
        }
        return [
            Number.parseInt(hex.slice(0, 2), 16),
            Number.parseInt(hex.slice(2, 4), 16),
            Number.parseInt(hex.slice(4, 6), 16),
        ];
    }

    // rgb(...) oder rgba(...)
    const rgbMatch = str.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/);
    if (rgbMatch) {
        return [
            Number.parseFloat(rgbMatch[1]) || 0,
            Number.parseFloat(rgbMatch[2]) || 0,
            Number.parseFloat(rgbMatch[3]) || 0,
        ];
    }

    return null;
}

/**
 * Berechnet relative wahrgenommene Helligkeit (0 = schwarz, 1 = weiß).
 */
export function colorLuminance(color) {
    const rgb = parseCssColorToRgb(color);
    if (!rgb) return null;
    const [r, g, b] = rgb.map((c) => Math.max(0, Math.min(255, c)) / 255);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Ermittelt aus einem Thunderbird-Theme-Objekt, ob es ein dunkles Design ist.
 * Gibt 'dark', 'light' oder null (unbestimmt) zurück.
 */
export function detectThunderbirdThemeMode(themeObj) {
    const colors = themeObj?.colors;
    if (!colors || typeof colors !== 'object') {
        return null;
    }

    // Hintergrundfarben nach Aussagekraft priorisiert prüfen
    const bgCandidates = [
        colors.popup,
        colors.ntp_background,
        colors.toolbar,
        colors.frame,
        colors.sidebar,
    ];
    for (const candidate of bgCandidates) {
        const lum = colorLuminance(candidate);
        if (lum !== null) {
            return lum < 0.45 ? 'dark' : 'light';
        }
    }

    // Fallback: Textfarbe (helle Schrift deutet auf dunkles Theme hin)
    const textCandidates = [
        colors.popup_text,
        colors.toolbar_text,
        colors.tab_background_text,
        colors.sidebar_text,
    ];
    for (const candidate of textCandidates) {
        const lum = colorLuminance(candidate);
        if (lum !== null) {
            return lum > 0.55 ? 'dark' : 'light';
        }
    }

    return null;
}

/**
 * Bestimmt das effektive Theme ('light' | 'dark') anhand Benutzereinstellung,
 * aktivem Thunderbird-Theme und OS-Präferenz.
 */
export async function resolveEffectiveTheme(preference = 'system') {
    const pref = String(preference || 'system').toLowerCase();
    if (pref === 'dark' || pref === 'light') {
        return pref;
    }

    try {
        if (typeof globalThis.browser !== 'undefined' && typeof globalThis.browser.theme?.getCurrent === 'function') {
            const tbTheme = await globalThis.browser.theme.getCurrent();
            const detected = detectThunderbirdThemeMode(tbTheme);
            if (detected) {
                return detected;
            }
        }
    } catch (_) {
        // Fallback auf prefers-color-scheme
    }

    if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.matchMedia === 'function') {
        return globalThis.window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }

    return 'light';
}

export async function applyResolvedTheme(preference = 'system', doc = globalThis.document) {
    const pref = String(preference || 'system').toLowerCase();
    const resolved = await resolveEffectiveTheme(pref);
    if (doc?.documentElement) {
        doc.documentElement.setAttribute('data-theme', pref);
        doc.documentElement.setAttribute('data-resolved-theme', resolved);
    }
    return resolved;
}

/**
 * Registriert Listener auf Thunderbird-Theme-Wechsel und OS-Dark-Mode-Wechsel.
 */
export function watchSystemThemeChanges(onThemeChange) {
    const cleanups = [];

    if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.matchMedia === 'function') {
        const mq = globalThis.window.matchMedia('(prefers-color-scheme: dark)');
        const handler = () => onThemeChange();
        if (typeof mq.addEventListener === 'function') {
            mq.addEventListener('change', handler);
            cleanups.push(() => mq.removeEventListener('change', handler));
        }
    }

    if (typeof globalThis.browser !== 'undefined' && globalThis.browser.theme?.onUpdated?.addListener) {
        const tbHandler = () => onThemeChange();
        globalThis.browser.theme.onUpdated.addListener(tbHandler);
        cleanups.push(() => {
            try {
                globalThis.browser.theme.onUpdated.removeListener(tbHandler);
            } catch (_) {}
        });
    }

    return () => {
        for (const fn of cleanups) {
            try { fn(); } catch (_) {}
        }
    };
}
