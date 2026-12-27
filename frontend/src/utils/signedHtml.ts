// Template contents are inert: parsing does not request the unsigned images.
// Callers still sanitize the result before rendering.
export async function resolveHtmlFiles(
  html: string,
  resolve: (url: string) => Promise<string>,
  strict = false,
  doc: Document = document,
): Promise<string> {
  if (!html.includes('/api/files/')) return html;
  const template = doc.createElement('template');
  template.innerHTML = html;
  const pending = new Map<string, Promise<string>>();
  const nodes = template.content.querySelectorAll('img[src], a[href]');
  await Promise.all(Array.from(nodes, async node => {
    const attr = node.tagName === 'IMG' ? 'src' : 'href';
    const url = node.getAttribute(attr)?.trim();
    if (!url?.startsWith('/api/files/')) return;
    if (!pending.has(url)) pending.set(url, resolve(url));
    try {
      const href = await pending.get(url);
      if (!href) throw new Error('Missing file URL');
      node.setAttribute(attr, href);
    } catch (error) {
      if (strict) throw error;
      node.removeAttribute(attr);
    }
  }));
  return pending.size ? template.innerHTML : html;
}
