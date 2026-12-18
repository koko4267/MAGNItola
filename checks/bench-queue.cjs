// electron checks/bench-queue.cjs
const { app, BrowserWindow } = require('electron');
const console = require('node:console');
const process = require('node:process');
const path = require('node:path');

async function measure() {
  const window = new BrowserWindow({
    width: 950,
    height: 600,
    show: true,
    webPreferences: { backgroundThrottling: false }
  });
  await window.loadFile(process.argv[2] ? path.resolve(process.argv[2]) : require.resolve('../index.html'));
  await window.webContents.executeJavaScript(`document.fonts.ready`);
  for (const kind of ['playlist', 'likes']) {
    for (const size of [100, 1000, 10000]) {
      const results = await window.webContents.executeJavaScript(`(async () => {
        const size = ${size}, kind = '${kind}';
        window.electronAPI = { refreshSoundCloudClientId: async () => 'fixture-client-id' };
        const tracks = Array.from({length: size}, (_, i) => ({
          id: i + 1, title: 'Track ' + i, user: {username: 'Artist ' + i % 17}, media: {transcodings: []}
        }));
        window.fetchWithRetry = async (url) => {
          const endpoint = new URL(url);
          if (endpoint.pathname === '/resolve') return Response.json(kind === 'playlist'
            ? { kind, title: 'Playlist', tracks } : { kind: 'user', id: 1 });
          const offset = Number(endpoint.searchParams.get('offset'));
          const collection = tracks.slice(offset, offset + 50).map(track => ({track}));
          return Response.json({collection, next_href: offset + 50 < size ? '?offset=' + (offset + 50) : null});
        };
        const resolved = await resolveSoundCloudUrl('https://soundcloud.com/fixture', new AbortController().signal);
        if (resolved.tracks.length !== size) throw new Error('Incomplete queue fixture');
        const list = document.getElementById('queueListContainer');
        const toggle = document.getElementById('btnToggleLang');
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const elapsed = async fn => {
          await frame();
          const start = performance.now();
          fn();
          document.getElementById('queueItem-0').getBoundingClientRect();
          void list.scrollHeight;
          const layoutMs = performance.now() - start;
          await frame();
          return { layoutMs, frameMs: performance.now() - start };
        };
        const results = [];
        for (let run = 0; run < 6; run++) {
          downloadQueue = [];
          completedCount = 0;
          renderDownloadQueue();
          setLanguage('en');
          void list.scrollHeight;
          downloadQueue = resolved.tracks.map(track => ({track, status: 'wait', reason: ''}));
          const initial = await elapsed(renderDownloadQueue);
          updateQueueItemStatus(1, 'fail', 'hlsByteRangeUnsupported');
          updateQueueItemStatus(2, 'down');
          void list.scrollHeight;
          const original = document.getElementById('queueItem-0');
          const ru = await elapsed(() => toggle.click());
          const en = await elapsed(() => toggle.click());
          if (run) results.push({initial, ru, en, rows: list.querySelectorAll('.queue-item-row').length,
            reused: original === document.getElementById('queueItem-0')});
        }
        return results;
      })()`);
      console.log(JSON.stringify({ kind, size, samples: results }));
    }
  }
  window.destroy();
}
app
  .whenReady()
  .then(measure)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    }
  );
