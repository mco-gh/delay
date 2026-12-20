// Delay: the page logic. delay.js holds your voice back, noise.js makes the noise that
// covers your real voice, explainer.js draws the start screen's picture; this file runs
// the start screen, the sliders, the timed reading and settings.
import { SoundDelay } from './delay.js';
import { speechNoise } from './noise.js';
import { drawCounting, describeCounting, describe } from './explainer.js';
import { languagePicker, num, startLanguage, t } from './i18n.js';

startLanguage('delay-lang');

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (ms) => t('read.seconds', { n: num(ms / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) });

// ── State ────────────────────────────────────────────────────────────────────
let running = false;      // in the lab, with the microphone on
let mine = 0;             // how late you hear yourself, in ms; 0 is off

// ── The picture on the start screen ──────────────────────────────────────────
function drawDemo() {
  const ms = Number($('demo-delay').value);
  drawCounting($('demo'), ms);
  $('demo-ms').textContent = ms ? t('ms', { n: ms }) : t('demo.none');
  $('demo-delay').setAttribute('aria-valuetext', t('ms.spoken', { n: ms }));
  $('demo-note').textContent = describeCounting(ms);
}
$('demo-delay').addEventListener('input', drawDemo);
new ResizeObserver(drawDemo).observe($('demo'));

// ── Sound ────────────────────────────────────────────────────────────────────
let ctx = null;
let mic = null;           // the microphone's stream
let myVoice = null;       // the same, as a sound source
let sound = null;         // SoundDelay
let loudness = null;      // the volume of your own voice in your ears
let hush = null;          // the volume of the background noise

/** Must run from a click, or the browser keeps the sound switched off. */
function openSound() {
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  ctx.resume();
  if (sound) return;
  sound = new SoundDelay(ctx);
  loudness = new GainNode(ctx, { gain: 0 });
  // Stops a sudden shout, or a squeal from a loudspeaker, from hurting anyone's ears.
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.002, release: 0.1 });
  sound.output.connect(loudness).connect(limiter).connect(ctx.destination);
  // After the limiter, so that a loud word doesn't make the noise dip.
  hush = new GainNode(ctx, { gain: 0 });
  speechNoise(ctx).connect(hush).connect(ctx.destination);
}
document.addEventListener('visibilitychange', () => { if (running && !document.hidden) ctx?.resume(); });

const stop = (stream) => stream?.getTracks().forEach((track) => track.stop());

async function openMic() {
  // The plain sound: echo cancellation would try to remove the very thing you're meant
  // to hear, and the others add delays of their own.
  mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  myVoice = ctx.createMediaStreamSource(mic);
  myVoice.connect(sound.input);
  showDelay();
}

function closeMic() {
  stop(mic);
  mic = null;
  try { myVoice?.disconnect(); } catch {}
  myVoice = null;
  setLevels();
  ctx?.suspend();
}

setInterval(() => { if (running) showHardware(); }, 2000);

// ── The delay ────────────────────────────────────────────────────────────────
const inWords = (ms) => (ms ? t('ms', { n: ms }) : t('off'));
for (const ms of [0, 50, 125, 200, 400]) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.ms = ms;
  button.addEventListener('click', () => setDelay(ms));
  $('presets').append(button);
}

const MAX_NOISE = 0.8;    // of full-scale speech

function showDelay() {
  const locked = Boolean(reading);     // a timed reading needs the same delay throughout
  const about = describe(mine);
  $('delay').value = mine;
  $('delay').disabled = locked;
  $('delay').setAttribute('aria-valuetext', mine ? t('ms.spoken', { n: mine }) : t('off'));
  $('delay-ms').textContent = inWords(mine);
  $('delay-panel').dataset.zone = about.zone;
  $('zone-name').textContent = about.name;
  $('zone-text').textContent = about.text;
  for (const button of $('presets').children) {
    button.textContent = inWords(Number(button.dataset.ms));
    button.setAttribute('aria-pressed', String(Number(button.dataset.ms) === mine));
    button.disabled = locked;
  }
  setLevels();
  showHardware();
}

/** With no delay there's nothing to play back, or to cover up: your own ears do it better. */
function setLevels() {
  if (!sound) return;
  const on = Boolean(mic && mine);
  // Squared, as loudness is heard: it gives fine control over the quiet end.
  const noise = (Number($('noise').value) / 100) ** 2;
  loudness.gain.setTargetAtTime(on ? Number($('volume').value) : 0, ctx.currentTime, 0.02);
  hush.gain.setTargetAtTime(on ? noise * MAX_NOISE : 0, ctx.currentTime, 0.1);
}

/** Every computer adds a little delay of its own, and Bluetooth headphones add a lot. */
function showHardware() {
  const own = ctx && mic ? Math.round(1000 * ((ctx.baseLatency || 0) + (ctx.outputLatency || 0) + (mic.getAudioTracks()[0]?.getSettings().latency || 0))) : 0;
  $('hardware').textContent = mine && own ? t('hardware', { n: own }) : '';
}

function setDelay(ms) {
  mine = ms;
  sound?.set(ms);
  showDelay();
}

$('delay').addEventListener('input', () => setDelay(Number($('delay').value)));
for (const id of ['volume', 'noise']) {
  try {
    const saved = localStorage.getItem(`delay-${id}`);
    if (saved !== null) $(id).value = saved;
  } catch {}
  $(id).addEventListener('input', () => {
    setLevels();
    try { localStorage.setItem(`delay-${id}`, $(id).value); } catch {}
  });
}

// ── Reading aloud, against the clock ─────────────────────────────────────────
const TEXTS = 3;          // text.1 to text.3 in languages/
let textNow = 0;
let reading = 0;          // when the timed reading began, or 0
let times = [];           // { ms, took }

function showText(n) {
  textNow = n;
  $('passage').textContent = t(`text.${n + 1}`);
  times = [];             // times are only worth comparing on the same words
  showTimes();
}
$('text-next').addEventListener('click', () => showText((textNow + 1) % TEXTS));

function stopReading() {
  reading = 0;
  $('read').textContent = t('read.start');
  $('read-clock').hidden = true;
  $('text-next').disabled = false;
}

$('read').addEventListener('click', () => {
  if (reading) {
    const took = performance.now() - reading;
    stopReading();
    times = [...times.filter((time) => time.ms !== mine), { ms: mine, took }].sort((a, b) => a.ms - b.ms);
    showTimes();
  } else {
    reading = performance.now();
    requestAnimationFrame(tick);
    $('read').textContent = t('read.done');
    $('read-clock').hidden = false;
    $('text-next').disabled = true;
  }
  showDelay();
});

function tick(now) {
  if (!reading) return;
  $('read-clock').textContent = seconds(Math.max(0, now - reading));
  requestAnimationFrame(tick);
}

function showTimes() {
  const longest = Math.max(...times.map((time) => time.took));
  const plain = times.find((time) => !time.ms);
  $('times').replaceChildren(...times.map((time) => {
    const item = document.createElement('li');
    item.style.setProperty('--bar', `${(time.took / longest) * 100}%`);
    const name = document.createElement('span');
    name.textContent = time.ms ? t('ms', { n: time.ms }) : t('read.plain');
    const took = document.createElement('span');
    const change = plain && time !== plain ? Math.round((time.took / plain.took - 1) * 100) : 0;
    const read = seconds(time.took);
    took.textContent = change ? t(change > 0 ? 'read.slower' : 'read.faster', { time: read, n: Math.abs(change) }) : read;
    item.append(name, took);
    return item;
  }));
}

// ── Starting and stopping ────────────────────────────────────────────────────
function show(lab) {
  running = lab;
  $('lobby').hidden = lab;
  $('lab').hidden = !lab;
}

function showError(error) {
  $('lobby-error').hidden = !error;
  $('lobby-error').textContent = error;
}

$('start').addEventListener('click', async () => {
  $('start').disabled = true;                // until the browser has asked about the microphone
  showError('');
  openSound();
  mine = 200;
  sound.set(mine);
  try {
    await openMic();
  } catch {
    closeMic();
    return showError(t('error.mic'));
  } finally {
    $('start').disabled = false;
  }
  show(true);
  showText(0);
  showDelay();
  scrollTo(0, 0);
});

$('back').addEventListener('click', () => {
  closeMic();
  stopReading();
  show(false);
  scrollTo(0, 0);
});

// ── Dialogs ──────────────────────────────────────────────────────────────────
// Closing animates in CSS where the browser can transition out of the top
// layer. Elsewhere, play the exit by hand before really closing.
let displayTransitions;
function canAnimateExit() {
  if (displayTransitions === undefined) {
    displayTransitions = false;
    if (CSS.supports?.('transition-behavior', 'allow-discrete')) {
      const probe = document.createElement('div');
      probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
      document.body.append(probe);
      void getComputedStyle(probe).display;
      probe.style.display = 'none';
      displayTransitions = getComputedStyle(probe).display === 'block';
      probe.remove();
    }
  }
  return displayTransitions && CSS.supports?.('overlay', 'auto');
}

async function closeDialog(dialog) {
  if (!canAnimateExit()) {
    dialog.setAttribute('data-closing', '');
    const running = dialog.getAnimations({ subtree: true });
    if (running.length) {
      await Promise.race([Promise.allSettled(running.map((a) => a.finished)), sleep(2000)]);
    }
    if (!dialog.hasAttribute('data-closing')) return;
    dialog.removeAttribute('data-closing');
  }
  dialog.close();
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog(dialog);
  });
  for (const button of dialog.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => closeDialog(dialog));
  }
}

// Click-outside-to-close where `closedby` isn't supported yet.
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dialog); });
    dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dialog)) closeDialog(dialog); });
  }
}

// Older browsers: do by hand what the command/commandfor attributes declare.
if (!('CommandEvent' in window)) {
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[command="show-modal"]');
    if (button) document.getElementById(button.getAttribute('commandfor'))?.showModal();
  });
}

// Following a citation opens the list of sources it points into.
$('science').addEventListener('click', (event) => {
  const cite = event.target.closest('.cite');
  if (!cite) return;
  event.preventDefault();
  document.querySelector('.sources').open = true;
  document.querySelector(cite.getAttribute('href')).scrollIntoView({ block: 'center' });
});

// ── Language ─────────────────────────────────────────────────────────────────
languagePicker($('lang'), () => {
  drawDemo();
  stopReading();          // the passage is in the new language, so earlier times don't compare
  showText(textNow);
  showDelay();
  showError('');
});

// ── Appearance: Light (the default), Dark or System, saved in this browser. The choice is written
// to <meta name="color-scheme">, which the stylesheet follows. ──
{
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  for (const input of document.querySelectorAll('input[name="scheme"]')) {
    input.checked = input.value === schemeMeta.content;
    input.addEventListener('change', () => {
      schemeMeta.content = input.value;
      readColors();
      try {
        // Saved even when it's System: with nothing saved, the app starts in Light.
        localStorage.setItem('delay-scheme', input.value);
      } catch { /* the choice still applies for this visit */ }
    });
  }
}
