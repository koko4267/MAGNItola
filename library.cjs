const fs = require('node:fs/promises');
const path = require('node:path');
const { readId3Frames, ID3_PREFIX_BYTES } = require('./id3-reader.cjs');

const AUDIO_MIMES = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus'
};

const MAX_TEXT_BYTES = 8192;
const MAX_COVER_BYTES = 10 * 1024 * 1024;
const metadataFrames = new Map([
  ['TIT2', MAX_TEXT_BYTES],
  ['TPE1', MAX_TEXT_BYTES],
  ['APIC', 0]
]);
const coverFrames = new Map([['APIC', MAX_COVER_BYTES]]);
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function readLibraryFrames(filePath, limits, buffer) {
  const frames = new Map();
  try {
    for await (const [id, data] of readId3Frames(filePath, limits, buffer)) {
      if (!frames.has(id)) frames.set(id, data);
      if (frames.size === limits.size) break;
    }
  } catch {
    // Files can disappear or become unavailable between enumeration and reading.
  }
  return frames;
}

function decodeId3Text(frame) {
  if (!frame) return '';
  const encoding = frame[0];
  let text;
  if (encoding === 0) text = frame.toString('latin1', 1);
  else if (encoding === 1)
    text = new TextDecoder(frame[1] === 0xfe ? 'utf-16be' : 'utf-16le').decode(frame.subarray(1));
  else if (encoding === 2) text = new TextDecoder('utf-16be').decode(frame.subarray(1));
  else if (encoding === 3) text = new TextDecoder().decode(frame.subarray(1));
  return text?.replace(/\0+$/, '').trim() || '';
}

async function readTrackCover(filePath) {
  const frame = (await readLibraryFrames(filePath, coverFrames)).get('APIC');
  if (!frame) return null;
  const mimeEnd = frame.indexOf(0, 1);
  const descriptionStart = mimeEnd + 2;
  if (mimeEnd === -1 || descriptionStart >= frame.length || frame[0] > 3) return null;

  const terminatorSize = frame[0] === 1 || frame[0] === 2 ? 2 : 1;
  let offset = descriptionStart;
  while (offset + terminatorSize <= frame.length) {
    if (frame[offset] === 0 && (terminatorSize === 1 || frame[offset + 1] === 0)) break;
    offset += terminatorSize;
  }
  const image = frame.subarray(offset + terminatorSize);
  if (image.subarray(0, pngSignature.length).equals(pngSignature)) {
    return 'data:image/png;base64,' + image.toString('base64');
  }
  if (image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff) {
    return 'data:image/jpeg;base64,' + image.toString('base64');
  }
  return null;
}

async function collectMediaFiles(dir, results, signal, depth = 0) {
  signal?.throwIfAborted();
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    signal?.throwIfAborted();
    for (const entry of entries) {
      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (Object.hasOwn(AUDIO_MIMES, ext)) {
          results.push(path.join(dir, entry.name));
        }
      } else if (depth < 4 && entry.isDirectory()) {
        const dirName = entry.name.toLowerCase();
        if (
          dirName.startsWith('.') ||
          dirName === 'node_modules' ||
          dirName === 'appdata' ||
          dirName === '$recycle.bin'
        ) {
          continue;
        }
        await collectMediaFiles(path.join(dir, entry.name), results, signal, depth + 1);
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (depth === 0) throw error;
  }
}

async function readMetadata(fullPath, buffer) {
  const fileName = path.basename(fullPath);
  const baseName = path.parse(fileName).name;
  const separator = baseName.indexOf(' - ');
  const frames = await readLibraryFrames(fullPath, metadataFrames, buffer);
  const title = decodeId3Text(frames.get('TIT2')) || (separator < 0 ? baseName : baseName.slice(separator + 3).trim());
  const artist =
    decodeId3Text(frames.get('TPE1')) || (separator < 0 ? 'MAGNItola' : baseName.slice(0, separator).trim());

  return {
    id: fullPath,
    filePath: fullPath,
    fileName,
    title,
    artist,
    hasCover: frames.has('APIC'),
    duration: 0
  };
}

async function scanLibrary(folder, signal) {
  const files = [];
  await collectMediaFiles(folder, files, signal);
  const tracks = new Array(files.length);
  let next = 0;
  async function worker() {
    const buffer = Buffer.alloc(ID3_PREFIX_BYTES);
    while (next < files.length && !signal?.aborted) {
      const index = next++;
      tracks[index] = await readMetadata(files[index], buffer);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, worker));
  signal?.throwIfAborted();
  return tracks;
}

module.exports = { scanLibrary, readTrackCover, AUDIO_MIMES };
