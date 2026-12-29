const HTML_ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

export const DEFAULT_BRAND_NAME = 'ERP4U';

/** Escapes HTML special characters before interpolating values into email HTML bodies. */
export function escapeBrandHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch]);
}

/** Replaces CR/LF sequences with spaces and trims so email headers/subjects cannot suffer newline injection. */
export function stripEmailNewlines(value: unknown): string {
    return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

/** Resolves tenant display name for outgoing email headers/subjects/bodies, defaulting to ERP4U when blank. */
export function resolveEmailBrandName(companyName: unknown): string {
    return stripEmailNewlines(companyName) || DEFAULT_BRAND_NAME;
}
