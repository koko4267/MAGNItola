/* global module */
function isSoundCloudApiUrl(url) {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    (url.origin === 'https://api-v2.soundcloud.com' || url.origin === 'https://api.soundcloud.com')
  );
}

if (typeof module !== 'undefined') module.exports = { isSoundCloudApiUrl };
