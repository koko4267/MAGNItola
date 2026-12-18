// MP3 encoding worker (libmp3lame)
/* global lamejs */

importScripts('../lame.min.js');

function fillPcm(samples, offset, buffer) {
  const count = Math.min(buffer.length, samples.length - offset);
  for (let i = 0; i < count; i++) {
    const sample = Math.max(-1, Math.min(1, samples[offset + i]));
    buffer[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return count === buffer.length ? buffer : buffer.subarray(0, count);
}

function encode({ leftChannel, rightChannel, channels, sampleRate, bitrate }) {
  const encoder = new lamejs.Mp3Encoder(channels, sampleRate, bitrate);
  // Process eight MP3 frames per call, reusing the PCM buffers until the final partial block.
  const left = new Int16Array(8 * 1152);
  const right = channels === 2 ? new Int16Array(left.length) : null;
  const chunks = [];
  let lastProgress = Date.now();

  for (let i = 0; i < leftChannel.length; i += left.length) {
    const leftBlock = fillPcm(leftChannel, i, left);
    const rightBlock = right ? fillPcm(rightChannel, i, right) : leftBlock;
    // lamejs returns a fresh Int8Array for every call.
    const chunk = encoder.encodeBuffer(leftBlock, rightBlock);
    if (chunk.length) chunks.push(chunk);

    const now = Date.now();
    if (now - lastProgress > 50) {
      self.postMessage({ type: 'progress', percent: i / leftChannel.length });
      lastProgress = now;
    }
  }

  chunks.push(encoder.flush());
  const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

self.onmessage = ({ data }) => {
  if (data.type !== 'encode') return;
  try {
    const buffer = encode(data);
    self.postMessage({ type: 'progress', percent: 1 });
    self.postMessage({ type: 'done', buffer }, [buffer.buffer]);
  } catch (error) {
    self.postMessage({ type: 'error', error: error.message || String(error) });
  }
};
