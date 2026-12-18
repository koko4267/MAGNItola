const fs = require('node:fs/promises');

const ID3_HEADER_SIZE = 10;
const ID3_PREFIX_BYTES = 8192;
const MAX_ID3_FRAMES = 256;

function readSynchsafeSize(bytes) {
  if (bytes.some((byte) => byte >= 128)) return -1;
  return bytes.reduce((size, byte) => size * 128 + byte, 0);
}

// Yield only the requested frames. A zero limit asks for presence without reading the payload.
async function* readId3Frames(filePath, limits, buffer = Buffer.alloc(ID3_PREFIX_BYTES)) {
  const file = await fs.open(filePath, 'r');
  try {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const prefix = buffer.subarray(0, bytesRead);
    const header = prefix.subarray(0, ID3_HEADER_SIZE);
    const version = header[3];
    const flags = header[5];
    if (
      header.length !== ID3_HEADER_SIZE ||
      header.toString('latin1', 0, 3) !== 'ID3' ||
      (version !== 3 && version !== 4) ||
      flags & 0x80
    ) {
      return;
    }

    const size = readSynchsafeSize(header.subarray(6));
    const end = ID3_HEADER_SIZE + size;
    if (size <= 0 || (end > prefix.length && end > (await file.stat()).size)) return;

    async function readBytes(offset, length) {
      if (offset + length <= prefix.length) return prefix.subarray(offset, offset + length);
      const data = Buffer.alloc(length);
      const { bytesRead } = await file.read(data, 0, length, offset);
      return bytesRead === length ? data : null;
    }

    let offset = ID3_HEADER_SIZE;
    if (flags & 0x40) {
      if (offset + 4 > end) return;
      const sizeField = await readBytes(offset, 4);
      if (!sizeField) return;
      const extendedSize = version === 3 ? sizeField.readUInt32BE(0) + 4 : readSynchsafeSize(sizeField);
      if (extendedSize < (version === 3 ? 10 : 6)) return;
      offset += extendedSize;
    }

    for (let count = 0; count < MAX_ID3_FRAMES && offset + ID3_HEADER_SIZE <= end; count++) {
      const frameHeader = await readBytes(offset, ID3_HEADER_SIZE);
      if (!frameHeader) break;
      const id = frameHeader.toString('latin1', 0, 4);
      const length = version === 3 ? frameHeader.readUInt32BE(4) : readSynchsafeSize(frameHeader.subarray(4, 8));
      offset += ID3_HEADER_SIZE;
      if (!/^[A-Z0-9]{4}$/.test(id) || length <= 0 || offset + length > end) break;

      const limit = limits.get(id);
      if (limit !== undefined && frameHeader[9] === 0) {
        if (limit === 0) {
          yield [id, true];
        } else if (length <= limit) {
          const data = await readBytes(offset, length);
          if (!data) break;
          yield [id, data];
        }
      }
      offset += length;
    }
  } finally {
    await file.close();
  }
}

module.exports = { readId3Frames, ID3_PREFIX_BYTES };
