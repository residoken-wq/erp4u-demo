import { unsignedFileUrl } from '../storage/unsigned-file-url';
import * as sanitizeHtml from 'sanitize-html';

export const ALLOWED_TAGS = [
  'p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li',
  'h1', 'h2', 'h3', 'h4', 'blockquote', 'pre', 'code', 'span',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'img',
];

export const SANITIZER_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
  },
  allowedClasses: {
    '*': [/^ql-/, /^ck-/],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
  },
  transformTags: {
    a: (tagName, attribs) => {
      const href = (attribs.href || '').trim();
      // Only permit http, https, mailto (enforced by allowedSchemes, but double-check)
      if (!href || href.toLowerCase().startsWith('javascript:') || href.toLowerCase().startsWith('data:')) {
        return { tagName: '', attribs: {} };
      }
      return {
        tagName: 'a',
        attribs: {
          ...attribs,
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      };
    },
    img: (tagName, attribs) => {
      const src = unsignedFileUrl((attribs.src || '').trim());
      if (
        src.startsWith('/api/files/') ||
        src.startsWith('/uploads/') ||
        src.startsWith('http://') ||
        src.startsWith('https://')
      ) {
        // Disallow data: or javascript: or protocol-relative //
        if (src.toLowerCase().startsWith('data:') || src.toLowerCase().startsWith('javascript:')) {
          return { tagName: '', attribs: {} };
        }
        return {
          tagName: 'img',
          attribs: {
            src,
            ...(attribs.alt ? { alt: attribs.alt } : {}),
            ...(attribs.width ? { width: attribs.width } : {}),
            ...(attribs.height ? { height: attribs.height } : {}),
          },
        };
      }
      return { tagName: '', attribs: {} };
    },
  },
  allowedStyles: {},
};

/**
 * Sanitize user-provided HTML content on write.
 * Strips script, svg, style, on* attributes, javascript: and data: URIs.
 * Allowlist: p br b strong i em u s ul ol li h1-h4 blockquote pre code span table thead tbody tr th td a img.
 * Classes are restricted to Quill ('ql-') and CKEditor ('ck-') prefixes.
 */
export function sanitizeHtmlContent(content: string | null | undefined): string {
  if (!content) return '';
  return sanitizeHtml(content, SANITIZER_OPTIONS).trim();
}

// Apply the same policy to stored comments and legacy portal responses.
export function sanitizeCustomerComment(content: string): string {
  return sanitizeHtml(content, {
    ...SANITIZER_OPTIONS,
    transformTags: {
      ...SANITIZER_OPTIONS.transformTags,
      '*': (tagName, attribs) => {
        for (const attr of ['src', 'href']) {
          if (!attribs[attr]) continue;
          try {
            const url = new URL(attribs[attr], 'https://example.com');
            if (url.pathname.toLowerCase().startsWith('/api/files/')) delete attribs[attr];
          } catch {
            delete attribs[attr];
          }
        }
        return { tagName, attribs };
      },
    },
  }).trim();
}
