export function normalizeWebsiteUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    if (!value || /^[/?#]/.test(value) || /[\s\\]/.test(value)) return null;

    const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
    const hostWithPort = /^[\w-]+(?:\.[\w-]+)+:\d+(?:[/?#]|$)/.test(value);
    if (hasScheme && !hostWithPort && !/^https?:\/\/[^/]/i.test(value)) return null;

    try {
        const url = new URL(hasScheme && !hostWithPort ? value : 'https://' + value);
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
        return url.href;
    } catch {
        return null;
    }
}

export function buildWebsiteLink(base: unknown, path: string): string | null {
    const website = normalizeWebsiteUrl(base);
    if (!website) return null;
    const url = new URL(website);
    url.search = '';
    url.hash = '';
    url.pathname = (url.pathname + '/' + path).replace(/\/{2,}/g, '/');
    return url.href;
}
