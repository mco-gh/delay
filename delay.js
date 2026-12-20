// Holding sound back by a chosen time. Everything that arrives from the
// other person passes through here before you hear it.

export const MAX_DELAY = 1500;            // ms, each way

/**
 * Delays sound. Moving a single delay line while it plays bends the pitch, so there
 * are two: the new setting goes to the silent one, then they crossfade.
 */
export class SoundDelay {
  constructor(ctx) {
    this.ctx = ctx;
    this.input = new GainNode(ctx);
    this.output = new GainNode(ctx);
    this.lines = [0, 1].map((n) => {
      const delay = new DelayNode(ctx, { maxDelayTime: MAX_DELAY / 1000 + 0.5, delayTime: 0 });
      const gain = new GainNode(ctx, { gain: n ? 0 : 1 });
      this.input.connect(delay).connect(gain).connect(this.output);
      return { delay, gain };
    });
    this.live = 0;
    this.ms = 0;
    this.busy = false;
  }

  set(ms) {
    this.ms = ms;
    if (!this.busy) this.#swap();
  }

  #swap() {
    const FADE = 0.06;
    const ms = this.ms;
    const now = this.ctx.currentTime;
    const from = this.lines[this.live];
    const to = this.lines[1 - this.live];
    if (from.delay.delayTime.value * 1000 === ms) return;
    this.busy = true;
    to.delay.delayTime.value = ms / 1000;
    for (const [line, a, b] of [[from, 1, 0], [to, 0, 1]]) {
      line.gain.gain.cancelScheduledValues(now);
      line.gain.gain.setValueAtTime(a, now + 0.01);
      line.gain.gain.linearRampToValueAtTime(b, now + 0.01 + FADE);
    }
    this.live = 1 - this.live;
    // Dragging the slider sends a stream of settings; take the latest after each fade.
    setTimeout(() => {
      this.busy = false;
      if (this.ms !== ms) this.#swap();
    }, 100);
  }
}
