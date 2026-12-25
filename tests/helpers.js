const { expect } = require('@playwright/test');

/**
 * Open the app with a pretend microphone that beeps (see playwright.config.js),
 * and listen both to it and to what reaches the headphones.
 */
async function openApp(page) {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    const taps = window.taps = { mic: null, ears: [] };
    const tap = (node) => { const t = new AnalyserNode(node.context, { fftSize: 32768 }); connect.call(node, t); return t; };
    AudioNode.prototype.connect = function (to, ...rest) {
      if (this instanceof MediaStreamAudioSourceNode) taps.mic = tap(this);
      if (to instanceof AudioDestinationNode) taps.ears.push(tap(this));
      return connect.call(this, to, ...rest);
    };
  });
  await page.goto('/');
}

const button = (page, name) => page.getByRole('button', { name, exact: true });

/** Start, with the background noise off so that only the voice is heard. */
async function start(page) {
  await button(page, 'Headphones on: try it').click();
  await expect(page.getByRole('heading', { name: 'Read this out loud' })).toBeVisible();
}

const setLevel = (page, name, value) => page.getByRole('slider', { name }).fill(String(value));

/** The loudest moment of the last half second in the headphones: 0 is silence. */
const loudness = (page) => page.evaluate(() => Math.max(...window.taps.ears.map((tap) => {
  if (tap.context.state !== 'running') return 0;
  const wave = new Float32Array(tap.fftSize);
  tap.getFloatTimeDomainData(wave);
  return wave.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
})));

/** How many ms after the microphone the headphones play the same beep, or null if none was caught. */
const lateness = (page) => page.evaluate(() => {
  const start = (tap) => {
    const wave = new Float32Array(tap.fftSize);
    tap.getFloatTimeDomainData(wave);
    const loud = wave.reduce((most, x) => Math.max(most, Math.abs(x)), 0) * 0.3;
    if (loud < 0.003) return null;
    const first = wave.findIndex((x) => Math.abs(x) > loud);
    return first > 0.02 * tap.context.sampleRate ? (first / tap.context.sampleRate) * 1000 : null; // cut off at the start
  };
  const mic = start(window.taps.mic), ears = start(window.taps.ears[0]);
  return mic === null || ears === null || ears < mic ? null : ears - mic;
});

module.exports = { openApp, button, start, setLevel, loudness, lateness };
