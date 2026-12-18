// Utility functions

function sanitizeFileName(name, maxLength) {
  return (name || 'Track')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .replace(/[\x00-\x1f]/g, '')
    .trim()
    .replace(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?= *\.)/i, '$1_')
    .slice(0, maxLength)
    .replace(/[\uD800-\uDBFF]$/, '')
    .replace(/[. ]+$/, '');
}

function sanitizeFolderName(name) {
  if (!name || typeof name !== 'string') return '';
  const clean = sanitizeFileName(name, 255);
  return clean.replace(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i, '$1_');
}

function getCoverArtUrl(url) {
  return url ? url.replace('-large', '-t500x500') : null;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function retryDelay(ms, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

// Fetch with exponential backoff and jitter
async function fetchWithRetry(
  url,
  options = {},
  retries = window.APP_CONFIG?.MAX_FETCH_RETRIES || 3,
  baseDelayMs = window.APP_CONFIG?.RETRY_BASE_DELAY_MS || 800
) {
  const maxJitter = window.APP_CONFIG?.RETRY_JITTER_MS ?? 200;
  const { signal } = options;
  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      const response = await fetch(url, options);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= retries) return response;
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      signal?.throwIfAborted();
      if (attempt >= retries) throw error;
    }
    const jitter = Math.floor(Math.random() * maxJitter);
    await retryDelay(baseDelayMs * 2 ** (attempt - 1) + jitter, signal);
  }
}

window.sanitizeFileName = sanitizeFileName;
window.sanitizeFolderName = sanitizeFolderName;
window.getCoverArtUrl = getCoverArtUrl;
window.formatTime = formatTime;
window.fetchWithRetry = fetchWithRetry;
