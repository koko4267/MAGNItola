const clientIdStorageKey = 'magnitola_sc_client_id';

async function refreshSoundCloudClientId(signal) {
  const api = window.electronAPI;
  if (!api?.refreshSoundCloudClientId) return null;

  signal.throwIfAborted();
  const cancel = () => api.cancelClientRefresh();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const fresh = await api.refreshSoundCloudClientId();
    signal.throwIfAborted();
    if (fresh) localStorage.setItem(clientIdStorageKey, fresh);
    return fresh;
  } catch (err) {
    signal.throwIfAborted();
    console.warn('Failed to refresh SoundCloud client_id:', err);
    return null;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

async function requestSoundCloud(url, signal, trackAuthorization) {
  signal.throwIfAborted();
  const endpoint = new URL(url);
  if (!window.isSoundCloudApiUrl(endpoint)) throw new Error('invalidApiEndpoint');
  if (trackAuthorization) endpoint.searchParams.set('track_authorization', trackAuthorization);
  const cachedId = localStorage.getItem(clientIdStorageKey);
  const clientId = endpoint.searchParams.get('client_id') || cachedId || (await refreshSoundCloudClientId(signal));
  if (!clientId) throw new Error('soundCloudClientIdUnavailable');

  endpoint.searchParams.set('client_id', clientId);
  const options = { signal, referrerPolicy: 'no-referrer' };
  const response = await window.fetchWithRetry(endpoint.href, options);
  if (response.status !== 401) return response;

  await response.body?.cancel().catch(() => {});
  endpoint.searchParams.set('client_id', (await refreshSoundCloudClientId(signal)) || cachedId || clientId);
  return window.fetchWithRetry(endpoint.href, options);
}

function parseSoundCloudLink(value) {
  const url = URL.parse(value);
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    !['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error('invalidUrlError');
  }
  url.protocol = 'https:';
  return url;
}

// Likes can contain the same partial playlist entries as the playlist endpoint.
async function completePlaylist(tracks, signal) {
  if (!tracks.some((track) => track.id && !track.media?.transcodings)) return tracks;
  const byId = new Map();
  const missing = new Set();
  for (const track of tracks) {
    if (!track.id) continue;
    if (track.media?.transcodings) byId.set(track.id, track);
    else missing.add(track.id);
  }

  const ids = [...missing].filter((id) => !byId.has(id));
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const batch = encodeURIComponent(ids.slice(i, i + 50).join(','));
      const response = await requestSoundCloud('https://api-v2.soundcloud.com/tracks?ids=' + batch, signal);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const items = await response.json();
      if (!Array.isArray(items)) throw new Error('Invalid playlist tracks response');
      for (const track of items) byId.set(track.id, track);
    }
  } catch (error) {
    signal.throwIfAborted();
    throw new Error('playlistPageFailed', { cause: error });
  }
  return tracks.map((track) => (track.media?.transcodings ? track : byId.get(track.id) || track));
}

async function loadLikes(userId, signal) {
  const tracks = [];
  let likesUrl = `https://api-v2.soundcloud.com/users/${userId}/likes?limit=50`;
  const seenPages = new Set();

  while (likesUrl && !signal.aborted) {
    let lData;
    try {
      const page = new URL(likesUrl);
      page.searchParams.delete('client_id');
      page.searchParams.sort();
      if (seenPages.has(page.href)) throw new Error('Repeated likes page');
      seenPages.add(page.href);
      const lResp = await requestSoundCloud(likesUrl, signal);
      if (!lResp.ok) throw new Error(`HTTP ${lResp.status}`);
      lData = await lResp.json();
      if (!Array.isArray(lData?.collection)) throw new Error('Invalid likes response');
    } catch (error) {
      signal.throwIfAborted();
      throw new Error('likesPageFailed', { cause: error });
    }

    for (const item of lData.collection) {
      if (Array.isArray(item.playlist?.tracks)) {
        for (const track of item.playlist.tracks) {
          if (track?.id || track?.media?.transcodings) tracks.push(track);
        }
      } else {
        const track = item.track ?? item;
        if (track.media?.transcodings || (item.track && track.id)) tracks.push(track);
      }
    }

    if (!lData.next_href) break;
    const nextPage = URL.parse(lData.next_href, likesUrl);
    if (nextPage?.origin !== 'https://api-v2.soundcloud.com') throw new Error('likesPageFailed');
    nextPage.searchParams.delete('client_id');
    nextPage.hash = '';
    likesUrl = nextPage.href;
  }
  signal.throwIfAborted();
  return tracks;
}

async function resolveSoundCloudUrl(url, signal) {
  let target = parseSoundCloudLink(url.trim());
  if (target.hostname === 'on.soundcloud.com') {
    let response;
    try {
      response = await window.fetchWithRetry(target.href, { redirect: 'follow', signal });
    } catch (e) {
      signal.throwIfAborted();
      console.warn('Could not expand shortlink:', e);
    }
    await response?.body?.cancel().catch(() => {});
    if (response?.url) target = parseSoundCloudLink(response.url);
  }

  target.pathname = target.pathname.replace(/\/+$/, '').replace(/^(\/[^/]+)\/likes$/i, '$1');
  const resolveTarget = target.href;
  const resolveApi = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(resolveTarget)}`;
  const resp = await requestSoundCloud(resolveApi, signal);

  if (!resp.ok) {
    throw new Error(`SoundCloud resolve failed with status ${resp.status}`);
  }

  const data = await resp.json();
  const kind = data.kind;
  let trackQueue;
  let subFolder = null;

  if (kind === 'track') {
    trackQueue = [data];
  } else if (kind === 'playlist' || kind === 'system-playlist') {
    const title = (data.title || '').trim();
    subFolder = window.sanitizeFolderName(title) || (data.set_type === 'album' ? 'Album' : 'Playlist');
    trackQueue = await completePlaylist(data.tracks || [], signal);
  } else if (kind === 'user') {
    subFolder = 'Likes';
    trackQueue = await completePlaylist(await loadLikes(data.id, signal), signal);
  } else {
    throw new Error('invalidUrlError');
  }

  return {
    tracks: trackQueue,
    subFolder,
    title: data.title || null
  };
}

window.resolveSoundCloudUrl = resolveSoundCloudUrl;
window.requestSoundCloud = requestSoundCloud;
