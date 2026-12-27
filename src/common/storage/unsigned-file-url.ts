/** Accept a parsed attribute or URL, so apostrophes in the filename stay intact. */
export function unsignedFileUrl(url: string): string {
    return url.replace(/^(?:https?:\/\/[^/]+)?\/api\/files\/s\/([^?#]+)\?.*$/i, '/api/files/$1');
}
