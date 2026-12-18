/* global module */
function isSoundCloudApiUrl(url) {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    (url.origin === 'https://api-v2.soundcloud.com' || url.origin === 'https://api.soundcloud.com')
  );
}

function normalizeSoundCloudUrl(value) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/^(?:www|m)\./, '');
  const pathname = url.pathname.replace(/\/+$/, '');
  if (!['http:', 'https:'].includes(url.protocol) || host !== 'soundcloud.com' || !pathname) return null;
  return `https://${host}${pathname}`;
}

if (typeof module !== 'undefined') module.exports = { isSoundCloudApiUrl, normalizeSoundCloudUrl };
