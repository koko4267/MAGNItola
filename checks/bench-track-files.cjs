// node checks/bench-track-files.cjs [path to an alternate track-files.cjs]
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const console = require('node:console');
const process = require('node:process');
const { performance } = require('node:perf_hooks');
const { Buffer } = require('node:buffer');
const { checkTrackFile, saveTrackFile } = require(path.resolve(process.argv[2] || 'track-files.cjs'));

async function measure() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'magnitola-files-'));
  const readdir = fs.readdir;
  let calls = 0;
  let names = 0;
  let readMs = 0;
  fs.readdir = async (...args) => {
    const start = performance.now();
    const entries = await readdir(...args);
    readMs += performance.now() - start;
    calls++;
    names += entries.length;
    return entries;
  };
  try {
    let filled = 0;
    for (const size of [100, 1000, 10000]) {
      while (filled < size) {
        const writes = [];
        while (writes.length < 32 && filled < size)
          writes.push(fs.writeFile(path.join(directory, 'library-' + filled++ + '.mp3'), ''));
        await Promise.all(writes);
      }
      for (let run = 0; run < 4; run++) {
        calls = names = readMs = 0;
        const saved = [];
        const start = performance.now();
        for (let i = 0; i < 32; i++) {
          const payload = { fileName: 'new-' + i + '.mp3', soundCloudId: i + 1, buffer: Buffer.alloc(1024) };
          if ((await checkTrackFile(directory, payload)).exists) throw new Error('unexpected match');
          saved.push((await saveTrackFile(directory, payload)).filePath);
        }
        console.log(JSON.stringify({ size, run, ms: performance.now() - start, calls, names, readMs }));
        await Promise.all(saved.map((file) => fs.unlink(file)));
      }
      // A collision already saved by the application; repeat a normal preflight lookup.
      const suffix = path.join(directory, 'library-0 [42].mp3');
      const replaced = path.join(directory, 'library-1.mp3');
      await fs.rename(replaced, suffix);
      const identity = Buffer.from('\0SoundCloud Track ID\0' + '42');
      const tag = Buffer.alloc(20 + identity.length);
      tag.write('ID3');
      tag[3] = 3;
      tag[9] = 10 + identity.length;
      tag.write('TXXX', 10);
      tag.writeUInt32BE(identity.length, 14);
      identity.copy(tag, 20);
      await fs.writeFile(suffix, tag);
      for (let run = 0; run < 4; run++) {
        calls = names = readMs = 0;
        const start = performance.now();
        for (let i = 0; i < 32; i++) {
          const result = await checkTrackFile(directory, { fileName: 'library-0.mp3', soundCloudId: 42 });
          if (result.filePath !== suffix || !result.exists) throw new Error('collision lookup failed');
        }
        console.log(
          JSON.stringify({
            scenario: 'existing collision',
            size,
            run,
            ms: performance.now() - start,
            calls,
            names,
            readMs
          })
        );
      }
      await fs.rename(suffix, replaced);
    }
  } finally {
    fs.readdir = readdir;
    await fs.rm(directory, { recursive: true, force: true });
  }
}
measure().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
