// One fixed format keeps the browser upload and the provider input bounded.
export const sampleRate = 16_000;
export const maxSeconds = 20;
export const headerBytes = 44;
export const maxBytes = headerBytes + 2 * sampleRate * maxSeconds;

export function waveHeader(bytes: number) {
  const header = new Uint8Array(headerBytes);
  const view = new DataView(header.buffer);
  const encoder = new TextEncoder();
  header.set(encoder.encode("RIFF"));
  view.setUint32(4, 36 + bytes, true);
  header.set(encoder.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, 2 * sampleRate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  header.set(encoder.encode("data"), 36);
  view.setUint32(40, bytes, true);
  return header;
}

export function encodeWave(samples: Float32Array) {
  const count = Math.min(samples.length, sampleRate * maxSeconds);
  const wave = new Uint8Array(headerBytes + 2 * count);
  wave.set(waveHeader(count * 2));
  const view = new DataView(wave.buffer);
  for (let i = 0; i < count; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(headerBytes + 2 * i, Math.round(value * 32767), true);
  }
  return wave;
}

export function clipError(wave: Uint8Array) {
  const size = wave.byteLength - headerBytes;
  if (
    size < 0 ||
    size % 2 ||
    wave.byteLength > maxBytes ||
    !waveHeader(size).every((byte, i) => wave[i] === byte)
  )
    return "Invalid audio format. Please record again.";
  if (size < sampleRate * 2 * 0.3)
    return "That recording was too short. Try again after Listening appears.";
  // Reject near-silence, including the occasional click, before any API call.
  const view = new DataView(wave.buffer, wave.byteOffset, wave.byteLength);
  let audible = 0;
  for (let i = headerBytes; i < wave.byteLength; i += 2) {
    if (Math.abs(view.getInt16(i, true)) > 64 && ++audible >= 160) return;
  }
  return "No audio detected. Check your microphone input and mute switch.";
}
