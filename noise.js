// A steady rush of sound to cover the voice you hear through your own head. That voice
// is mostly low, because bone carries low notes best, so the noise is shaped like speech:
// strongest at the bottom, and falling away above 500 Hz.

const SECONDS = 8;        // long enough that nobody notices it repeat
const JOIN = 0.25;        // the end fades into the start, so the loop doesn't click

/** A looping sound source, about as loud as full-scale speech. Turn it down before playing it. */
export function speechNoise(ctx) {
  const rate = ctx.sampleRate;
  const length = Math.round(SECONDS * rate);
  const join = Math.round(JOIN * rate);
  const raw = new Float32Array(length + join);
  const keep = Math.exp((-2 * Math.PI * 500) / rate);      // low-pass at 500 Hz
  const rumble = Math.exp((-2 * Math.PI * 80) / rate);     // and nothing much below 80 Hz
  let low = 0;
  let deep = 0;
  for (let i = -rate; i < raw.length; i++) {               // a second's run-up, to settle
    low = keep * low + (1 - keep) * (Math.random() * 2 - 1);
    deep = rumble * deep + (1 - rumble) * low;
    if (i >= 0) raw[i] = low - deep;
  }
  const buffer = ctx.createBuffer(1, length, rate);
  const out = buffer.getChannelData(0);
  let power = 0;
  for (let i = 0; i < length; i++) {
    const t = i / join;
    out[i] = t < 1 ? raw[i] * Math.sqrt(t) + raw[length + i] * Math.sqrt(1 - t) : raw[i];
    power += out[i] ** 2;
  }
  const level = 0.2 / Math.sqrt(power / length);
  for (let i = 0; i < length; i++) out[i] *= level;
  const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
  source.start();
  return source;
}
