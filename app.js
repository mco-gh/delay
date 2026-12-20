// Delay: the page logic. net.js connects the two browsers, delay.js holds sound
// back, meter.js listens for who is talking, explainer.js draws the start
// screen's picture; this file runs the lobby, the sliders, the call, the timed reading
// and settings.
import { openLink, newCode, cleanCode } from './net.js';
import { SoundDelay, MAX_DELAY } from './delay.js';
import { Strip, Ear } from './meter.js';
import { drawCounting, describeCounting, describe } from './explainer.js';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const validDelay = (ms) => Number.isFinite(ms) && ms >= 0 && ms <= MAX_DELAY;

// ── State ────────────────────────────────────────────────────────────────────
let mode = null;          // null in the lobby, 'call' or 'solo' in the lab
let link = null;
let host = false;
let code = '';
let peerHere = false;

let mine = 0;             // how late you hear yourself, in ms; 0 is off
let handed = false;       // you've given your friend your slider
let theirs = { ms: 0, handed: false };

// ── Toast ────────────────────────────────────────────────────────────────────
const toastEl = $('toast');
const nativePopover = 'showPopover' in toastEl;
if (!nativePopover) toastEl.removeAttribute('popover');
let toastTimer = 0;
function toast(message) {
  clearTimeout(toastTimer);
  toastEl.textContent = message;
  if (nativePopover) {
    if (toastEl.matches(':popover-open')) toastEl.hidePopover();
    toastEl.showPopover();                       // re-showing lifts it above any open dialog
  } else {
    toastEl.classList.add('show');
  }
  toastTimer = setTimeout(() => {
    if (nativePopover) toastEl.hidePopover();
    else toastEl.classList.remove('show');
  }, 4500);
}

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
// Your microphone goes two ways: straight to your friend, and through the delay back to
// your own headphones. Your friend's voice isn't delayed.
let ctx = null;
let mic = null;           // the microphone's stream
let myVoice = null;       // the same, as a sound source
let muted = false;
let myEar = null;
let them = null;          // { source, ear }
let sound = null;         // SoundDelay
let loudness = null;      // the volume of your own voice in your ears
let theirMuted = false;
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
document.addEventListener('visibilitychange', () => { if (mode && !document.hidden) ctx?.resume(); });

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

function closeMedia() {
  stop(mic);
  mic = null;
  myEar?.close();
  myEar = null;
  try { myVoice?.disconnect(); } catch {}
  myVoice = null;
  hearThem(null);
  ctx?.suspend();
}

function showMic() {
  $('btn-mic').setAttribute('aria-pressed', String(!muted));
  $('btn-mic').lastChild.textContent = muted ? 'Mic off' : 'Mic on';
}

function hearThem(stream) {
  them?.ear.close();
  try { them?.source.disconnect(); } catch {}
  them = null;
  // Muted, as the sound is played below. But Chrome needs this playing for it to flow.
  const player = $('audio-them');
  if (player.srcObject !== stream) player.srcObject = stream;
  if (stream) player.play().catch(() => {});
  if (stream?.getAudioTracks().length && ctx) {
    const source = ctx.createMediaStreamSource(stream);
    source.connect(ctx.destination);
    them = { source, ear: new Ear(ctx, source) };
  }
}

$('btn-mic').addEventListener('click', () => {
  muted = !muted;
  mic?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  showMic();
  send({ t: 'state', muted });
});

// Speech is clear at 32 kbps, and a call may have to go through the relay, whose free
// monthly allowance is shared with the games.
const SPEECH_BITRATE = 32000;
async function saveBandwidth() {
  for (const sender of link?.routes.out?.getSenders() ?? []) {
    if (sender.track?.kind !== 'audio') continue;
    const settings = sender.getParameters();
    if (!settings.encodings?.length || settings.encodings[0].maxBitrate === SPEECH_BITRATE) continue;
    settings.encodings[0].maxBitrate = SPEECH_BITRATE;
    await sender.setParameters(settings);
  }
}
setInterval(() => {
  if (!mode) return;
  if (peerHere) saveBandwidth().catch(() => {});
  showHardware();
}, 2000);

// ── The delays ───────────────────────────────────────────────────────────────
// Each of you has your own. Your browser alone decides yours and tells your friend's,
// which can only ask for a change, and only while you've handed it over.
const PRESETS = [['Off', 0], ['50 ms', 50], ['125 ms', 125], ['200 ms', 200], ['400 ms', 400]];
for (const [name, ms] of PRESETS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.ms = ms;
  button.textContent = name;
  button.addEventListener('click', () => setMine(ms));
  $('presets').append(button);
}

const inWords = (ms) => (ms ? `${ms} ms` : 'Off');

function showDelay() {
  const locked = Boolean(reading) || handed;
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
  $('handed-note').hidden = !handed;
  $('hand-over').checked = handed;

  $('their-ms').textContent = peerHere ? inWords(theirs.ms) : '–';
  $('their-delay').disabled = !peerHere || !theirs.handed;
  if (performance.now() - steeredAt > 600) $('their-delay').value = theirs.ms;
  $('their-delay').setAttribute('aria-valuetext', theirs.ms ? `${theirs.ms} milliseconds` : 'Off');
  $('their-note').textContent = !peerHere ? 'Waiting for your friend.'
    : theirs.handed ? 'They’ve handed it to you. Go on, surprise them.'
      : 'They set this themselves, unless they hand it to you.';

  // With no delay there's nothing to play back: your own ears do it better.
  if (loudness) loudness.gain.setTargetAtTime(mine ? Number($('volume').value) : 0, ctx.currentTime, 0.02);
  showHardware();
}

/** Every computer adds a little delay of its own, and Bluetooth headphones add a lot. */
function showHardware() {
  const own = ctx && mic ? Math.round(1000 * ((ctx.baseLatency || 0) + (ctx.outputLatency || 0) + (mic.getAudioTracks()[0]?.getSettings().latency || 0))) : 0;
  $('hardware').textContent = mine && own ? `Your computer and headphones add about ${own} ms of their own.` : '';
}

function setMine(ms) {
  mine = ms;
  sound?.set(ms);
  showDelay();
  tellMine();
}
const tellMine = () => send({ t: 'mine', ms: mine, handed });

$('delay').addEventListener('input', () => setMine(Number($('delay').value)));
$('hand-over').addEventListener('change', () => {
  handed = $('hand-over').checked;
  showDelay();
  tellMine();
});

let steeredAt = -Infinity;   // when you last moved your friend's slider
$('their-delay').addEventListener('input', () => {
  steeredAt = performance.now();
  send({ t: 'set', ms: Number($('their-delay').value) });
});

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
let times = [];           // { who: 'me' | 'them', ms, took }

function showText(n) {
  textNow = n;
  $('passage').textContent = TEXTS[n];
  times = [];             // times are only worth comparing on the same words
  showTimes();
}
$('text-next').addEventListener('click', () => {
  showText((textNow + 1) % TEXTS.length);
  send({ t: 'text', i: textNow });
});

function stopReading() {
  reading = 0;
  $('read').textContent = 'Time my reading';
  $('read-clock').hidden = true;
  $('text-next').disabled = false;
}

$('read').addEventListener('click', () => {
  if (reading) {
    const took = Math.round(performance.now() - reading);
    stopReading();
    addTime('me', mine, took);
    send({ t: 'time', ms: mine, took, i: textNow });
  } else {
    reading = performance.now();
    $('read').textContent = 'Done';
    $('read-clock').hidden = false;
    $('text-next').disabled = true;
  }
  showDelay();
});

function addTime(who, ms, took) {
  times = [...times.filter((t) => t.who !== who || t.ms !== ms), { who, ms, took }]
    .sort((a, b) => a.ms - b.ms || (a.who === 'me' ? -1 : 1));
  showTimes();
}

function showTimes() {
  const longest = Math.max(...times.map((t) => t.took));
  $('times').replaceChildren(...times.map((t) => {
    const plain = times.find((other) => other.who === t.who && !other.ms);
    const item = document.createElement('li');
    item.className = t.who;
    item.style.setProperty('--bar', `${(t.took / longest) * 100}%`);
    const name = document.createElement('span');
    name.textContent = `${mode === 'call' ? (t.who === 'me' ? 'You, ' : 'Your friend, ') : ''}${t.ms ? `${t.ms} ms` : mode === 'call' ? 'no delay' : 'No delay'}`;
    const took = document.createElement('span');
    const change = plain && t !== plain ? Math.round((t.took / plain.took - 1) * 100) : 0;
    took.textContent = seconds(t.took) + (change ? ` (${Math.abs(change)}% ${change > 0 ? 'slower' : 'faster'})` : '');
    item.append(name, took);
    return item;
  }));
}

// ── Things to try together ───────────────────────────────────────────────────
const TRIES = [
  'Chat for a minute with both delays off. Then one of you sets 200 ms and keeps the conversation going.',
  'Both set 200 ms and talk about your day. The first one to give up loses.',
  'Hand over your slider and tell a story. Your friend decides when to strike.',
  'Poker face: say something with your delay on or off, and let your friend guess which, without peeking.',
  'Sing a song you both know. Is it easier than talking?',
  'Say the months of the year backwards. Now do it with a delay.',
  'Try whispering. Then try talking very slowly. What helps?',
  'If you speak another language, switch to it. Is it better or worse?',
];
let tryNow = 0;
function showTry(n) {
  tryNow = n;
  $('try-text').textContent = TRIES[n];
}
$('try-next').addEventListener('click', () => {
  showTry((tryNow + 1) % TRIES.length);
  send({ t: 'try', i: tryNow });
});

// ── Every frame ──────────────────────────────────────────────────────────────
let lanes = [];
function readColors() {
  // Custom properties keep light-dark() as written, so let an element work them out.
  const probe = document.createElement('i');
  document.body.append(probe);
  const color = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  lanes = [['say', color('--you')], ['hear', color('--coral')], ...(mode === 'call' ? [['them', color('--they')]] : [])];
  probe.remove();
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);

let looping = false;
function frame(now) {
  if (!mode) { looping = false; return; }
  requestAnimationFrame(frame);
  talk.push(now, myEar?.level() ?? 0, them?.ear.level() ?? 0, mine);
  talk.draw($('strip'), lanes, now);
  if (reading) $('read-clock').textContent = seconds(now - reading);
}
function startLoop() {
  readColors();
  if (looping) return;
  looping = true;
  requestAnimationFrame(frame);
}

// ── Lobby ────────────────────────────────────────────────────────────────────
function setLobby(state, error = '') {
  $('setup').hidden = state !== 'idle';
  $('invited').hidden = state !== 'invited';
  $('invite').hidden = state !== 'waiting';
  $('busy').hidden = !['asking', 'opening', 'joining'].includes(state);
  $('busy-text').textContent = { asking: 'Please allow your microphone…', opening: 'Setting up your call…', joining: 'Joining the call…' }[state] ?? '';
  $('lobby-error').hidden = !error;
  $('lobby-error').textContent = error;
  if (state === 'waiting') $('code-text').textContent = code;
}

function show(next) {
  mode = next;
  $('lobby').hidden = Boolean(mode);
  $('lab').hidden = !mode;
  if (!mode) return;
  document.body.dataset.mode = mode;
  $('leave-btn').textContent = mode === 'solo' ? 'Back to start' : 'Leave call';
  talk.reset();
  showText(0);
  startLoop();
  scrollTo(0, 0);
}

const inviteLink = () => `${location.origin}${location.pathname}#${code}`;

const PROBLEMS = {
  noroom: 'No call found with that code. Check it and try again.',
  full: 'That call already has two people.',
  network: 'Couldn’t reach the connection service. Check your internet and try again.',
  browser: 'This browser can’t make peer-to-peer connections.',
  lost: 'The connection dropped before the call started.',
  left: 'The other person left.',
  unreachable: 'Couldn’t connect to the other person. Try again, or try a different network or browser.',
};
const NO_MIC = 'Delay needs your microphone. Allow it for this site in your browser, then try again.';

let attempt = 0;          // so that Cancel, or a second click, abandons an earlier one
/** Open the sound and microphone; true if it worked and nothing has replaced this attempt. */
async function begin(ms) {
  const ours = ++attempt;
  openSound();
  mine = ms;
  handed = false;
  theirs = { ms: 0, handed: false };
  muted = false;
  sound.set(ms);
  setLobby('asking');
  try {
    await openMic();
  } catch {
    if (ours === attempt) toLobby(NO_MIC);
    return false;
  }
  return ours === attempt;
}

$('solo-open').addEventListener('click', async () => {
  if (!await begin(200)) return;
  show('solo');
  showDelay();
});

async function beginCall(asHost) {
  if (!await begin(0)) return;       // say hello first, then add a delay
  host = asHost;
  if (host) code = newCode();
  connect();
}

function connect() {
  if (!mode) setLobby(host ? 'opening' : 'joining');
  // Ignore callbacks from a connection we have already replaced or dropped.
  const guard = (fn) => (...args) => { if (link === current) fn(...args); };
  const current = openLink({
    code,
    host,
    on: {
      waiting: guard(() => { if (!mode) setLobby('waiting'); }),
      open: guard(onPeer),
      message: guard(onMessage),
      peerLeft: guard(onPeerLeft),
      remoteStream: guard(hearThem),
      ended: guard(onEnded),
    },
  });
  link = current;
  link.setMedia(mic);
}

const send = (message) => link?.send(message);

function onPeer() {
  peerHere = true;
  theirMuted = false;
  theirs = { ms: 0, handed: false };
  if ($('lost').open) $('lost').close();
  if (mode !== 'call') {
    show('call');
    showTry(0);
  } else if (host) {
    toast('Your friend is back.');
  }
  tellMine();
  if (host) {
    send({ t: 'try', i: tryNow });
    send({ t: 'text', i: textNow });
  }
  send({ t: 'state', muted });
  showMic();
  showLink();
  showDelay();
}

function showLink() {
  $('link-state').dataset.state = peerHere ? 'on' : 'off';
  $('link-text').textContent = peerHere ? (theirMuted ? 'Connected, but their mic is off' : 'Connected') : host ? `Away. They can rejoin with ${code}` : 'Disconnected';
}

/** With nobody at the other end, your slider has to come back to you. */
function loseThem() {
  peerHere = false;
  handed = false;
  showLink();
  showDelay();
}

function onPeerLeft() {
  loseThem();
  toast('Your friend disconnected.');
}

function onEnded(reason) {
  link = null;
  if (reason === 'taken' && host && !mode) {
    code = newCode();                   // someone else has that code; quietly pick another
    return connect();
  }
  if (mode !== 'call') return toLobby(PROBLEMS[reason] ?? PROBLEMS.network);
  if (reason === 'left') {
    toast('Your friend left the call.');
    return toLobby();
  }
  hearThem(null);
  loseThem();
  $('lost-text').textContent = host
    ? 'The connection service dropped. Rejoin to keep this call open for your friend.'
    : reason === 'noroom' ? 'Couldn’t find the call. Your friend may have left.'
      : 'The link to your friend dropped. The call is still there if they are.';
  if (!$('lost').open) $('lost').showModal();
}

function toLobby(error = '') {
  attempt++;
  link?.close();
  link = null;
  peerHere = false;
  closeMedia();
  stopReading();
  if ($('lost').open) $('lost').close();
  if (location.hash) history.replaceState(null, '', location.pathname);
  show(null);
  setLobby('idle', error);
}

function join(text) {
  const wanted = cleanCode(text);
  if (wanted.length !== 7) return setLobby('idle', 'A call code looks like abc-def.');
  code = wanted;
  history.replaceState(null, '', `#${code}`);
  beginCall(false);
}

$('start').addEventListener('click', () => beginCall(true));
$('join-form').addEventListener('submit', (event) => { event.preventDefault(); join($('join-code').value); });
$('accept').addEventListener('click', () => join(code));
$('decline').addEventListener('click', () => toLobby());
$('cancel-wait').addEventListener('click', () => toLobby());
$('leave-btn').addEventListener('click', () => toLobby());
$('lost-quit').addEventListener('click', () => toLobby());
$('lost-rejoin').addEventListener('click', () => { $('lost').close(); connect(); });
$('lost').addEventListener('cancel', (event) => event.preventDefault());

if (navigator.share) {
  $('share-btn').hidden = false;
  $('share-btn').addEventListener('click', () => {
    navigator.share({ title: 'Delay', text: 'Put on headphones and join me for an experiment:', url: inviteLink() }).catch(() => {});
  });
}

// Tell the other person when this tab goes away for good.
addEventListener('pagehide', (event) => { if (!event.persisted) link?.close(); });

// ── Messages from the other person ───────────────────────────────────────────
function onMessage(message) {
  switch (message?.t) {
    case 'mine':
      if (!validDelay(message.ms)) return;
      if (message.handed && !theirs.handed) toast('Your friend handed you their slider.');
      theirs = { ms: message.ms, handed: Boolean(message.handed) };
      return showDelay();
    case 'set':
      // Not in the middle of a timed reading, which would spoil the time.
      if (handed && !reading && validDelay(message.ms)) setMine(message.ms);
      return;
    case 'text':
      if (!TEXTS[message.i] || message.i === textNow) return;
      stopReading();
      showText(message.i);
      return showDelay();
    case 'time':
      if (message.i === textNow && validDelay(message.ms) && message.took > 0 && message.took < 36e5) addTime('them', message.ms, message.took);
      return;
    case 'try':
      if (TRIES[message.i]) showTry(message.i);
      return;
    case 'state':
      theirMuted = Boolean(message.muted);
      return showLink();
  }
}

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
  if (dialog.id === 'lost') continue;            // must be answered, not dismissed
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

// ── Copy buttons ─────────────────────────────────────────────────────────────
const copyTimers = new WeakMap();
let lastCopyMessage = '';

async function copy(button, command) {
  const text = command === '--copy-link' ? inviteLink() : code;
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  tip.textContent = '';
  let message = ok ? 'Copied' : 'Copy failed';
  if (message === lastCopyMessage) message += ' ';   // so screen readers repeat it
  lastCopyMessage = message;
  requestAnimationFrame(() => { tip.textContent = message; });
  copyTimers.set(button, setTimeout(() => { tip.textContent = ''; }, 2000));
}

if ('CommandEvent' in window) {
  // `command` events don't bubble, so listen in the capture phase.
  document.addEventListener('command', (event) => {
    if (event.command.startsWith('--copy')) copy(event.source, event.command);
  }, true);
} else {
  // Older browsers: do by hand what the command/commandfor attributes declare.
  document.addEventListener('click', (event) => {
    const button = event.target.closest('button[command]');
    if (!button) return;
    const command = button.getAttribute('command');
    if (command.startsWith('--copy')) copy(button, command);
    if (command === 'show-modal') document.getElementById(button.getAttribute('commandfor'))?.showModal();
  });
}

// Following a citation opens the list of sources it points into.
for (const cite of document.querySelectorAll('.cite')) {
  cite.addEventListener('click', (event) => {
    event.preventDefault();                          // the address bar may be holding a call code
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

// ── Boot ─────────────────────────────────────────────────────────────────────
// An invite link waits for a click: browsers only allow sound after one.
function readInvite() {
  const wanted = cleanCode(location.hash);
  if (mode || link || wanted.length !== 7) return false;
  code = wanted;
  setLobby('invited');
  return true;
}
addEventListener('hashchange', readInvite);
if (!readInvite()) setLobby('idle');
