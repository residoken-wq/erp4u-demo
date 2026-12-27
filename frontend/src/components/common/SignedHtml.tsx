import React, { useEffect, useState } from 'react';
import { resolveFileHref } from '../../utils/privateFile';
import { resolveHtmlFiles } from '../../utils/signedHtml';
import SafeHtml, { type SafeHtmlProps } from './SafeHtml';

export function signHtml(html: string, strict = false) {
  return resolveHtmlFiles(html, resolveFileHref, strict);
}

export function useSignedHtml(html: string) {
  const [result, setResult] = useState<{ source: string; html: string }>();
  useEffect(() => {
    if (!html.includes('/api/files/')) return;
    let active = true;
    void signHtml(html).then(value => {
      if (active) setResult({ source: html, html: value });
    });
    return () => { active = false; };
  }, [html]);

  if (!html.includes('/api/files/')) return html;
  return result?.source === html ? result.html : '';
}

export default function SignedHtml({ html, ...props }: SafeHtmlProps) {
  const signed = useSignedHtml(html ?? '');
  return <SafeHtml {...props} html={signed} />;
}
