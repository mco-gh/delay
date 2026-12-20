// Delay: the page logic. delay.js holds your voice back, meter.js listens for when you're
// talking and draws it, explainer.js draws the start screen's picture; this file runs the
// start screen, the sliders, the timed reading and settings.
import { SoundDelay } from './delay.js';
import { Strip, Ear } from './meter.js';
import { drawCounting, describeCounting, describe } from './explainer.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

// ── State ────────────────────────────────────────────────────────────────────
let running = false;      // in the lab, with the microphone on
let mine = 0;             // how late you hear yourself, in ms; 0 is off

// ── The picture on the start screen ──────────────────────────────────────────
function drawDemo() {
  const ms = Number($('demo-delay').value);
  drawCounting($('demo'), ms);
  $('demo-ms').textContent = ms ? `${ms} ms` : 'None';
  $('demo-delay').setAttribute('aria-valuetext', `${ms} milliseconds`);
  $('demo-note').textContent = describeCounting(ms);
}
$('demo-delay').addEventListener('input', drawDemo);
new ResizeObserver(drawDemo).observe($('demo'));

// ── Sound ────────────────────────────────────────────────────────────────────
let ctx = null;
let mic = null;           // the microphone's stream
let myVoice = null;       // the same, as a sound source
let myEar = null;
let sound = null;         // SoundDelay
let loudness = null;      // the volume of your own voice in your ears
const talk = new Strip();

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
  myEar = new Ear(ctx, myVoice);
  showDelay();
}

function closeMic() {
  stop(mic);
  mic = null;
  myEar?.close();
  myEar = null;
  try { myVoice?.disconnect(); } catch {}
  myVoice = null;
  ctx?.suspend();
}

setInterval(() => { if (running) showHardware(); }, 2000);

// ── The delay ────────────────────────────────────────────────────────────────
const PRESETS = [['Off', 0], ['50 ms', 50], ['125 ms', 125], ['200 ms', 200], ['400 ms', 400]];
for (const [name, ms] of PRESETS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.ms = ms;
  button.textContent = name;
  button.addEventListener('click', () => setDelay(ms));
  $('presets').append(button);
}

const inWords = (ms) => (ms ? `${ms} ms` : 'Off');

function showDelay() {
  const locked = Boolean(reading);     // a timed reading needs the same delay throughout
  const about = describe(mine);
  $('delay').value = mine;
  $('delay').disabled = locked;
  $('delay').setAttribute('aria-valuetext', mine ? `${mine} milliseconds` : 'Off');
  $('delay-ms').textContent = inWords(mine);
  $('delay-panel').dataset.zone = about.zone;
  $('zone-name').textContent = about.name;
  $('zone-text').textContent = about.text;
  for (const button of $('presets').children) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.ms) === mine));
    button.disabled = locked;
  }
  // With no delay there's nothing to play back: your own ears do it better.
  if (loudness) loudness.gain.setTargetAtTime(mine ? Number($('volume').value) : 0, ctx.currentTime, 0.02);
  showHardware();
}

/** Every computer adds a little delay of its own, and Bluetooth headphones add a lot. */
function showHardware() {
  const own = ctx && mic ? Math.round(1000 * ((ctx.baseLatency || 0) + (ctx.outputLatency || 0) + (mic.getAudioTracks()[0]?.getSettings().latency || 0))) : 0;
  $('hardware').textContent = mine && own ? `Your computer and headphones add about ${own} ms of their own.` : '';
}

function setDelay(ms) {
  mine = ms;
  sound?.set(ms);
  showDelay();
}

$('delay').addEventListener('input', () => setDelay(Number($('delay').value)));
try {
  const saved = Number(localStorage.getItem('delay-volume'));
  if (saved) $('volume').value = saved;
} catch {}
$('volume').addEventListener('input', () => {
  showDelay();
  try { localStorage.setItem('delay-volume', $('volume').value); } catch {}
});

// ── Reading aloud, against the clock ─────────────────────────────────────────
const TEXTS = [
  'You are always listening to yourself. Every word you say comes back to your own ears, and you use it to steer, the way a cyclist uses the road. Move the road a little, and the ride gets interesting. Nothing is wrong with your mouth or your mind. They have simply lost track of each other.',
  'Peter Piper picked a peck of pickled peppers. A peck of pickled peppers Peter Piper picked. If Peter Piper picked a peck of pickled peppers, where’s the peck of pickled peppers Peter Piper picked?',
  'Thirty, twenty-nine, twenty-eight, twenty-seven, twenty-six, twenty-five, twenty-four, twenty-three, twenty-two, twenty-one, twenty. Nineteen, eighteen, seventeen, sixteen, fifteen, fourteen, thirteen, twelve, eleven, ten.',
];
let textNow = 0;
let reading = 0;          // when the timed reading began, or 0
let times = [];           // { ms, took }

function showText(n) {
  textNow = n;
  $('passage').textContent = TEXTS[n];
  times = [];             // times are only worth comparing on the same words
  showTimes();
}
$('text-next').addEventListener('click', () => showText((textNow + 1) % TEXTS.length));

function stopReading() {
  reading = 0;
  $('read').textContent = 'Time my reading';
  $('read-clock').hidden = true;
  $('text-next').disabled = false;
}

$('read').addEventListener('click', () => {
  if (reading) {
    const took = performance.now() - reading;
    stopReading();
    times = [...times.filter((t) => t.ms !== mine), { ms: mine, took }].sort((a, b) => a.ms - b.ms);
    showTimes();
  } else {
    reading = performance.now();
    $('read').textContent = 'Done';
    $('read-clock').hidden = false;
    $('text-next').disabled = true;
  }
  showDelay();
});

function showTimes() {
  const longest = Math.max(...times.map((t) => t.took));
  const plain = times.find((t) => !t.ms);
  $('times').replaceChildren(...times.map((t) => {
    const item = document.createElement('li');
    item.style.setProperty('--bar', `${(t.took / longest) * 100}%`);
    const name = document.createElement('span');
    name.textContent = t.ms ? `${t.ms} ms` : 'No delay';
    const took = document.createElement('span');
    const change = plain && t !== plain ? Math.round((t.took / plain.took - 1) * 100) : 0;
    took.textContent = seconds(t.took) + (change ? ` (${Math.abs(change)}% ${change > 0 ? 'slower' : 'faster'})` : '');
    item.append(name, took);
    return item;
  }));
}

// ── Every frame ──────────────────────────────────────────────────────────────
let lanes = [];
function readColors() {
  // Custom properties keep light-dark() as written, so let an element work them out.
  const probe = document.createElement('i');
  document.body.append(probe);
  const color = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  lanes = [['say', color('--you')], ['hear', color('--coral')]];
  probe.remove();
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);

let looping = false;
function frame(now) {
  if (!running) { looping = false; return; }
  requestAnimationFrame(frame);
  talk.push(now, myEar?.level() ?? 0, mine);
  talk.draw($('strip'), lanes, now);
  if (reading) $('read-clock').textContent = seconds(now - reading);
}
function startLoop() {
  readColors();
  if (looping) return;
  looping = true;
  requestAnimationFrame(frame);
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
    return showError('Delay needs your microphone. Allow it for this site in your browser, then try again.');
  } finally {
    $('start').disabled = false;
  }
  show(true);
  talk.reset();
  showText(0);
  showDelay();
  startLoop();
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
for (const cite of document.querySelectorAll('.cite')) {
  cite.addEventListener('click', (event) => {
    event.preventDefault();
    document.querySelector('.sources').open = true;
    document.querySelector(cite.getAttribute('href')).scrollIntoView({ block: 'center' });
  });
}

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
