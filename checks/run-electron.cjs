const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const process = require('node:process');

// Windows can hold the temporary profile open until Electron has exited.
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'magnitola-seek-'));
try {
  const child = spawnSync(require('electron'), [require.resolve('./library-seek.cjs'), temp], { stdio: 'inherit' });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
