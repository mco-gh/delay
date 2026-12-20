// Listening for when each voice is talking, and drawing it as a moving strip: what you
// say, the same words arriving late in your ears, and your friend.

const HANG = 180;          // ms of quiet before a voice counts as finished (words have gaps)
const ONSET = 60;          // ms of sound before it counts as a voice (not a click)

/** Decides from loudness alone whether someone is talking, learning the room's noise as it goes. */
export class VoiceDetector {
  constructor() {
    this.floor = 0.004;
    this.since = null;     // when the current sound began
    this.last = -Infinity; // when there was last sound
    this.talking = false;
  }

  push(level, now) {
    const loud = level > Math.max(0.012, this.floor * 3.5);
    // Quiet is learned quickly and noise slowly, so speech doesn't raise the bar much.
    this.floor += (Math.min(level, 0.05) - this.floor) * (level < this.floor ? 0.1 : this.talking ? 0.0002 : 0.0015);
    if (loud) {
      this.since ??= now;
      this.last = now;
      if (now - this.since >= ONSET) this.talking = true;
    } else if (now - this.last > HANG) {
      this.since = null;
      this.talking = false;
    }
    return this.talking;
  }
}

/** Reads the loudness of an audio node. */
export class Ear {
  constructor(ctx, node) {
    this.analyser = new AnalyserNode(ctx, { fftSize: 1024 });
    this.data = new Float32Array(1024);
    this.node = node;
    node.connect(this.analyser);
  }
  level() {
    this.analyser.getFloatTimeDomainData(this.data);
    let sum = 0;
    for (const v of this.data) sum += v * v;
    return Math.sqrt(sum / this.data.length);
  }
  close() { try { this.node.disconnect(this.analyser); } catch {} }
}

/** The last few seconds of what you say, what you hear yourself say, and your friend. */
export class Strip {
  constructor(span = 6000) {
    this.span = span;
    this.reset();
  }

  reset() {
    this.samples = [];       // { at, say, hear, them }: loudness, or 0 when not talking
    this.myVoice = new VoiceDetector();
    this.theirVoice = new VoiceDetector();
  }

  push(now, mine, theirs, delay) {
    const { samples } = this;
    // The browser pauses us in a background tab; don't draw across the hole.
    if (samples.length && now - samples.at(-1).at > 500) samples.length = 0;
    const say = this.myVoice.push(mine, now) ? mine : 0;
    const them = this.theirVoice.push(theirs, now) ? theirs : 0;
    // What reaches your ears now is what you said a moment ago. With no delay, nothing is played back.
    const late = delay ? samples.findLast((s) => s.at <= now - delay) : null;
    samples.push({ at: now, say, hear: late?.say ?? 0, them });
    while (samples[0].at < now - this.span) samples.shift();
  }

  /** `lanes` is a list of [field, color], top to bottom. */
  draw(canvas, lanes, now) {
    const scale = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, w, h);
    const { samples, span } = this;
    const x = (at) => w - ((now - at) / span) * w;
    const tall = h / lanes.length;
    lanes.forEach(([field, color], n) => {
      const middle = tall * (n + 0.5);
      c.fillStyle = color;
      c.globalAlpha = 0.25;
      c.fillRect(0, middle - scale / 2, w, scale);
      c.globalAlpha = 1;
      for (let i = 1; i < samples.length; i++) {
        const level = samples[i][field];
        if (!level) continue;
        const size = tall * Math.min(0.84, 0.22 + 0.62 * Math.sqrt(level / 0.22));
        const left = x(samples[i - 1].at);
        c.fillRect(left, middle - size / 2, x(samples[i].at) - left + 0.6, size);
      }
    });
  }
}
