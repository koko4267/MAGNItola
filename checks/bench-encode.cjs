// electron checks/bench-encode.cjs [minutes]
const { app, BrowserWindow } = require('electron');
const process = require('node:process');
const console = require('node:console');
const { setInterval, clearInterval } = require('node:timers');

async function measure() {
  const minutes = Number(process.argv[2] || 6);
  if (!(minutes > 0 && minutes <= 30)) throw new Error('Expected a duration of up to 30 minutes');
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await window.loadFile(require.resolve('../index.html'));
  const pid = window.webContents.getOSProcessId();
  const run = (code) => window.webContents.executeJavaScript(code);
  await run(`window.fixture = new AudioBuffer({ length: ${Math.round(minutes * 60 * 44100) + 13}, numberOfChannels: 2, sampleRate: 44100 });
    for (let c = 0; c < 2; c++) {
      const channel = fixture.getChannelData(c);
      const cycle = Float32Array.from({length: 4410}, (_, i) => .3 * Math.sin(i * (c + 2) * Math.PI / 105));
      for (let i = 0; i < channel.length; i += cycle.length) channel.set(cycle.subarray(0, channel.length - i), i);
    }`);
  const sample = () => app.getAppMetrics().find((p) => p.pid === pid).memory.workingSetSize / 1024;
  const startMiB = sample();
  let peakMiB = startMiB;
  const debuggerApi = window.webContents.debugger;
  debuggerApi.attach();
  const traceEvents = [];
  const finished = Promise.withResolvers();
  debuggerApi.on('message', (_event, method, params) => {
    if (method === 'Tracing.dataCollected') {
      for (const e of params.value)
        if (e.pid === pid && ['thread_name', 'MinorGC', 'MajorGC'].includes(e.name)) traceEvents.push(e);
    }
    if (method === 'Tracing.tracingComplete') finished.resolve();
  });
  await debuggerApi.sendCommand('Tracing.start', { categories: 'v8,devtools.timeline', transferMode: 'ReportEvents' });
  const timer = setInterval(() => {
    peakMiB = Math.max(peakMiB, sample());
  }, 50);
  try {
    const result = await run(`(async () => {
      const start = performance.now();
      const bytes = await encodeAudioBufferWithWorker(fixture, 192, null, new AbortController().signal);
      const elapsedMs = performance.now() - start;
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { elapsedMs, bytes: bytes.length, sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') };
    })()`);
    clearInterval(timer);
    await debuggerApi.sendCommand('Tracing.end');
    await finished.promise;
    const workerThreads = new Set(
      traceEvents
        .filter((e) => e.pid === pid && e.name === 'thread_name' && /DedicatedWorker/i.test(e.args.name))
        .map((e) => e.tid)
    );
    const gc = traceEvents.filter(
      (e) => e.pid === pid && workerThreads.has(e.tid) && e.ph === 'X' && ['MinorGC', 'MajorGC'].includes(e.name)
    );
    console.log(
      JSON.stringify({
        minutes,
        startMiB,
        peakMiB,
        gcEvents: gc.length,
        gcMs: gc.reduce((sum, e) => sum + e.dur / 1000, 0),
        ...result
      })
    );
    if (!gc.length) throw new Error('No GC events were captured for the encoder worker.');
  } finally {
    clearInterval(timer);
    debuggerApi.detach();
    window.destroy();
  }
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
