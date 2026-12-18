const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { scanLibrary, readTrackCover } = require('../library.cjs');
const { checkTrackFile, saveTrackFile } = require('../track-files.cjs');

function renderer(scripts, overrides = {}) {
  const nodes = new Map();
  function element() {
    return {
      style: {},
      value: '',
      textContent: '',
      children: [],
      setAttribute() {},
      removeAttribute(name) {
        delete this[name];
      },
      focus() {},
      querySelector() {
        return null;
      },
      appendChild(child) {
        this.children.push(child);
      },
      replaceChildren() {
        this.children = [];
      },
      addEventListener(name, callback) {
        this[name] = callback;
      }
    };
  }
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    },
    querySelector() {
      return null;
    },
    createElement: element,
    createDocumentFragment: element
  };
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    Uint8Array,
    TextEncoder,
    crypto: webcrypto,
    URL,
    Response,
    Audio: class {},
    document,
    localStorage: {
      getItem(key) {
        return key === 'magnitola_sc_client_id' ? 'fixture-client-id' : null;
      }
    },
    L: {},
    ...overrides
  });
  context.window = context;
  for (const script of scripts) {
    if (script === 'soundcloud')
      vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/soundcloud-origin.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', script + '.js'), 'utf8'), context);
  }
  return context;
}

function mp3Frames() {
  const audio = new Uint8Array(834);
  audio.set([0xff, 0xfb, 0x90, 0], 0);
  audio.set([0xff, 0xfb, 0x90, 0], 417);
  return audio;
}

function trackFixture(mimeType = 'audio/mpeg') {
  return {
    id: 42,
    title: 'Test',
    permalink_url: 'https://soundcloud.com/artist/test',
    media: {
      transcodings: [
        { url: 'https://api-v2.soundcloud.com/stream', format: { protocol: 'progressive', mime_type: mimeType } }
      ]
    }
  };
}

function mockAudioDownload(audio, overrides) {
  return renderer(['config', 'utils', 'id3', 'soundcloud', 'download-track'], {
    fetch: async (url) =>
      url.includes('stream?') ? Response.json({ url: 'https://fixture/audio' }) : new Response(audio),
    ...overrides
  });
}

test('only trusted HTTPS API origins receive SoundCloud parameters, including after a 401', async () => {
  const requests = [];
  const signal = new AbortController().signal;
  const app = renderer(['config', 'utils', 'soundcloud'], {
    localStorage: { getItem: () => 'current', setItem() {} },
    electronAPI: { refreshSoundCloudClientId: async () => 'fresh' },
    fetch: async (url, options) => {
      const endpoint = new URL(url);
      requests.push([
        endpoint.origin,
        endpoint.searchParams.get('client_id'),
        endpoint.searchParams.get('track_authorization')
      ]);
      assert.equal(options.referrerPolicy, 'no-referrer');
      return new Response(null, { status: requests.length === 1 ? 401 : 200 });
    }
  });
  for (const endpoint of [
    'https://cdn.sndcdn.com/track',
    'https://api.soundcloud.com.example.org/track',
    'http://api-v2.soundcloud.com/track',
    'https://api.soundcloud.com:9443/track',
    'https://name@api.soundcloud.com/track'
  ]) {
    await assert.rejects(app.requestSoundCloud(endpoint, signal, 'test-token'), /invalidApiEndpoint/);
  }
  assert.equal(requests.length, 0);
  await app.requestSoundCloud('https://api-v2.soundcloud.com/track', signal, 'test-token');
  await app.requestSoundCloud('https://api.soundcloud.com/track', signal);
  assert.deepEqual(requests, [
    ['https://api-v2.soundcloud.com', 'current', 'test-token'],
    ['https://api-v2.soundcloud.com', 'fresh', 'test-token'],
    ['https://api.soundcloud.com', 'current', null]
  ]);
});

test('every literal renderer element ID exists in the shipped markup and IDs are unique', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const ids = Array.from(html.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
  const known = new Set(ids);
  assert.equal(ids.length, known.size);
  for (const [, script] of html.matchAll(/<script src="([^"]+)"/g)) {
    const source = fs.readFileSync(path.join(root, script), 'utf8');
    for (const [, id] of source.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
      assert.ok(known.has(id), script + ' requires #' + id);
    }
  }
});

test('the first playlist request obtains a SoundCloud client ID and reuses the ID refreshed after a 401', async () => {
  const track = trackFixture();
  const requests = [];
  const storage = new Map();
  const clientIds = ['initial', 'refreshed'];
  const app = renderer(['config', 'utils', 'soundcloud'], {
    localStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value)
    },
    electronAPI: { refreshSoundCloudClientId: async () => clientIds.shift() },
    fetch: async (input) => {
      const url = new URL(input);
      requests.push([url.pathname, url.searchParams.get('client_id')]);
      if (requests.length === 1) return new Response(null, { status: 401 });
      if (url.pathname === '/resolve') return Response.json({ kind: 'playlist', tracks: [{ id: track.id }] });
      return Response.json([track]);
    }
  });
  const result = await app.resolveSoundCloudUrl(
    'https://soundcloud.com/artist/sets/test',
    new AbortController().signal
  );
  assert.equal(result.tracks[0].id, track.id);
  assert.deepEqual(requests, [
    ['/resolve', 'initial'],
    ['/resolve', 'refreshed'],
    ['/tracks', 'refreshed']
  ]);
});

test('a missing SoundCloud client ID reports a localized error and can be retried', async () => {
  for (const lang of ['en', 'ru']) {
    let clientId = null;
    const requests = [];
    const app = renderer(['locales', 'config', 'utils', 'soundcloud', 'downloader'], {
      localStorage: { getItem: (key) => (key === 'magnitola_lang' ? lang : null), setItem() {} },
      electronAPI: { refreshSoundCloudClientId: async () => clientId },
      fetch: async (url) => {
        requests.push(new URL(url).searchParams.get('client_id'));
        return Response.json({ kind: 'playlist', tracks: [] });
      }
    });
    app.document.getElementById('inputUrl').value = 'https://soundcloud.com/artist/sets/test';
    await app.startDownloadFlow();
    assert.deepEqual(requests, []);
    assert.equal(app.document.getElementById('inputError').textContent, app.L.soundCloudClientIdUnavailable);

    clientId = 'recovered';
    await app.startDownloadFlow();
    assert.deepEqual(requests, ['recovered']);
    assert.equal(app.document.getElementById('inputError').textContent, app.L.noTracksFound);
  }
});

test('aborting the initial SoundCloud client lookup cancels IPC before any API request', async () => {
  const refresh = Promise.withResolvers();
  const controller = new AbortController();
  let cancelled = false;
  const app = renderer(['config', 'utils', 'soundcloud'], {
    localStorage: {
      getItem: () => null,
      setItem: () => assert.fail('cached an ID after cancellation')
    },
    electronAPI: {
      refreshSoundCloudClientId: () => refresh.promise,
      cancelClientRefresh: () => {
        cancelled = true;
        refresh.resolve('cancelled');
      }
    },
    fetch: () => assert.fail('requested SoundCloud after cancellation')
  });
  const result = app.resolveSoundCloudUrl('https://soundcloud.com/artist/sets/test', controller.signal);
  controller.abort();
  assert.equal(cancelled, true);
  await assert.rejects(result, { name: 'AbortError' });
});

test('playlist retains source positions when batch results arrive reversed and IDs repeat', async () => {
  const track = (id) => ({ id, media: { transcodings: [] } });
  const responses = [{ kind: 'playlist', tracks: [{ id: 2 }, track(1), { id: 3 }, { id: 2 }] }, [track(3), track(2)]];
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async () => Response.json(responses.shift())
  });
  const result = await app.resolveSoundCloudUrl('https://soundcloud.com/fixture', new AbortController().signal);
  assert.deepEqual(
    Array.from(result.tracks, (item) => item.id),
    [2, 1, 3, 2]
  );
});

test('likes fill missing playlist entries across pages without losing repeated positions', async () => {
  const batches = [];
  const track = (id) => ({ id, media: { transcodings: [] } });
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async (url) => {
      const { pathname, searchParams } = new URL(url);
      if (pathname === '/resolve') return Response.json({ kind: 'user', id: 8 });
      if (pathname === '/tracks') {
        batches.push(searchParams.get('ids'));
        return Response.json([track(3), track(2)]);
      }
      if (searchParams.has('cursor')) return Response.json({ collection: [{ track: track(1) }] });
      return Response.json({
        collection: [{ playlist: { tracks: [{ id: 2 }, { id: 1 }, { id: 3 }, { id: 2 }] } }],
        next_href: '?cursor=2'
      });
    }
  });
  const { tracks } = await app.resolveSoundCloudUrl('https://soundcloud.com/user/likes', new AbortController().signal);
  assert.deepEqual(batches, ['2,3']);
  assert.deepEqual(
    Array.from(tracks, (item) => item.id),
    [2, 1, 3, 2, 1]
  );
  assert.ok(tracks.every((item) => item.media.transcodings));
});

test('Windows playlist directories avoid reserved device names, trailing dots and split surrogate pairs', () => {
  const { sanitizeFolderName } = renderer(['utils']);
  assert.equal(sanitizeFolderName('  mix . . '), 'mix');
  assert.equal(sanitizeFolderName('Con'), 'Con_');
  assert.equal(sanitizeFolderName('NUL.flac'), 'NUL_.flac');
  assert.equal(sanitizeFolderName('COM10.flac'), 'COM10.flac');
  assert.equal(sanitizeFolderName('a'.repeat(254) + '🎵'), 'a'.repeat(254));
});

test('a playlist named likes keeps its full path', async () => {
  const playlist = 'https://soundcloud.com/artist/sets/likes';
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async (url) => {
      assert.equal(new URL(url).searchParams.get('url'), playlist);
      return Response.json({ kind: 'playlist', tracks: [] });
    }
  });
  await app.resolveSoundCloudUrl(playlist + '/', new AbortController().signal);
});

test('a failed playlist metadata batch reports the localized error before downloading', async () => {
  let batchRequests = 0;
  const app = renderer(['locales', 'config', 'utils', 'soundcloud', 'downloader'], {
    fetch: async (url) => {
      if (url.includes('/resolve?')) {
        return Response.json({ kind: 'playlist', tracks: [trackFixture(), { id: 43 }] });
      }
      batchRequests++;
      return new Response(null, { status: 503 });
    },
    downloadTrack: () => assert.fail('a track from an incomplete playlist was downloaded')
  });
  app.APP_CONFIG.RETRY_BASE_DELAY_MS = 1;
  app.APP_CONFIG.RETRY_JITTER_MS = 1;
  app.document.getElementById('inputUrl').value = 'https://soundcloud.com/fixture/sets/test';
  await app.startDownloadFlow();
  assert.equal(batchRequests, app.APP_CONFIG.MAX_FETCH_RETRIES);
  assert.equal(app.document.getElementById('inputError').textContent, app.LOCALES.en.playlistPageFailed);
});

test('a successful HTTP response with an invalid playlist batch is rejected', async () => {
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async (url) =>
      url.includes('/resolve?')
        ? Response.json({ kind: 'playlist', tracks: [{ id: 43 }] })
        : Response.json('Invalid response')
  });
  await assert.rejects(app.resolveSoundCloudUrl('https://soundcloud.com/fixture', new AbortController().signal), {
    message: 'playlistPageFailed'
  });
});

test('a rejected save result reports the filesystem reason and never adds a track', async () => {
  const updates = [];
  const app = mockAudioDownload(mp3Frames(), {
    electronAPI: { saveTrack: async () => ({ success: false, error: 'disk full' }) },
    addTrackToPlayer() {
      assert.fail('unsaved track added');
    }
  });
  await app.downloadTrack(trackFixture(), 1, 1, null, {}, 'out', new AbortController().signal, (update) =>
    updates.push(update)
  );
  assert.equal(updates.at(-1).reason, 'disk full');
  assert.equal(updates.at(-1).status, 'fail');
  assert.ok(!updates.some((event) => event.status === 'done'));
});

test('verified MP3 frames pass through unchanged after replacing the original ID3 tag', async () => {
  const frames = mp3Frames();
  const oldTag = renderer(['id3']).createId3v23Tag('Old title', 'Artist');
  const input = Uint8Array.from([...oldTag, ...frames]);
  let saved;
  let added;
  const app = mockAudioDownload(input, {
    electronAPI: {
      saveTrack: async (payload) => {
        saved = payload;
        return { success: true, filePath: 'out/actual [42].mp3', fileName: 'actual [42].mp3' };
      }
    },
    addTrackToPlayer: (track) => (added = track)
  });
  assert.equal(
    await app.downloadTrack(trackFixture(), 1, 1, null, {}, 'out', new AbortController().signal, () => {}),
    true
  );
  assert.equal(saved.soundCloudId, 42);
  assert.equal(saved.soundCloudUrl, trackFixture().permalink_url);
  assert.equal(added.fileName, 'actual [42].mp3');
  const tagSize = saved.buffer.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0);
  assert.deepEqual(saved.buffer.subarray(10 + tagSize), frames);
});

test('new MP3s keep public permalinks without embedding SoundCloud share links', async () => {
  const publicUrl = 'https://soundcloud.com/artist/test';
  const privatePath = `${publicUrl}/s-fixture-path`;
  const shortLink = 'https://on.soundcloud.com/fixture-short';
  const queryLink = `${publicUrl}?secret_token=fixture-query`;
  const { createId3v23Tag } = renderer(['id3']);
  const publicTag = Buffer.from(createId3v23Tag('Test', 'Artist', null, { url: queryLink }));
  assert.equal(publicTag.includes(publicUrl), true);
  assert.equal(publicTag.includes('fixture-query'), false);
  assert.equal(Buffer.from(createId3v23Tag('Test', 'Artist', null, { url: privatePath })).includes('WXXX'), false);

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-private-tags-'));
  try {
    let saved;
    const app = mockAudioDownload(mp3Frames(), {
      electronAPI: {
        saveTrack: async (payload) => {
          saved = payload;
          return saveTrackFile(directory, payload);
        }
      },
      addTrackToPlayer() {}
    });
    const track = {
      ...trackFixture(),
      title: `Test ${shortLink}`,
      sharing: 'private',
      permalink_url: publicUrl,
      description: `Description ${privatePath} ${shortLink.replace('https://', '')} ${queryLink}`
    };
    assert.equal(
      await app.downloadTrack(track, 1, 1, null, {}, directory, new AbortController().signal, () => {}),
      true
    );
    const mp3 = Buffer.from(saved.buffer);
    assert.equal(mp3.includes('WXXX'), false);
    for (const marker of ['fixture-path', 'fixture-short', 'fixture-query']) {
      assert.equal(mp3.includes(marker), false);
      assert.equal(mp3.includes(Buffer.from(marker, 'utf16le')), false);
      assert.equal(saved.fileName.includes(marker), false);
    }
    assert.equal(mp3.includes(Buffer.from('Description', 'utf16le')), true);
    assert.equal((await checkTrackFile(directory, saved)).exists, true);

    const trackWithoutId = { ...track, id: undefined, title: 'No ID', permalink_url: privatePath };
    assert.equal(
      await app.downloadTrack(trackWithoutId, 1, 1, null, {}, directory, new AbortController().signal, () => {}),
      true
    );
    assert.equal(Buffer.from(saved.buffer).includes('SoundCloud URL SHA-256'), true);
    assert.equal(Buffer.from(saved.buffer).includes('fixture-path'), false);
    assert.equal((await checkTrackFile(directory, saved)).exists, true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('HLS follows redirected playlist URLs and keeps segments in playlist order', async () => {
  const first = Promise.withResolvers();
  const frames = mp3Frames();
  frames[8] = 1;
  const received = [];
  const track = trackFixture();
  track.media.transcodings[0].format.protocol = 'hls';
  const url = 'https://fixture/master.m3u8';
  let saved;
  const app = mockAudioDownload(null, {
    fetch: async (uri) => {
      if (uri.includes('stream?')) return Response.json({ url });
      if (uri === url) {
        const master = new Response('#EXT-X-STREAM-INF:BANDWIDTH=64000\nmedia/list.m3u8');
        return Object.defineProperty(master, 'url', { value: 'https://cdn/master.m3u8' });
      }
      if (uri === 'https://cdn/media/list.m3u8') {
        const media = new Response('#EXT-X-MAP:URI="init.mp4"\nfirst.m4s\nsecond.m4s');
        return Object.defineProperty(media, 'url', { value: 'https://cdn/segments/list.m3u8' });
      }
      if (uri === 'https://cdn/segments/init.mp4') return new Response(frames.subarray(0, 4));
      if (uri === 'https://cdn/segments/first.m4s') return first.promise;
      if (uri === 'https://cdn/segments/second.m4s') return new Response(frames.subarray(417));
      return new Response(null, { status: 404 });
    },
    electronAPI: {
      saveTrack: async ({ buffer }) => {
        saved = buffer;
        return { success: true, filePath: 'out/test.mp3' };
      }
    },
    addTrackToPlayer() {}
  });
  const download = app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, (update) => {
    if (update.progress !== undefined) received.push(update.progress);
  });
  await new Promise(setImmediate);
  first.resolve(new Response(frames.subarray(4, 417)));
  assert.deepEqual(received, [0, 35]);
  assert.equal(await download, true);
  const tagSize = saved.subarray(6, 10).reduce((size, byte) => size * 128 + byte, 0);
  assert.deepEqual(saved.subarray(10 + tagSize), frames);
  assert.equal(received[2], 70);
});

test('a failed HLS segment cancels stalled siblings before the next rendition', { timeout: 2000 }, async () => {
  const track = trackFixture();
  track.media.transcodings[0].format.protocol = 'hls';
  let stalled;
  let cancelledBeforeFallback;
  const app = mockAudioDownload(null, {
    fetch: async (url, { signal }) => {
      switch (new URL(url).pathname) {
        case '/stream':
          return Response.json({ url: 'https://fixture/master' });
        case '/master':
          return new Response('#EXT-X-STREAM-INF:BANDWIDTH=2\nfirst\n#EXT-X-STREAM-INF:BANDWIDTH=1\nsecond');
        case '/first':
          return new Response('stalled\nmissing');
        case '/stalled':
          stalled = signal;
          return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        case '/missing':
          return new Response(null, { status: 404 });
        case '/second':
          cancelledBeforeFallback = stalled.aborted;
          return new Response('audio');
        case '/audio':
          return new Response(mp3Frames());
        default:
          throw new Error('Unexpected request');
      }
    },
    electronAPI: { saveTrack: async () => ({ success: true, filePath: 'out/test.mp3' }) },
    addTrackToPlayer() {}
  });
  const { signal } = new AbortController();
  assert.equal(await app.downloadTrack(track, 1, 1, null, {}, 'out', signal, () => {}), true);
  assert.equal(cancelledBeforeFallback, true);
  assert.equal(signal.aborted, false);
});

test('declared HLS streams accept extensionless playlist URLs', async () => {
  const track = trackFixture();
  track.media.transcodings[0].format.protocol = 'hls';
  const app = mockAudioDownload(null, {
    fetch: async (url) => {
      if (url.includes('stream?')) return Response.json({ url: 'https://fixture/manifest' });
      if (url.endsWith('/manifest')) return new Response('#EXTM3U\nsegment');
      assert.equal(url, 'https://fixture/segment');
      return new Response(mp3Frames());
    },
    electronAPI: { saveTrack: async () => ({ success: true, filePath: 'out/test.mp3' }) },
    addTrackToPlayer() {}
  });
  assert.equal(await app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, () => {}), true);
});

test('Stop releases the queue before a native decode finishes', async () => {
  const started = Promise.withResolvers();
  const decode = Promise.withResolvers();
  let closed = false;
  const app = mockAudioDownload(Uint8Array.of(1), {
    AudioContext: class {
      decodeAudioData() {
        started.resolve();
        return decode.promise;
      }
      async close() {
        closed = true;
      }
    }
  });
  const controller = new AbortController();
  const download = app.downloadTrack(trackFixture(), 1, 1, null, {}, 'out', controller.signal, () => {});
  await started.promise;
  controller.abort();
  const cancelled = assert.rejects(download, { name: 'AbortError' });
  await new Promise(setImmediate);
  assert.equal(closed, true);
  decode.resolve();
  await cancelled;
});

test('decode failure tries the next transcoding or HLS rendition and preserves the last decode error', async () => {
  for (const scenario of ['next source', 'next rendition', 'all invalid']) {
    const track = trackFixture();
    const hls = scenario === 'next rendition';
    const bodies = {
      first: Uint8Array.of(1),
      second: scenario === 'all invalid' ? Uint8Array.of(2) : mp3Frames(),
      master: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2\na\n#EXT-X-STREAM-INF:BANDWIDTH=1\nb',
      a: '#EXTM3U\nfirst',
      b: '#EXTM3U\nsecond'
    };
    track.media.transcodings = (hls ? ['master'] : ['first', 'second']).map((name) => ({
      url: 'https://api-v2.soundcloud.com/info/' + name,
      format: { protocol: hls ? 'hls' : 'progressive' }
    }));
    const reads = [];
    const saves = [];
    const updates = [];
    let contextsClosed = 0;
    const app = mockAudioDownload(null, {
      fetch: async (input) => {
        const pathname = new URL(input).pathname;
        if (pathname.startsWith('/info/')) return Response.json({ url: 'https://fixture/' + pathname.slice(6) });
        const name = pathname.slice(1);
        reads.push(name);
        return new Response(bodies[name]);
      },
      AudioContext: class {
        async decodeAudioData(bytes) {
          throw new Error('Invalid audio ' + new Uint8Array(bytes)[0]);
        }
        async close() {
          contextsClosed++;
        }
      },
      electronAPI: {
        saveTrack: async ({ buffer }) => {
          saves.push(buffer);
          return { success: true, filePath: 'out/test.mp3' };
        }
      },
      addTrackToPlayer() {}
    });
    const result = await app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, (u) =>
      updates.push(u)
    );
    assert.deepEqual(reads, hls ? ['master', 'a', 'first', 'b', 'second'] : ['first', 'second']);
    assert.equal(result, scenario !== 'all invalid');
    if (result) {
      assert.equal(contextsClosed, 1);
      assert.equal(saves.length, 1);
      assert.deepEqual(saves[0].subarray(-mp3Frames().length), mp3Frames());
      assert.equal(updates.at(-1).status, 'done');
    } else {
      assert.equal(contextsClosed, 2);
      assert.equal(saves.length, 0);
      assert.equal(updates.at(-1).reason, 'Invalid audio 2');
    }
  }
});

test('AAC with and without ID3 is decoded and encoded to MP3 at 192 kbps', async () => {
  const adts = Uint8Array.of(0xff, 0xf1, 0x50, 0x80, 0, 0xff, 0xfc, 0);
  const tag = renderer(['id3']).createId3v23Tag('AAC title', 'Artist');
  const encoded = mp3Frames();
  for (const input of [adts, Uint8Array.from([...tag, ...adts])]) {
    let decoded;
    let encodingOptions;
    let saved;
    const app = mockAudioDownload(input, {
      AudioContext: class {
        async decodeAudioData(buffer) {
          decoded = new Uint8Array(buffer);
          return { numberOfChannels: 1, sampleRate: 44100, getChannelData: () => new Float32Array(16) };
        }
        async close() {}
      },
      Worker: class {
        postMessage(options) {
          encodingOptions = options;
          this.onmessage({ data: { type: 'done', buffer: encoded } });
        }
        terminate() {}
      },
      electronAPI: {
        saveTrack: async (payload) => {
          saved = payload;
          return { success: true, filePath: 'out/test.mp3' };
        }
      },
      addTrackToPlayer() {}
    });
    let downloaded;
    const join = app.joinAudioChunks;
    app.joinAudioChunks = (...args) => {
      downloaded = join(...args);
      if (input !== adts) {
        const padded = Uint8Array.from([0xcc, ...downloaded, 0xdd]);
        downloaded = padded.subarray(1, -1);
      }
      return downloaded;
    };
    const track = trackFixture('audio/aac');
    assert.equal(await app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, () => {}), true);
    assert.deepEqual(decoded, input);
    if (input === adts) assert.equal(decoded.buffer, downloaded.buffer);
    else assert.notEqual(decoded.buffer, downloaded.buffer);
    assert.equal(encodingOptions.bitrate, 192);
    assert.deepEqual(saved.buffer.subarray(-encoded.length), encoded);
  }
});

test('a 503 from the second likes page prevents downloading a partial queue and translates the error', async () => {
  let requests = 0;
  const app = renderer(['locales', 'config', 'utils', 'soundcloud', 'downloader'], {
    fetch: async (url) => {
      requests++;
      if (url.includes('/resolve?')) return Response.json({ kind: 'user', id: 1 });
      if (url.includes('cursor=2')) return new Response(null, { status: 503 });
      return Response.json({
        collection: [{ track: trackFixture() }],
        next_href: 'https://api-v2.soundcloud.com/users/1/likes?cursor=2'
      });
    },
    downloadTrack: () => assert.fail('a track from an incomplete queue was downloaded')
  });
  app.APP_CONFIG.RETRY_BASE_DELAY_MS = 1;
  app.APP_CONFIG.RETRY_JITTER_MS = 1;
  app.document.getElementById('inputUrl').value = 'https://soundcloud.com/artist/likes';
  await app.startDownloadFlow();
  assert.equal(requests, 2 + app.APP_CONFIG.MAX_FETCH_RETRIES);
  assert.equal(app.document.getElementById('inputError').textContent, app.L.likesPageFailed);
  assert.ok(app.L.likesPageFailed);
  assert.equal(app.isDownloading(), false);
});

test('likes pagination uses the current client ID and preserves the cursor from next_href', async () => {
  const requests = [];
  const app = renderer(['config', 'utils', 'soundcloud'], {
    localStorage: { getItem: () => 'current' },
    fetch: async (input) => {
      const url = new URL(input);
      requests.push([url.pathname, url.searchParams.getAll('client_id'), url.searchParams.get('cursor')]);
      if (url.pathname === '/resolve') return Response.json({ kind: 'user', id: 1 });
      if (url.searchParams.has('cursor')) return Response.json({ collection: [{ track: trackFixture() }] });
      return Response.json({ collection: [], next_href: '?cursor=a%2Bb&client_id=old' });
    }
  });
  const result = await app.resolveSoundCloudUrl('https://soundcloud.com/artist/likes', new AbortController().signal);
  assert.equal(result.tracks.length, 1);
  assert.deepEqual(requests, [
    ['/resolve', ['current'], null],
    ['/users/1/likes', ['current'], null],
    ['/users/1/likes', ['current'], 'a+b']
  ]);
});

test('likes pagination stops on a repeated page even if its query parameters are reordered', async () => {
  let requests = 0;
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async (url) => {
      requests++;
      if (url.includes('/resolve?')) return Response.json({ kind: 'user', id: 1 });
      return Response.json({
        collection: [{ track: trackFixture() }],
        next_href: '/users/1/likes?limit=50&client_id=different'
      });
    }
  });
  await assert.rejects(
    app.resolveSoundCloudUrl('https://soundcloud.com/artist/likes', new AbortController().signal),
    /likesPageFailed/
  );
  assert.equal(requests, 2);
});

test('download artwork returns to the logo when the queue finishes', async () => {
  const lastTrack = Promise.withResolvers();
  const app = renderer(['downloader'], {
    resolveSoundCloudUrl: async () => ({ tracks: [{ title: 'First' }, { title: 'Second' }] }),
    downloadTrack: async (track, index, _total, _subFolder, _result, _targetDir, _signal, report) => {
      report({ artwork: `https://fixture/${track.title}.jpg` });
      artwork.onload();
      if (index === 2) await lastTrack.promise;
      report({ status: 'done' });
    }
  });
  const artwork = app.document.getElementById('albumArtImg');
  const logo = app.document.getElementById('albumArtIcon');
  app.document.getElementById('inputUrl').value = 'fixture';
  const download = app.startDownloadFlow();
  await new Promise(setImmediate);
  assert.equal(artwork.src, 'https://fixture/Second.jpg');
  assert.equal(artwork.hidden, false);
  assert.equal(logo.hidden, true);
  assert.equal(app.document.getElementById('queueHeaderCount').textContent, '1/2');
  lastTrack.resolve();
  await download;
  assert.equal(artwork.hidden, true);
  assert.equal(artwork.src, undefined);
  assert.equal(artwork.onload, null);
  assert.equal(logo.hidden, false);
  assert.equal(app.document.getElementById('queueHeaderCount').textContent, '2/2');
});

test('Enter twice starts one job, Stop aborts the request, and restart is available', async () => {
  let calls = 0;
  let initialize;
  const app = renderer(['downloader', 'app'], {
    addEventListener(_event, listener) {
      initialize = listener;
    },
    setInterval,
    clearInterval,
    resolveSoundCloudUrl: (_url, signal) =>
      new Promise((_resolve, reject) => {
        calls++;
        signal.addEventListener('abort', () => reject(signal.reason));
      })
  });
  await initialize();
  app.L.stopped = 'Stopped';
  app.document.getElementById('inputUrl').value = 'fixture';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const input = app.document.getElementById('inputUrl');
    input.keydown({ key: 'Enter' });
    input.keydown({ key: 'Enter' });
    assert.equal(calls, attempt);
    app.document.getElementById('btnStopDownload').click();
    await new Promise(setImmediate);
    assert.equal(app.isDownloading(), false);
    assert.equal(app.document.getElementById('currentTrackTitle').textContent, 'Stopped');
  }
});

test('abort interrupts retry backoff', async () => {
  const controller = new AbortController();
  let calls = 0;
  const app = renderer(['utils'], {
    fetch: async () => {
      calls++;
      return new Response(null, { status: 503 });
    }
  });
  const request = app.fetchWithRetry('fixture', { signal: controller.signal }, 3, 60000);
  await new Promise(setImmediate);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('encoding transfers PCM to the worker once for mono and once per stereo channel', async () => {
  for (const channels of [1, 2]) {
    const pcm = Array.from({ length: channels }, (_, index) => Float32Array.of(index + 0.5));
    const app = renderer(['download-track'], {
      Worker: class {
        postMessage(message, transfer) {
          assert.equal(transfer.length, channels);
          const copy = structuredClone(message, { transfer });
          assert.equal(copy.leftChannel[0], 0.5);
          assert.equal(copy.rightChannel[0], channels === 1 ? 0.5 : 1.5);
          this.onmessage({ data: { type: 'done', buffer: Uint8Array.of(1) } });
        }
        terminate() {}
      }
    });
    await app.encodeAudioBufferWithWorker(
      { numberOfChannels: channels, sampleRate: 44100, getChannelData: (index) => pcm[index] },
      192,
      null,
      new AbortController().signal
    );
    assert.ok(pcm.every((channel) => channel.byteLength === 0));
  }
});

test('the encoder worker preserves mono and stereo MP3 bytes including a short final block', () => {
  const lamejs = require('../lame.min.js');
  const self = {};
  renderer(['encoder-worker'], { self, lamejs, importScripts() {} });
  const length = 20 * 1152 + 13;
  const leftChannel = Float32Array.from({ length }, (_, i) => Math.sin(i / 10));
  const rightChannel = Float32Array.from({ length }, (_, i) => Math.cos(i / 20));
  const pcm = (channel) => Int16Array.from(channel, (value) => value * (value < 0 ? 32768 : 32767));
  for (const channels of [1, 2]) {
    const encoder = new lamejs.Mp3Encoder(channels, 44100, 192);
    const left = pcm(leftChannel);
    const right = pcm(rightChannel);
    const expected = [];
    for (let i = 0; i < length; i += 1152) {
      expected.push(Buffer.from(encoder.encodeBuffer(left.subarray(i, i + 1152), right.subarray(i, i + 1152))));
    }
    expected.push(Buffer.from(encoder.flush()));
    let result;
    self.postMessage = (data) => (result = data);
    self.onmessage({ data: { type: 'encode', leftChannel, rightChannel, channels, sampleRate: 44100, bitrate: 192 } });
    assert.equal(result.type, 'done');
    assert.deepEqual(Buffer.from(result.buffer), Buffer.concat(expected));
  }
});

test('stopping an encode terminates its worker and settles the promise', async () => {
  let terminated = 0;
  const app = renderer(['download-track'], {
    Worker: class {
      postMessage() {}
      terminate() {
        terminated++;
      }
    }
  });
  const controller = new AbortController();
  const encoding = app.encodeAudioBufferWithWorker(
    { numberOfChannels: 1, getChannelData: () => new Float32Array(16) },
    192,
    null,
    controller.signal
  );
  controller.abort();
  await assert.rejects(encoding, { name: 'AbortError' });
  assert.equal(terminated, 1);
});

test('newest folder wins and a save during its scan survives exactly once', async () => {
  const replies = {};
  const app = renderer(['player'], {
    document: { getElementById: () => null },
    electronAPI: {
      scanLibrary: (folder) =>
        new Promise((resolve) => {
          replies[folder] = resolve;
        })
    }
  });
  const first = app.scanAndLoadLibrary('A');
  const second = app.scanAndLoadLibrary('B');
  app.addTrackToPlayer({ filePath: 'B/new', title: 'fresh' }, 'B');
  app.addTrackToPlayer({ filePath: 'A/other' }, 'A');
  replies.B([{ filePath: 'b/new' }, { filePath: 'B/old' }]);
  await second;
  replies.A([{ filePath: 'A/song' }]);
  await first;
  assert.deepEqual(
    Array.from(vm.runInContext('libraryTracks', app), (track) => track.filePath),
    ['B/new', 'B/old']
  );
});

test('a failed rescan retains current tracks while a successful empty scan clears them', async () => {
  let result = [{ filePath: 'A/song' }];
  const app = renderer(['player'], {
    document: { getElementById: () => null },
    electronAPI: { scanLibrary: async () => result }
  });
  const paths = () => Array.from(vm.runInContext('libraryTracks', app), (track) => track.filePath);
  await app.scanAndLoadLibrary('A');
  result = null;
  await app.scanAndLoadLibrary('A');
  assert.deepEqual(paths(), ['A/song']);
  result = [];
  await app.scanAndLoadLibrary('A');
  assert.deepEqual(paths(), []);
});

test('scan rejects a missing root, skips unreadable subfolders, and stops opening files after abort', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-scan-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await assert.rejects(scanLibrary(path.join(dir, 'missing')), { code: 'ENOENT' });
  const denied = path.join(dir, 'denied');
  fs.mkdirSync(denied);
  const readdir = fs.promises.readdir;
  t.mock.method(fs.promises, 'readdir', async (folder, options) => {
    if (folder === denied) throw Object.assign(new Error(), { code: 'EACCES' });
    return readdir(folder, options);
  });
  for (let i = 0; i < 16; i++) fs.writeFileSync(path.join(dir, i + '.mp3'), '');
  assert.equal((await scanLibrary(dir)).length, 16);

  const controller = new AbortController();
  const open = fs.promises.open;
  let opened = 0;
  t.mock.method(fs.promises, 'open', async (...args) => {
    opened++;
    controller.abort();
    return open(...args);
  });
  await assert.rejects(scanLibrary(dir, controller.signal), { name: 'AbortError' });
  assert.equal(opened, 1);
});

test('a short ID3 tag never inherits APIC or title bytes from the preceding file', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { createId3v23Tag } = renderer(['id3']);
  const full = createId3v23Tag('Tagged', 'Artist', Uint8Array.of(0xff, 0xd8, 0xff));
  for (let i = 0; i < 16; i++)
    fs.writeFileSync(path.join(dir, String(i).padStart(2, '0') + '.mp3'), i < 8 ? full : full.subarray(0, 16));
  const tracks = await scanLibrary(dir);
  assert.equal(tracks.length, 16);
  for (const track of tracks) {
    const fullTag = parseInt(track.fileName) < 8;
    assert.equal(track.hasCover, fullTag);
    assert.equal(track.title, fullTag ? 'Tagged' : path.parse(track.fileName).name);
  }
});

test('scanning and reading artwork use frame boundaries even beyond the first 8 KiB', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { createId3v23Tag } = renderer(['id3']);
  const cover = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(160 * 1024)]);
  const tagged = Buffer.from(createId3v23Tag('Название', 'Исполнитель', cover));
  const fakeFrames = Buffer.from(createId3v23Tag('Wrong title', 'Wrong artist', cover.subarray(0, 3))).subarray(10);
  const privateData = Buffer.concat([Buffer.from('test\0'), fakeFrames, Buffer.alloc(8192)]);
  const privateFrame = Buffer.alloc(10);
  privateFrame.write('PRIV');
  privateFrame.writeUInt32BE(privateData.length, 4);
  const contents = Buffer.concat([tagged.subarray(0, 10), privateFrame, privateData, tagged.subarray(10)]);
  const size = contents.length - 10;
  for (let i = 0; i < 4; i++) contents[9 - i] = (size >>> (7 * i)) & 0x7f;
  const filePath = path.join(dir, 'track.mp3');
  fs.writeFileSync(filePath, contents);

  const [track] = await scanLibrary(dir);
  assert.equal(track.title, 'Название');
  assert.equal(track.artist, 'Исполнитель');
  assert.equal(track.hasCover, true);
  assert.equal(await readTrackCover(filePath), 'data:image/jpeg;base64,' + cover.toString('base64'));
});

test('the library reads an ID3v2.4 frame after an extended header', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const title = 'Title '.repeat(23).trim();
  const body = Buffer.concat([Buffer.from([3]), Buffer.from(title)]);
  const frame = Buffer.from([0x54, 0x49, 0x54, 0x32, 0, 0, body.length >>> 7, body.length & 0x7f, 0, 0]);
  const extendedHeader = Buffer.from([0, 0, 0, 6, 1, 0]);
  const size = extendedHeader.length + frame.length + body.length;
  const header = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0x40, 0, 0, size >>> 7, size & 0x7f]);
  fs.writeFileSync(path.join(dir, 'track.mp3'), Buffer.concat([header, extendedHeader, frame, body]));
  const [track] = await scanLibrary(dir);
  assert.equal(track.title, title);
});

test('a rejected playback request leaves the play button available for retry', async () => {
  let attempts = 0;
  const app = renderer(['config', 'locales', 'utils', 'player'], {
    console: { warn() {} },
    Audio: class extends EventTarget {
      paused = true;
      async play() {
        attempts++;
        if (attempts === 1) throw new Error('File unavailable');
        this.paused = false;
        this.dispatchEvent(new Event('play'));
      }
      pause() {
        this.paused = true;
        this.dispatchEvent(new Event('pause'));
      }
    }
  });
  const button = app.document.getElementById('btnPlayerPlay');
  app.initPlayerListeners();
  app.playTrack({ filePath: 'track.mp3' });
  await new Promise(setImmediate);
  assert.equal(button.textContent, '▶');
  button.click();
  assert.equal(attempts, 2);
  assert.equal(button.textContent, '❚❚');
  app.electronAPI = { scanLibrary: async () => [] };
  await app.scanAndLoadLibrary('empty');
  assert.equal(button.disabled, false);
  button.click();
  assert.equal(button.textContent, '▶');
});

test('shuffle visits each track, goes back through history and stops when repeat is off', () => {
  const app = renderer(['locales', 'utils', 'player'], {
    Audio: class extends EventTarget {
      async play() {}
    }
  });
  vm.runInContext("libraryTracks = ['a', 'b', 'c'].map(filePath => ({ filePath }))", app);
  app.initPlayerListeners();
  const button = (id) => app.document.getElementById(id);
  const source = () => vm.runInContext('audio.src', app);
  const ended = () => vm.runInContext('audio', app).dispatchEvent(new Event('ended'));
  button('btnRepeat').click();
  assert.equal(vm.runInContext('audio.loop', app), true);
  button('btnRepeat').click();
  assert.equal(vm.runInContext('audio.loop', app), false);
  button('btnShuffle').click();
  button('btnPlayerPlay').click();
  const first = source();
  ended();
  assert.notEqual(source(), first);
  button('btnPlayerPrev').click();
  assert.equal(source(), first);
  ended();
  const second = source();
  ended();
  const third = source();
  assert.equal(new Set([first, second, third]).size, 3);
  ended();
  assert.equal(source(), third);
  button('btnPlayerNext').click();
  assert.notEqual(source(), third);
});

test('overlapping library and player requests share a single cover read', async () => {
  let reads = 0;
  let reply;
  const app = renderer(['player'], {
    electronAPI: {
      readTrackCover: () => {
        reads++;
        return new Promise((resolve) => {
          reply = resolve;
        });
      }
    }
  });
  const first = app.loadCover('file');
  const second = app.loadCover('file');
  assert.equal(reads, 1);
  reply('artwork');
  assert.deepEqual(await Promise.all([first, second]), ['artwork', 'artwork']);
  assert.equal(app.getArtworkCache('file'), 'artwork');
});

test('tracks saved during a scan retain only metadata after their artwork is evicted', async () => {
  let reply;
  const app = renderer(['player'], {
    APP_CONFIG: { ARTWORK_CACHE_MAX: 1 },
    document: { getElementById: () => null },
    electronAPI: {
      scanLibrary: () => new Promise((resolve) => (reply = resolve)),
      readTrackCover: async () => 'from disk'
    }
  });
  const scan = app.scanAndLoadLibrary('A');
  for (const name of ['first', 'second']) {
    app.addTrackToPlayer({ filePath: `A/${name}`, artworkDataUrl: name, hasCover: true }, 'A');
  }
  reply([{ filePath: 'A/first' }]);
  await scan;
  const tracks = vm.runInContext('libraryTracks', app);
  assert.equal(tracks.length, 2);
  assert.ok(tracks.every((track) => !Object.hasOwn(track, 'artworkDataUrl')));
  assert.equal(app.getArtworkCache('A/first'), null);
  assert.equal(app.getArtworkCache('A/second'), 'second');
  assert.equal(await app.loadCover('A/first'), 'from disk');
  assert.equal(app.getArtworkCache('A/second'), null);
});

test('the artwork cache evicts by total size and keeps recently used covers', () => {
  const app = renderer(['player'], { APP_CONFIG: { ARTWORK_CACHE_MAX_CHARS: 10 } });
  app.setArtworkCache('recent', 'abcd');
  app.setArtworkCache('old', 'efgh');
  app.getArtworkCache('recent');
  app.setArtworkCache('new', 'ijk');
  assert.equal(app.getArtworkCache('recent'), 'abcd');
  assert.equal(app.getArtworkCache('old'), null);
  assert.equal(app.getArtworkCache('new'), 'ijk');
  app.setArtworkCache('recent', 'x'.repeat(11));
  assert.equal(app.getArtworkCache('recent'), null);
  assert.equal(app.getArtworkCache('new'), 'ijk');
});

test('concurrent saves preserve distinct SoundCloud tracks with the same filename', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { createId3v23Tag } = renderer(['id3']);
  const fileName = 'Artist - Test.mp3';
  const legacyUrl = 'https://soundcloud.com/artist/old';
  const legacy = createId3v23Tag('Test', 'Artist', null, { url: legacyUrl });
  fs.writeFileSync(path.join(directory, fileName), legacy);
  const legacyMatch = await checkTrackFile(directory, { fileName, soundCloudId: 1, soundCloudUrl: legacyUrl });
  assert.equal(legacyMatch.exists, true);
  const mobile = await checkTrackFile(directory, { fileName, soundCloudUrl: 'https://m.soundcloud.com/artist/old' });
  assert.equal(mobile.exists, true);

  const payload = (id) => ({
    fileName,
    soundCloudId: id,
    buffer: createId3v23Tag('Test', 'Artist', null, { soundCloudId: id })
  });
  fs.writeFileSync(path.join(directory, 'Artist - Test [2].mp3'), 'unidentified');
  const [first, second, repeat] = await Promise.all([
    saveTrackFile(directory, payload(2)),
    saveTrackFile(directory, payload(3)),
    saveTrackFile(directory, payload(2))
  ]);
  assert.equal(first.fileName, 'Artist - Test [2] (2).mp3');
  assert.equal(second.fileName, 'Artist - Test [3].mp3');
  assert.equal(repeat.filePath, first.filePath);
  assert.notEqual(first.exists, repeat.exists);
  assert.deepEqual(fs.readFileSync(path.join(directory, fileName)), Buffer.from(legacy));
  assert.equal(fs.readFileSync(path.join(directory, 'Artist - Test [2].mp3'), 'utf8'), 'unidentified');
  assert.ok(fs.readdirSync(directory).every((name) => name.endsWith('.mp3')));

  fs.unlinkSync(path.join(directory, fileName));
  fs.unlinkSync(path.join(directory, 'Artist - Test [2].mp3'));
  assert.equal((await checkTrackFile(directory, payload(2))).filePath, first.filePath);
  const unique = await saveTrackFile(directory, payload(4));
  assert.equal(unique.fileName, fileName);
});

test('a verified standard collision name skips enumeration and a changed identity triggers a fresh search', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const request = { fileName: 'Artist - Test.mp3', soundCloudId: 42 };
  const tag = renderer(['id3']).createId3v23Tag('Test', 'Artist', null, { soundCloudId: 42 });
  fs.writeFileSync(path.join(directory, request.fileName), 'foreign');
  const standard = path.join(directory, 'Artist - Test [42].mp3');
  fs.writeFileSync(standard, tag);
  const list = t.mock.method(fs.promises, 'readdir');
  assert.equal((await checkTrackFile(directory, request)).filePath, standard);
  assert.equal(list.mock.callCount(), 0);

  fs.writeFileSync(standard, 'different identity');
  const numbered = path.join(directory, 'Artist - Test [42] (7).mp3');
  fs.writeFileSync(numbered, tag);
  const result = await checkTrackFile(directory, request);
  assert.equal(result.exists, true);
  assert.equal(result.filePath, numbered);
  assert.equal(list.mock.callCount(), 1);
});

test('a numbered duplicate added after preflight is found and a changed tag is rechecked', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const request = { fileName: 'Artist - Test.mp3', soundCloudId: 42, soundCloudUrl: 'https://soundcloud.com/a/b' };
  const { createId3v23Tag } = renderer(['id3']);
  const tag = (soundCloudId) => createId3v23Tag('Test', 'Artist', null, { soundCloudId, url: request.soundCloudUrl });
  const numbered = path.join(directory, 'Artist - Test [42] (7).mp3');
  assert.equal((await checkTrackFile(directory, request)).exists, false);
  fs.writeFileSync(numbered, tag(42));
  const saved = await saveTrackFile(directory, { ...request, buffer: tag(42) });
  assert.equal(saved.exists, true);
  assert.equal(saved.filePath, numbered);
  fs.writeFileSync(numbered, tag(43));
  assert.equal((await checkTrackFile(directory, request)).exists, false);
  assert.deepEqual(fs.readdirSync(directory), [path.basename(numbered)]);
});

test('saving chooses another name if the intended file appears while writing', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const fileName = 'Artist - Test.mp3';
  const originalPath = path.join(directory, fileName);
  const writeFile = fs.promises.writeFile;
  t.mock.method(fs.promises, 'writeFile', async (...args) => {
    await writeFile(...args);
    await writeFile(originalPath, 'another file');
  });

  const result = await saveTrackFile(directory, { fileName, soundCloudId: 42, buffer: mp3Frames() });
  assert.equal(result.fileName, 'Artist - Test [42].mp3');
  assert.equal(fs.readFileSync(originalPath, 'utf8'), 'another file');
  assert.ok(fs.readdirSync(directory).every((name) => name.endsWith('.mp3')));
});

for (const publication of ['link', 'copyFile']) {
  test(publication + ' preserves racing files and reuses a matching track at publication', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const fileName = 'Artist - Race.mp3';
    const tag = renderer(['id3']).createId3v23Tag('Race', 'Artist', null, { soundCloudId: 42 });
    const payload = { fileName, soundCloudId: 42, buffer: tag };
    if (publication === 'copyFile') {
      t.mock.method(fs.promises, 'link', async () => {
        throw Object.assign(new Error(), { code: 'ENOTSUP' });
      });
    }
    const publish = fs.promises[publication];
    const occupied = new Map();
    const existing = Buffer.concat([tag, Buffer.from('other copy')]);
    t.mock.method(fs.promises, publication, async (source, destination, ...args) => {
      if (path.basename(destination) === 'Other.mp3') {
        await fs.promises.writeFile(destination, existing, { flag: 'wx' });
      } else if (occupied.size < 2) {
        const contents = 'foreign ' + occupied.size;
        await fs.promises.writeFile(destination, contents, { flag: 'wx' });
        occupied.set(destination, contents);
      }
      return publish(source, destination, ...args);
    });
    const saved = await saveTrackFile(directory, payload);
    assert.equal(saved.exists, false);
    assert.equal(saved.fileName, 'Artist - Race [42] (2).mp3');
    assert.deepEqual(fs.readFileSync(saved.filePath), Buffer.from(tag));
    for (const [file, contents] of occupied) assert.equal(fs.readFileSync(file, 'utf8'), contents);

    const skipped = await saveTrackFile(directory, { ...payload, fileName: 'Other.mp3' });
    assert.equal(skipped.exists, true);
    assert.deepEqual(fs.readFileSync(skipped.filePath), existing);
    assert.ok(fs.readdirSync(directory).every((name) => name.endsWith('.mp3')));
  });
}

test('invalid links stay local, and the queue accepts a corrected private link', async () => {
  for (const lang of ['en', 'ru']) {
    const targets = [];
    let refreshes = 0;
    const app = renderer(['locales', 'config', 'utils', 'soundcloud', 'downloader'], {
      localStorage: { getItem: (key) => (key === 'magnitola_lang' ? lang : null), setItem() {} },
      electronAPI: {
        refreshSoundCloudClientId: async () => {
          refreshes++;
          return 'fixture-client-id';
        }
      },
      fetch: async (url) => {
        targets.push(new URL(url).searchParams.get('url'));
        return Response.json({ kind: 'playlist', tracks: [] });
      }
    });
    const input = app.document.getElementById('inputUrl');
    for (input.value of [
      'pasted text',
      'https://example.invalid/file?token=synthetic',
      'https://soundcloud.com.example.invalid/a',
      'https://soundcloud.com@example.invalid/a',
      'ftp://soundcloud.com/a'
    ]) {
      await app.startDownloadFlow();
      assert.equal(app.document.getElementById('inputError').textContent, app.LOCALES[lang].invalidUrlError);
    }
    assert.deepEqual(targets, []);
    assert.equal(refreshes, 0);
    input.value = 'http://m.soundcloud.com/a/music/s-private?secret_token=test%2F';
    await app.startDownloadFlow();
    assert.deepEqual(targets, [input.value.replace('http:', 'https:')]);
    assert.equal(refreshes, 1);
  }
});

test('short links validate the expanded URL before resolve', async () => {
  const short = 'https://on.soundcloud.com/test';
  let destination = 'https://example.invalid/file';
  const calls = [];
  const app = renderer(['config', 'utils', 'soundcloud'], {
    fetch: async (url) => {
      calls.push(url);
      if (url === short) return { ok: true, url: destination };
      return Response.json({ kind: 'track' });
    }
  });
  const signal = new AbortController().signal;
  await assert.rejects(app.resolveSoundCloudUrl(short, signal), /invalidUrlError/);
  assert.deepEqual(calls, [short]);
  destination = 'https://www.soundcloud.com/artist/likes/?x=1';
  await app.resolveSoundCloudUrl(short, signal);
  assert.equal(new URL(calls[2]).searchParams.get('url'), 'https://www.soundcloud.com/artist?x=1');
});

test('stream fallback preserves retries, cancellation and the final failure reason', async () => {
  for (const scenario of ['404', 'transport', 'empty', 'abort', 'exhausted', 'range', 'map-only']) {
    const track = trackFixture();
    const first = track.media.transcodings[0];
    const second = { ...first, url: 'https://api-v2.soundcloud.com/second' };
    const ranged = scenario === 'range' || scenario === 'map-only';
    if (ranged) {
      first.format = { protocol: 'hls' };
      second.format = { protocol: 'progressive' };
    }
    if (scenario !== 'map-only') track.media.transcodings.push(second);
    const controller = new AbortController();
    const updates = [];
    const counts = [0, 0, 0];
    const unexpected = [];
    const app = mockAudioDownload(null, {
      L: { hlsByteRangeUnsupported: 'unsupported byte ranges' },
      fetch: async (url) => {
        const pathname = new URL(url).pathname;
        if (pathname === '/stream' || pathname === '/second') {
          return Response.json({ url: 'https://fixture' + pathname + '/audio' });
        }
        if (pathname === '/stream/audio') {
          counts[0]++;
          if (scenario === 'abort') controller.abort();
          if (scenario === '404') return new Response(null, { status: 404 });
          if (scenario === 'empty') return new Response(new Uint8Array());
          if (ranged) return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n/variant');
          throw new Error('transport failed');
        }
        if (pathname === '/variant') {
          const tag = scenario === 'range' ? '#EXT-X-BYTERANGE:2@0' : '#EXT-X-MAP:URI="init",BYTERANGE="2@0"';
          const segments = scenario === 'range' ? 'segment\n#EXT-X-BYTERANGE:2@2\nsegment' : 'segment';
          return new Response(`#EXTM3U\n${tag}\n${segments}`);
        }
        if (pathname === '/second/audio') {
          counts[1]++;
          return scenario === 'exhausted' ? new Response(null, { status: 410 }) : new Response(mp3Frames());
        }
        unexpected.push(pathname);
        return new Response(null, { status: 404 });
      },
      electronAPI: {
        saveTrack: async ({ buffer }) => {
          assert.deepEqual(buffer.subarray(-834), mp3Frames());
          counts[2]++;
          return { success: true, filePath: 'out/test.mp3' };
        }
      },
      addTrackToPlayer() {}
    });
    app.APP_CONFIG.RETRY_BASE_DELAY_MS = 1;
    app.APP_CONFIG.RETRY_JITTER_MS = 1;
    const result = app.downloadTrack(track, 1, 1, null, {}, 'out', controller.signal, (update) => updates.push(update));
    if (scenario === 'abort') await assert.rejects(result, { name: 'AbortError' });
    else if (scenario === 'exhausted' || scenario === 'map-only') {
      assert.equal(await result, false);
      const failures = updates.filter((update) => update.status === 'fail');
      assert.deepEqual(
        failures.map((update) => update.reason),
        [ranged ? 'hlsByteRangeUnsupported' : 'HTTP 410']
      );
    } else assert.equal(await result, true);
    const expected = {
      404: [1, 1, 1],
      transport: [3, 1, 1],
      empty: [1, 1, 1],
      abort: [1, 0, 0],
      exhausted: [3, 1, 0],
      range: [1, 1, 1],
      'map-only': [1, 0, 0]
    };
    assert.deepEqual(counts, expected[scenario], scenario);
    assert.deepEqual(unexpected, []);
  }
});

test('HLS reports DRM only when every available source and rendition is protected', async () => {
  const protectedMedia = '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="key"\nprotected-segment';
  const fairPlay = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,KEYFORMAT="com.apple.streamingkeydelivery"\nprotected-segment';
  const master = (...names) => '#EXTM3U\n' + names.map((name) => '#EXT-X-STREAM-INF:BANDWIDTH=8\n' + name).join('\n');
  const bodies = {
    protected: protectedMedia,
    fairplay: fairPlay,
    locked: master('protected', 'fairplay'),
    mixed: master('error', 'protected'),
    fallback: master('protected', 'clear'),
    clear: '#EXTM3U\naudio',
    audio: mp3Frames(),
    empty: '#EXTM3U'
  };
  for (const [sources, expected] of [
    [['protected'], 'drm'],
    [['locked', 'declared'], 'drm'],
    [['mixed'], 'fail'],
    [['empty', 'protected'], 'fail'],
    [['error', 'locked'], 'fail'],
    [['protected', 'clear'], 'done'],
    [['fallback'], 'done']
  ]) {
    const track = trackFixture();
    track.media.transcodings = sources.map((name) => ({
      url: 'https://api-v2.soundcloud.com/info/' + name,
      format: { protocol: name === 'declared' ? 'cbc-encrypted-hls' : 'hls' }
    }));
    const updates = [];
    const unexpected = [];
    let saves = 0;
    const app = mockAudioDownload(null, {
      fetch: async (url) => {
        const path = new URL(url).pathname;
        if (path.startsWith('/info/')) return Response.json({ url: 'https://fixture/' + path.slice(6) });
        const name = path.slice(1);
        if (Object.hasOwn(bodies, name)) return new Response(bodies[name]);
        if (name !== 'error') unexpected.push(name);
        return new Response(null, { status: 404 });
      },
      electronAPI: {
        saveTrack: async () => {
          saves++;
          return { success: true, filePath: 'out/test.mp3' };
        }
      },
      addTrackToPlayer() {}
    });
    await app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, (update) =>
      updates.push(update)
    );
    assert.equal(updates.at(-1).status, expected, sources.join(', '));
    assert.equal(
      updates.some((update) => update.stage === 'drmProtected'),
      expected === 'drm'
    );
    if (sources.includes('error') || sources.includes('mixed')) assert.equal(updates.at(-1).reason, 'HTTP 404');
    assert.equal(saves, Number(expected === 'done'));
    assert.deepEqual(unexpected, []);
  }
});

test('a ranged HLS rendition falls back within the same master before reading media', async () => {
  const track = trackFixture();
  track.media.transcodings[0].format.protocol = 'hls';
  const requests = [];
  const frames = mp3Frames();
  const bodies = {
    '/master': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2\nranged\n#EXT-X-STREAM-INF:BANDWIDTH=1\nplain',
    '/ranged': '#EXTM3U\n#EXT-X-MAP:BYTERANGE="2@0",URI="init"\nskip',
    '/plain': '#EXTM3U\n#EXT-X-MAP:URI="init,BYTERANGE=fake"\nsound',
    '/init,BYTERANGE=fake': frames.subarray(0, 4),
    '/sound': frames.subarray(4)
  };
  let saved;
  const app = mockAudioDownload(null, {
    fetch: async (url) => {
      if (url.includes('stream?')) return Response.json({ url: 'https://fixture/master' });
      const name = new URL(url).pathname;
      requests.push(name);
      return Object.hasOwn(bodies, name) ? new Response(bodies[name]) : new Response(null, { status: 404 });
    },
    electronAPI: {
      saveTrack: async ({ buffer }) => {
        saved = buffer;
        return { success: true, filePath: 'out/test.mp3' };
      }
    },
    addTrackToPlayer() {}
  });
  assert.equal(await app.downloadTrack(track, 1, 1, null, {}, 'out', new AbortController().signal, () => {}), true);
  assert.deepEqual(saved.subarray(-frames.length), frames);
  assert.deepEqual(requests, Object.keys(bodies));
});

test('a stored HLS range error renders in the current queue language', () => {
  const app = renderer(['locales', 'downloader']);
  for (const lang of ['ru', 'en']) {
    app.L = app.LOCALES[lang];
    const row = app.document.createElement('div');
    app.renderReason(row, 'fail', 'hlsByteRangeUnsupported');
    assert.equal(row.children[0].textContent, app.LOCALES[lang].hlsByteRangeUnsupported);
  }
});

test('changing tracks rotates animations while resuming keeps the current one', async () => {
  const listeners = {};
  const ctx = renderer(['player'], {
    Audio: class {
      addEventListener(name, callback) {
        listeners[name] = callback;
      }
    },
    electronAPI: { listAnimations: async () => ['first.mp4', 'second.webm'] }
  });
  const video = ctx.document.getElementById('playbackAnimation');
  video.play = async () => {
    video.paused = false;
  };
  video.pause = () => {
    video.paused = true;
  };
  ctx.initPlayerListeners();
  vm.runInContext("currentPlayingTrack = { filePath: 'a.mp3' }", ctx);
  await listeners.playing();
  const first = video.src;
  assert.match(first, /assets\/animations\/(first\.mp4|second\.webm)$/);
  assert.equal(video.hidden, false);
  const idle = ctx.document.getElementById('idleGif');
  assert.equal(idle.hidden, true);
  listeners.pause();
  assert.equal(video.paused, true);
  assert.equal(video.hidden, false);
  assert.equal(idle.hidden, true);
  await listeners.playing();
  assert.equal(video.paused, false);
  assert.equal(video.src, first);
  listeners.waiting();
  assert.equal(idle.hidden, false);
  assert.equal(video.hidden, true);
  await listeners.playing();
  assert.equal(idle.hidden, true);
  assert.equal(video.src, first);
  vm.runInContext("currentPlayingTrack = { filePath: 'b.mp3' }", ctx);
  await listeners.playing();
  assert.notEqual(video.src, first);
});
