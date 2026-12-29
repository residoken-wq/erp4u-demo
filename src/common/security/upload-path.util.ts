/** Input has already been decoded once. Reject residual escapes and Windows aliases. */
export function isProtectedUploadPath(pathname: string): boolean {
  return /%[0-9a-f]{2}/i.test(pathname) || pathname.split(/[\\/]/).some(segment =>
    segment === '..' || /^_originals[. ]*$/i.test(segment));
}
