// Listening for who is talking when, and drawing it. The point of the picture is that
// a delayed conversation is really two conversations: each person hears the other late,
// so the same words overlap on one side and leave a silence on the other.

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

/**
 * Keeps the last few seconds of both voices, as each side experiences them, and counts
 * collisions and reply gaps on your side.
 */
export class Conversation {
  constructor(span = 8000) {
    this.span = span;
    this.reset();
  }

  reset() {
    this.samples = [];       // { at, me, them, heardThem, heardMe }; 0 when not talking
    this.meVoice = new VoiceDetector();
    this.themVoice = new VoiceDetector();
    this.clearScore();
  }

  clearScore() {
    this.collisions = 0;
    this.overlapSince = null;
    this.counted = false;
    this.lastSpeaker = null;
    this.reply = null;       // { heard, real }: ms you waited, and ms they took
    this.wasMe = false;
    this.wasThem = false;
    this.meEnded = -Infinity;
  }

  /** The sample `ms` ago, or an empty one. */
  #ago(now, ms) {
    const { samples } = this;
    const wanted = now - ms;
    for (let i = samples.length - 1; i >= 0; i--) if (samples[i].at <= wanted) return samples[i];
    return null;
  }

  push(now, meLevel, themLevel, delay) {
    // The browser pauses us in a background tab; don't draw across the hole.
    if (this.samples.length && now - this.samples.at(-1).at > 500) this.samples = [];
    const me = this.meVoice.push(meLevel, now) ? meLevel : 0;
    const them = this.themVoice.push(themLevel, now) ? themLevel : 0;
    const sample = { at: now, me, them, heardThem: 0, heardMe: 0 };
    this.samples.push(sample);
    const then = this.#ago(now, delay);
    sample.heardThem = then?.them ?? 0;
    sample.heardMe = then?.me ?? 0;
    while (this.samples[0].at < now - this.span) this.samples.shift();
    this.#score(now, me > 0, sample.heardThem > 0, delay);
  }

  #score(now, me, them, delay) {
    // Both talking at once, in your ears, for long enough to notice.
    if (me && them) {
      this.overlapSince ??= now;
      if (!this.counted && now - this.overlapSince > 250) { this.counted = true; this.collisions++; }
    } else {
      this.overlapSince = null;
      this.counted = false;
    }
    if (me) this.meEnded = this.meVoice.last;
    if (them && !this.wasThem && !me && this.lastSpeaker === 'me') {
      const heard = now - ONSET - this.meEnded;
      if (heard > 0 && heard < 5000) this.reply = { heard, real: heard - 2 * delay };
    }
    if (me && !this.wasMe) this.lastSpeaker = 'me';
    if (them && !this.wasThem) this.lastSpeaker = 'them';
    this.wasMe = me;
    this.wasThem = them;
  }

  /** Draw two lanes: `top` and `bottom` name sample fields. Overlaps are lit up. */
  draw(canvas, top, bottom, colors, now) {
    const scale = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    const c = canvas.getContext('2d');
    c.clearRect(0, 0, w, h);
    const { samples, span } = this;
    const x = (at) => w - ((now - at) / span) * w;
    const lane = h / 2;
    const size = (level) => lane * Math.min(0.84, 0.22 + 0.62 * Math.sqrt(level / 0.22));
    const middle = (n) => lane * (n + 0.5);

    c.fillStyle = colors.clash;
    c.globalAlpha = 0.28;
    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      if (s[top] && s[bottom]) {
        const left = Math.round(x(samples[i - 1].at));     // whole pixels, or the seams show as stripes
        c.fillRect(left, 0, Math.round(x(s.at)) - left, h);
      }
    }
    c.globalAlpha = 1;
    for (const [n, field, color] of [[0, top, colors[top]], [1, bottom, colors[bottom]]]) {
      c.fillStyle = color;
      c.globalAlpha = 0.25;
      c.fillRect(0, middle(n) - scale / 2, w, scale);
      c.globalAlpha = 1;
      for (let i = 1; i < samples.length; i++) {
        const level = samples[i][field];
        if (!level) continue;
        const left = x(samples[i - 1].at);
        const tall = size(level);
        c.fillRect(left, middle(n) - tall / 2, x(samples[i].at) - left + 0.6, tall);
      }
    }
  }
}
