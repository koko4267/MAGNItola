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
    if (response?.url) target = parseSoundCloudLink(response.url);
  }

  target.pathname = target.pathname.replace(/\/likes\/?$/i, '').replace(/\/+$/, '');
  const resolveTarget = target.href;
  const resolveApi = `https://api-v2.soundcloud.com/resolve?url=${encodeURIComponent(resolveTarget)}`;
  const resp = await requestSoundCloud(resolveApi, signal);

  if (!resp.ok) {
    throw new Error(`SoundCloud resolve failed with status ${resp.status}`);
  }

  const data = await resp.json();
  const kind = data.kind;
  let trackQueue = [];
  let subFolder = null;

  if (kind === 'track') {
    trackQueue = [data];
  } else if (kind === 'playlist' || kind === 'system-playlist') {
    const title = (data.title || '').trim();
    subFolder = window.sanitizeFolderName(title) || (data.set_type === 'album' ? 'Album' : 'Playlist');
    const tracksElement = data.tracks || [];
    const byId = new Map();
    const trackIdsToFetch = new Set();

    for (const item of tracksElement) {
      if (item.media?.transcodings) {
        byId.set(item.id, item);
      } else if (item.id) {
        trackIdsToFetch.add(item.id);
      }
    }

    const missing = [...trackIdsToFetch].filter((id) => !byId.has(id));
    try {
      for (let i = 0; i < missing.length; i += 50) {
        signal.throwIfAborted();
        const batch = missing.slice(i, i + 50);
        const batchUrl = `https://api-v2.soundcloud.com/tracks?ids=${batch.join('%2C')}`;
        const bResp = await requestSoundCloud(batchUrl, signal);
        if (!bResp.ok) throw new Error(`HTTP ${bResp.status}`);
        const bTracks = await bResp.json();
        if (!Array.isArray(bTracks)) throw new Error('Invalid playlist tracks response');
        for (const track of bTracks) byId.set(track.id, track);
      }
    } catch (error) {
      signal.throwIfAborted();
      throw new Error('playlistPageFailed', { cause: error });
    }
    trackQueue = tracksElement.map((track) => byId.get(track.id) || track);
  } else if (kind === 'user') {
    subFolder = 'Likes';
    const userId = data.id;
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
        if (item.track && item.track.media && item.track.media.transcodings) {
          trackQueue.push(item.track);
        } else if (item.playlist && item.playlist.tracks) {
          for (const ptr of item.playlist.tracks) {
            if (ptr && ptr.media && ptr.media.transcodings) {
              trackQueue.push(ptr);
            }
          }
        } else if (item.media && item.media.transcodings) {
          trackQueue.push(item);
        }
      }

      if (!lData.next_href) break;
      const nextPage = URL.parse(lData.next_href, likesUrl);
      if (nextPage?.origin !== 'https://api-v2.soundcloud.com') throw new Error('likesPageFailed');
      nextPage.searchParams.delete('client_id');
      likesUrl = nextPage.href;
    }
    signal.throwIfAborted();
  } else {
    throw new Error(window.L.invalidUrlError);
  }

  return {
    tracks: trackQueue,
    subFolder,
    title: data.title || null
  };
}

window.resolveSoundCloudUrl = resolveSoundCloudUrl;
window.requestSoundCloud = requestSoundCloud;
