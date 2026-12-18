// Run with npm run test:electron from the repository root.
const { app, dialog } = require('electron');
const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const console = require('node:console');
const fs = require('node:fs');
const { createServer } = require('node:http');
const process = require('node:process');
const path = require('node:path');
const { setTimeout, clearTimeout } = require('node:timers');
const { setTimeout: delay } = require('node:timers/promises');

const temp = process.argv[2];
const first = path.join(temp, 'first');
const second = path.join(temp, 'second');
fs.mkdirSync(first);
fs.mkdirSync(second);

// Twelve seconds of unsigned 8-bit mono PCM at 8 kHz.
const wav = Buffer.alloc(44 + 12 * 8000, 128);
wav.write('RIFF');
wav.writeUInt32LE(wav.length - 8, 4);
wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(8000, 28);
wav.writeUInt16LE(1, 32);
wav.writeUInt16LE(8, 34);
wav.write('data', 36);
wav.writeUInt32LE(wav.length - 44, 40);
fs.writeFileSync(path.join(first, 'playing.wav'), wav);
fs.writeFileSync(path.join(first, 'unused.wav'), wav);
fs.writeFileSync(path.join(second, 'next.wav'), wav);

app.setPath('userData', temp);
app.setPath('downloads', first);
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [second] });

async function checkNetworkPolicy(session) {
  const received = [];
  const server = createServer((req, res) => {
    received.push(req.url);
    if (req.url === '/redirect') res.writeHead(302, { Location: '/media?track_authorization=test-only' });
    res.end();
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const origin = 'http://127.0.0.1:' + server.address().port;
    assert.equal((await session.fetch(origin + '/media?signature=test')).status, 200);
    await assert.rejects(session.fetch(origin + '/media?client_id=test-only'));
    await assert.rejects(session.fetch(origin + '/redirect'));
    assert.deepEqual(received, ['/media?signature=test', '/redirect']);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function check(contents) {
  const run = (script) => contents.executeJavaScript(script, true);
  async function until(condition) {
    for (let i = 0; i < 200; i++) {
      if (await run(condition)) return;
      await delay(50);
    }
    throw new Error('Timed out waiting for ' + condition);
  }
  async function range(folder, name) {
    const url = 'media://local/' + encodeURIComponent(path.join(folder, name));
    return contents.session.fetch(url, { headers: { Range: 'bytes=64044-64047' } });
  }
  await until('libraryTracks.length === 2');
  assert.equal(await run('window.electronAPI.getDefaultDownloadsFolder()'), first);
  assert.equal(await run("typeof window.require === 'undefined' && typeof window.ipcRenderer === 'undefined'"), true);
  const bridge = await run('Object.keys(window.electronAPI).sort()');
  assert.deepEqual(
    bridge,
    [
      'cancelClientRefresh',
      'checkFileExists',
      'getDefaultDownloadsFolder',
      'listAnimations',
      'readClipboard',
      'readTrackCover',
      'refreshSoundCloudClientId',
      'saveTrack',
      'scanLibrary',
      'selectFolder',
      'setPlayingTrack'
    ].sort()
  );
  for (const lang of ['ru', 'en']) {
    await run("document.getElementById('btnToggleLang').click()");
    assert.equal(await run('document.documentElement.lang'), lang);
    assert.equal(await run("document.getElementById('playerSeekInput').getAttribute('aria-label') === L.seek"), true);
  }
  const progress = await run(`(() => {
    const track = document.querySelector('.progress-track');
    const fill = document.getElementById('trackProgressFill');
    const cellPercent = 100 / Math.floor(track.clientWidth / 9);
    const widths = [0, 0.1, 1.9 * cellPercent, 2.1 * cellPercent, 2.9 * cellPercent, 100, 0].map(percent => {
      setDownloadProgress(percent);
      return fill.getBoundingClientRect().width;
    });
    return { widths, full: track.getBoundingClientRect().width - 2 };
  })()`);
  assert.deepEqual(progress.widths, [0, 9, 9, 18, 18, progress.full, 0]);
  const queue = await run(`(() => {
    const list = document.getElementById('queueListContainer');
    renderDownloadQueue(Array.from({length: 1000}, (_, i) => ({
      title: i === 999 ? '' : '<' + i + '>', user: {username: 'Artist'}
    })));
    const rows = [...list.querySelectorAll('.queue-item-row')];
    const last = document.getElementById('queueItem-999');
    updateQueueItemStatus(998, 'fail', 'hlsByteRangeUnsupported');
    updateQueueItemStatus(999, 'down');
    document.getElementById('btnToggleLang').click();
    const rect = last.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    const values = {
      retained: rows.every(row => row === document.getElementById(row.id)),
      visible: rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1,
      translated: last.children[0].textContent === L.queueStatusDown && last.children[1].textContent === L.untitled &&
        document.querySelector('#queueItem-998 .queue-reason').textContent === L.hlsByteRangeUnsupported,
      counter: document.getElementById('queueHeaderCount').textContent,
      ordered: [...list.querySelectorAll('.queue-item-row')].every((row, i) => row.id === 'queueItem-' + i),
      literalTitle: document.querySelector('#queueItem-0 .queue-item-title').textContent
    };
    updateQueueItemStatus(999, 'done');
    for (let i = 0; i < 1000; i += 7) updateQueueItemStatus(i, 'fail', 'disk full');
    const estimated = list.scrollHeight;
    for (const group of list.querySelectorAll('.queue-row-group')) group.style.contentVisibility = 'visible';
    values.heightError = Math.abs(list.scrollHeight - estimated);
    document.getElementById('btnToggleLang').click();
    values.english = last.firstElementChild.title === L.saved;
    renderDownloadQueue([]);
    return values;
  })()`);
  assert.deepEqual(queue, {
    retained: true,
    visible: true,
    translated: true,
    counter: '1/1000',
    ordered: true,
    literalTitle: '<0>',
    heightError: 0,
    english: true
  });
  await checkNetworkPolicy(contents.session);
  const mediaUrl = 'media://local/' + encodeURIComponent(path.join(first, 'playing.wav'));
  const full = await contents.session.fetch(mediaUrl);
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), wav);
  const suffix = await contents.session.fetch(mediaUrl, { headers: { Range: 'bytes=-2' } });
  assert.equal(suffix.status, 206);
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), wav.subarray(-2));
  for (const end of ['', String(wav.length + 100)]) {
    const tail = await contents.session.fetch(mediaUrl, {
      headers: { Range: 'bytes=' + (wav.length - 4) + '-' + end }
    });
    assert.equal(tail.status, 206);
    assert.equal(tail.headers.get('content-length'), '4');
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), wav.subarray(-4));
  }
  for (const range of ['bytes=-0', 'bytes=2-1']) {
    assert.equal((await contents.session.fetch(mediaUrl, { headers: { Range: range } })).status, 416);
  }
  const outside = await contents.session.fetch(mediaUrl, { headers: { Range: 'bytes=' + wav.length + '-' } });
  assert.equal(outside.status, 416);
  assert.equal(outside.headers.get('content-range'), 'bytes */' + wav.length);
  assert.equal((await contents.session.fetch(mediaUrl, { headers: { Range: 'invalid' } })).status, 400);
  await run(`const video = document.getElementById('playbackAnimation');
    const idle = document.getElementById('idleGif');`);
  await until('idle.complete && idle.naturalWidth > 0 && !idle.hidden && video.hidden');
  assert.match(await run('idle.currentSrc'), /\/assets\/images\/idle\.gif$/);
  await run("audio.muted = true; playTrack(libraryTracks.find(track => track.fileName === 'playing.wav'))");
  await until('audio.currentTime > 0 && !audio.paused');
  await until('video.currentTime > 0 && !video.paused && !video.hidden && idle.hidden');
  const firstAnimation = await run('video.currentSrc');
  assert.match(firstAnimation, /\/assets\/animations\/[^/]+\.(mp4|webm)$/i);
  await run("document.getElementById('btnPlayerPlay').click()");
  await until('audio.paused && video.paused && !video.hidden && idle.hidden');
  const { x, y } = await run(`(() => {
    const rect = document.getElementById('playerSeekInput').getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width * 0.25), y: Math.round(rect.top + rect.height / 2) };
  })()`);
  contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  await until('Math.abs(audio.currentTime - 3) < 0.15 && audio.paused && !audio.seeking');
  const pausedAt = await run('video.currentTime');
  await delay(100);
  assert.equal(await run('video.currentTime'), pausedAt);
  await run("document.getElementById('btnPlayerPlay').click()");
  await until(`!audio.paused && !video.paused && video.currentTime !== ${pausedAt}`);
  assert.equal(await run('video.currentSrc'), firstAnimation);
  await run("document.getElementById('btnBrowseFolder').click()");
  await until("libraryTracks.length === 1 && libraryTracks[0].fileName === 'next.wav'");
  assert.equal((await range(first, 'unused.wav')).status, 403);
  const response = await range(first, 'playing.wav');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 64044-64047/' + wav.length);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), wav.subarray(64044, 64048));
  await run(`const seek = document.getElementById('playerSeekInput');
    seek.value = 8;
    seek.dispatchEvent(new Event('change'));`);
  await until(
    "audio.currentTime > 8.1 && !audio.seeking && !audio.paused && currentPlayingTrack.fileName === 'playing.wav'"
  );
  await run('playTrack(libraryTracks[0])');
  await until('audio.currentTime > 0 && !audio.paused');
  await until(`!video.hidden && !video.paused && idle.hidden && video.currentTime > 0 &&
    video.currentSrc !== ${JSON.stringify(firstAnimation)}`);
  assert.equal((await range(first, 'playing.wav')).status, 403);
  await run(`document.getElementById('btnRepeat').click();
    document.getElementById('btnRepeat').click();
    audio.currentTime = audio.duration - 0.25;`);
  await until('audio.ended && video.paused && video.hidden && !idle.hidden && idle.naturalWidth > 0');
  console.log('Playback and seek after folder change passed; old media registrations released.');
  console.log('Video rotation, pause, resume and idle animation passed with local tracks.');

  // Keep the worker, IPC and filesystem real. Only the SoundCloud and CDN responses are fixtures.
  const cover = fs.readFileSync(require.resolve('../assets/images/ru.png')).toString('base64');
  await run(`
    localStorage.setItem('magnitola_sc_client_id', 'fixture');
    let attempts = 0;
    let audioDownloads = 0;
    window.fetch = async (url, { signal }) => {
      if (url === 'assets/images/ru.png') return new Response(Uint8Array.fromBase64('${cover}'));
      switch (new URL(url).pathname) {
        case '/resolve':
          if (++attempts === 1) {
            return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
          }
          return Response.json({
            kind: 'track', id: 42, title: 'Fixture', user: { username: 'Artist' }, artwork_url: 'assets/images/ru.png',
            media: { transcodings: [{
              url: 'https://api-v2.soundcloud.com/stream',
              format: { protocol: 'progressive', mime_type: 'audio/wav' }
            }] }
          });
        case '/stream':
          return Response.json({ url: 'https://fixture/audio' });
        case '/audio':
          audioDownloads++;
          return new Response(Uint8Array.fromBase64('${wav.toString('base64')}'));
        default:
          throw new Error('Unexpected request');
      }
    };
    const button = id => document.getElementById(id);
    button('inputUrl').value = 'https://soundcloud.com/artist/fixture';
    button('btnStartDownload').click();
    button('btnToggleLang').click();
  `);
  await until(
    "attempts === 1 && isDownloading() && button('currentTrackTitle').textContent === LOCALES.ru.resolvingUrl"
  );
  await run("button('btnStopDownload').click()");
  await until("!isDownloading() && button('currentTrackTitle').textContent === LOCALES.ru.stopped");
  await run("button('btnStartDownload').click()");
  await until("!isDownloading() && downloadQueue[0]?.status === 'done'");
  const saved = path.join(second, 'Artist - Fixture.mp3');
  assert.equal(await run('libraryTracks[0].filePath'), saved);
  const mp3 = fs.readFileSync(saved);
  assert.equal(mp3.toString('ascii', 0, 3), 'ID3');
  assert.ok(mp3.includes('image/png'));
  assert.equal(await run('getArtworkCache(libraryTracks[0].filePath)'), 'data:image/png;base64,' + cover);
  assert.equal(await run('electronAPI.readTrackCover(libraryTracks[0].filePath)'), 'data:image/png;base64,' + cover);
  await run("button('btnToggleLang').click(); button('btnStartDownload').click()");
  await until("!isDownloading() && downloadQueue[0]?.status === 'skip'");
  assert.equal(await run('audioDownloads'), 1);
  assert.equal(await run('libraryTracks.length'), 2);
  await run('playTrack(libraryTracks[0])');
  await until('audio.currentTime > 0 && !audio.paused && Math.abs(audio.duration - 12) < 0.2');
  console.log('Stop, restart, WAV to MP3, save, duplicate detection and MP3 playback passed.');
}

const watchdog = setTimeout(() => {
  console.error('Electron smoke test timed out');
  app.exit(1);
}, 90000);
app.once('browser-window-created', (_event, window) => {
  window.webContents.once('did-finish-load', async () => {
    try {
      await check(window.webContents);
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
app.once('quit', () => {
  clearTimeout(watchdog);
});
require('../main.js');
