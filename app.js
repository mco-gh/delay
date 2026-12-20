// Lag: the page logic. net.js connects the two browsers, delay.js holds sound and
// pictures back, meter.js listens for who is talking, explainer.js draws the start
// screen's picture; this file runs the lobby, the call, the solo test and settings.
import { openLink, newCode, cleanCode } from './net.js';
import { SoundDelay, PictureDelay, MAX_DELAY } from './delay.js';
import { Conversation, Ear } from './meter.js';
import { drawExchange, exchange, describe } from './explainer.js';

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

// The delay both of you share. `n` counts changes, so that when you both move the
// slider at once, both browsers settle on the same one (a tie goes to the host).
let delay = { ms: 0, n: 0, mystery: false };
let guesses = { me: null, them: null };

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
  const { silence, clash, retry } = exchange(ms);
  drawExchange($('demo'), ms);
  $('demo-ms').textContent = `${ms} ms`;
  $('demo-delay').setAttribute('aria-valuetext', `${ms} milliseconds`);
  $('demo-note').textContent = `Ben answers in 0.2 seconds. Ana waits ${(silence / 1000).toFixed(2)}. ${
    clash ? 'She gives up and asks again, right on top of his answer.'
      : retry !== null ? 'She’s asked “Hey?” before his answer even arrives.'
        : ms <= 150 ? 'It feels like being in the same room, or close to it.'
          : 'She starts to wonder if something’s wrong.'}`;
}
$('demo-delay').addEventListener('input', drawDemo);
new ResizeObserver(drawDemo).observe($('demo'));

// ── Sound and camera ─────────────────────────────────────────────────────────
let ctx = null;
let mic = null;           // the microphone's stream
let camera = null;        // the camera's stream, or null
let outVideo = null;      // the copy of the camera track that goes to them
let wantCam = true;
let muted = false;
let myEar = null;
let them = null;          // { source, ear }: their sound, before the delay
let sound = null;         // SoundDelay
let route = null;         // null until known, then 'direct' or 'relay'
let theirState = null;    // what they last told us about their camera and microphone
const talk = new Conversation();
const picture = new PictureDelay($('video-them'), $('canvas-them'));

/** Must run from a click, or the browser keeps the sound switched off. */
function openSound() {
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  ctx.resume();
  if (!sound) {
    sound = new SoundDelay(ctx);
    sound.output.connect(ctx.destination);
  }
}
document.addEventListener('visibilitychange', () => { if (mode && !document.hidden) ctx?.resume(); });

const stop = (stream) => stream?.getTracks().forEach((track) => track.stop());

async function openMic(solo) {
  // Alone, you need the plain sound: echo cancellation would try to remove the very
  // thing you're meant to hear.
  mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: !solo, noiseSuppression: !solo, autoGainControl: !solo },
  });
  const source = ctx.createMediaStreamSource(mic);
  myEar = new Ear(ctx, source);
  return source;
}

async function openCamera() {
  camera = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 25, max: 30 }, facingMode: 'user' },
  });
}

function closeMedia() {
  stop(mic);
  stop(camera);
  outVideo?.stop();
  mic = camera = outVideo = null;
  myEar?.close();
  myEar = null;
  hearThem(null);
  ctx?.suspend();
}

/** Put together what we send them, and send it. */
function shareMedia() {
  outVideo?.stop();
  outVideo = camera?.getVideoTracks()[0]?.clone() ?? null;
  route = null;
  routeAsked = performance.now();
  // A switched-off track sends black, which costs next to nothing. The picture starts
  // once we know the route is direct: the relay's free allowance is too small for video.
  if (outVideo) outVideo.enabled = false;
  link?.setMedia(mic ? new MediaStream([...mic.getAudioTracks(), ...(outVideo ? [outVideo] : [])]) : null);
  showMyMedia();
}

function showMyMedia() {
  $('video-me').srcObject = camera;
  $('videos').dataset.me = camera ? 'cam' : 'off';
  $('btn-cam').setAttribute('aria-pressed', String(Boolean(camera)));
  $('btn-mic').setAttribute('aria-pressed', String(!muted));
  if (outVideo) outVideo.enabled = route === 'direct';
  send({ t: 'state', cam: Boolean(camera) && route !== 'relay', relay: route === 'relay', muted });
}

function showTheirMedia() {
  const live = Boolean(theirState?.cam && $('video-them').srcObject);
  $('videos').dataset.them = live ? 'cam' : 'off';
  $('them-note').textContent = !peerHere ? 'Waiting for your friend…'
    : theirState?.relay ? 'Sound only: your networks can’t connect directly, and the relay is too small for video.'
      : theirState?.cam ? 'Their picture is on its way…' : 'Their camera is off';
}

function hearThem(stream) {
  them?.ear.close();
  try { them?.source.disconnect(); } catch {}
  them = null;
  const video = $('video-them');
  if (video.srcObject !== stream) {
    video.srcObject = stream;                  // muted, but Chrome needs it playing for the sound to flow
    picture.clear();
  }
  if (stream) video.play().catch(() => {});
  if (stream?.getAudioTracks().length && ctx) {
    const source = ctx.createMediaStreamSource(stream);
    source.connect(sound.input);
    them = { source, ear: new Ear(ctx, source) };
  }
  showTheirMedia();
}

let camJob = Promise.resolve();
$('btn-cam').addEventListener('click', () => {
  camJob = camJob.then(async () => {
    wantCam = !camera;
    if (camera) {
      stop(camera);
      camera = null;
    } else {
      try { await openCamera(); } catch { return toast('Couldn’t use your camera. Check this site’s permissions.'); }
      if (mode !== 'call') { stop(camera); camera = null; return; }   // left while the browser was asking
    }
    shareMedia();
  });
});

$('btn-mic').addEventListener('click', () => {
  muted = !muted;
  mic?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  showMyMedia();
});

// ── How the call travels ─────────────────────────────────────────────────────
// Every couple of seconds: is it direct or relayed, and how late is it already?
let routeAsked = 0;
let buffer = { delay: 0, count: 0 };

async function checkRoute() {
  const { out, in: incoming } = link?.routes ?? {};
  if (mode !== 'call' || !out) return;
  const stats = [...(await out.getStats()).values()];
  const byId = new Map(stats.map((s) => [s.id, s]));
  const chosen = stats.find((s) => s.type === 'transport' && s.selectedCandidatePairId)?.selectedCandidatePairId;
  const pair = byId.get(chosen) ?? stats.find((s) => s.type === 'candidate-pair' && (s.selected || (s.nominated && s.state === 'succeeded')));
  let found = null;
  if (pair) {
    const ends = [byId.get(pair.localCandidateId), byId.get(pair.remoteCandidateId)];
    found = ends.some((end) => end?.candidateType === 'relay') ? 'relay' : 'direct';
  } else if (performance.now() - routeAsked > 10000) {
    found = 'direct';                          // connected, but this browser won't say how
  }
  if (link?.routes.out !== out) return;        // the call was replaced while we looked
  if (found && found !== route) {
    route = found;
    showMyMedia();
    if (route === 'relay' && camera) toast('Your networks can’t connect directly, so this call is sound only.');
  }

  let waiting = 0;
  if (incoming) {
    for (const s of (await incoming.getStats()).values()) {
      if (s.type !== 'inbound-rtp' || s.kind !== 'audio' || !s.jitterBufferEmittedCount) continue;
      const count = s.jitterBufferEmittedCount - buffer.count;
      if (count > 0) waiting = ((s.jitterBufferDelay - buffer.delay) / count) * 1000;
      buffer = { delay: s.jitterBufferDelay, count: s.jitterBufferEmittedCount };
    }
  }
  const trip = pair?.currentRoundTripTime;
  network = Number.isFinite(trip) ? Math.max(0, Math.round((trip * 1000) / 2 + Math.max(0, waiting))) : null;
  showNetwork();
}
let network = null;
setInterval(() => { if (mode === 'call' && peerHere && (route || !document.hidden)) checkRoute().catch(() => {}); }, 1500);

// ── The delay ────────────────────────────────────────────────────────────────
const PRESETS = {
  call: [['Same room', 0], ['Good call', 120], ['Satellite', 270], ['Half a second', 500], ['The Moon', 1300]],
  solo: [['None', 0], ['50 ms', 50], ['200 ms', 200], ['Half a second', 500], ['One second', 1000]],
};

function describeSolo(ms) {
  if (ms < 30) return { zone: 'ok', name: 'No delay', text: 'This is how you normally hear yourself. Time your reading here first, then add some delay.' };
  if (ms < 100) return { zone: 'warn', name: 'A bit roomy', text: 'Like talking in a large, empty hall. Most people cope.' };
  if (ms <= 300) return { zone: 'bad', name: 'The danger zone', text: 'About the length of a syllable, and the hardest delay to talk through. Are you slowing down? Getting louder?' };
  if (ms <= 600) return { zone: 'warn', name: 'An echo', text: 'Your voice starts to separate from itself, like an announcement in a station.' };
  return { zone: 'ok', name: 'Someone else', text: 'Now it’s easier to ignore. It sounds less like you, and more like somebody copying you.' };
}

function showDelay() {
  const { ms, mystery } = delay;
  const guessing = mystery && guesses.me === null;
  const about = mystery
    ? { zone: 'secret', name: 'Mystery delay.', text: guessing ? 'Talk for a bit, then set the slider to your guess and lock it in.' : 'Your guess is in. Waiting for your friend’s…' }
    : (mode === 'solo' ? describeSolo : describe)(ms);
  const slider = $('delay');
  if (!mystery) slider.value = ms;
  slider.disabled = (mystery && !guessing) || Boolean(reading);
  slider.setAttribute('aria-valuetext', `${slider.value} milliseconds`);
  $('delay-label').textContent = mystery ? 'Your guess, each way' : mode === 'solo' ? 'Your voice comes back after' : 'Delay each way';
  $('delay-ms').textContent = `${slider.value} ms`;
  $('delay-panel').dataset.zone = about.zone;
  $('zone-name').textContent = mystery ? about.name : `${about.name}${/[.!?]$/.test(about.name) ? '' : '.'}`;
  $('zone-text').textContent = about.text;
  for (const button of $('presets').children) {
    button.setAttribute('aria-pressed', String(!mystery && Number(button.dataset.ms) === ms));
    button.disabled = Boolean(reading);
  }
  $('presets').hidden = mystery;
  $('guess-row').hidden = !mystery;
  $('guess-lock').hidden = !guessing;
  $('mystery').disabled = mystery;
  // The moving pictures and the score would give the secret away.
  for (const id of ['lanes-mine', 'lanes-theirs', 'score']) $(id).hidden = mystery;
  showNetwork();
}

function showNetwork() {
  const { ms, mystery } = delay;
  $('delay-real').textContent = mystery || mode === 'solo' ? ''
    : `Replies take at least ${((2 * ms) / 1000).toFixed(2)} s longer than in person${network === null ? '.' : `, plus your real connection’s own delay of about ${network} ms each way.`}`;
}

function applyDelay(next) {
  const changed = next.ms !== delay.ms || next.mystery !== delay.mystery;
  delay = next;
  guesses = { me: null, them: null };
  sound?.set(delay.ms);
  picture.set(delay.ms);
  if (changed) talk.clearScore();
  if (delay.mystery) {
    $('delay').value = MAX_DELAY / 2;
  }
  showDelay();
}

function changeDelay(ms, mystery = false) {
  applyDelay({ ms, n: delay.n + 1, mystery });
  if (mode === 'call') send({ t: 'delay', ...delay });
}

$('delay').addEventListener('input', () => {
  if (delay.mystery) return showDelay();       // only your guess
  changeDelay(Number($('delay').value));
});

function buildPresets() {
  $('presets').replaceChildren(...PRESETS[mode].map(([name, ms]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.ms = ms;
    button.textContent = name;
    button.addEventListener('click', () => changeDelay(ms));
    return button;
  }));
}

// ── Mystery delay: both guess, then it's revealed ────────────────────────────
$('mystery').addEventListener('click', () => {
  if (!peerHere) return toast('Your friend isn’t connected right now.');
  const pick = crypto.getRandomValues(new Uint16Array(1))[0];
  changeDelay(50 + (pick % 96) * 10, true);    // 50 to 1000 ms
});
$('guess-lock').addEventListener('click', () => {
  guesses.me = Number($('delay').value);
  send({ t: 'guess', ms: guesses.me, n: delay.n });
  showDelay();
  reveal();
});
$('guess-quit').addEventListener('click', () => {
  toast(`It was ${delay.ms} ms.`);
  changeDelay(delay.ms);
});

function reveal() {
  const { me, them: theirs } = guesses;
  if (!delay.mystery || me === null || theirs === null) return;
  const off = [Math.abs(me - delay.ms), Math.abs(theirs - delay.ms)];
  applyDelay({ ...delay, mystery: false });    // both browsers get here by themselves
  toast(`It was ${delay.ms} ms! You said ${me}, they said ${theirs}. ${
    off[0] === off[1] ? 'It’s a tie.' : off[0] < off[1] ? 'You win! 🎉' : 'They win.'}`);
}

// ── Things to try ────────────────────────────────────────────────────────────
const TRIES = [
  'Count to twenty together, taking turns: one, two, three… as fast as you can.',
  'Tell a story one word each. No pausing to think!',
  'Tell a knock-knock joke. Who’s there? Timing, that’s who.',
  'Clap together on the count of three. Who was late? (Each of you will say the other.)',
  'Ask each other quick either-or questions: tea or coffee, cats or dogs, beach or mountains?',
  'Sing “Row, Row, Row Your Boat” at the same time. Now try it at 0 ms.',
  'Disagree about something silly, such as pineapple on pizza. Interrupt whenever you like.',
  'Finish each other’s sentences. One of you starts, the other jumps in.',
  'Say “over” when you finish each turn, like astronauts. Does it help?',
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
let palette = {};
function readColors() {
  // Custom properties keep light-dark() as written, so let an element work them out.
  const probe = document.createElement('i');
  document.body.append(probe);
  const color = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const you = color('--you');
  const they = color('--they');
  const coral = color('--coral');
  palette = {
    call: { me: you, heardMe: you, them: they, heardThem: they, clash: coral },
    solo: { me: you, heardMe: coral, clash: 'transparent' },
  };
  probe.remove();
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);

let looping = false;
let wordsAt = 0;
function frame(now) {
  if (!mode) { looping = false; return; }
  requestAnimationFrame(frame);
  picture.tick(now);
  talk.push(now, myEar?.level() ?? 0, them?.ear.level() ?? 0, delay.ms);
  if (delay.mystery) return;
  if (mode === 'solo') {
    talk.draw($('lane-mine'), 'me', 'heardMe', palette.solo, now);
    if (reading) $('read-clock').textContent = seconds(now - reading);
    return;
  }
  talk.draw($('lane-mine'), 'me', 'heardThem', palette.call, now);
  talk.draw($('lane-theirs'), 'heardMe', 'them', palette.call, now);
  if (now - wordsAt < 200) return;
  wordsAt = now;
  const count = String(talk.collisions);
  if ($('collisions').textContent !== count) $('collisions').textContent = count;
  const { reply } = talk;
  const words = !reply ? 'Say something…'
    : `You waited ${seconds(reply.heard)}. ${reply.real > 50
      ? `They answered in ${seconds(reply.real)}.`
      : 'They began before they’d heard you finish.'}`;
  if ($('reply').textContent !== words) $('reply').textContent = words;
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
  $('busy-text').textContent = { asking: 'Please allow your microphone and camera…', opening: 'Setting up your call…', joining: 'Joining the call…' }[state] ?? '';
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
  $('mine-title').textContent = mode === 'solo' ? 'Your voice' : 'What you hear';
  document.querySelector('.k-top').textContent = mode === 'solo' ? 'You speak' : 'You';
  $('key-bottom').textContent = mode === 'solo' ? 'You hear' : 'Them';
  $('leave-btn').textContent = mode === 'solo' ? 'Back to start' : 'Leave call';
  talk.reset();
  buildPresets();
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
const NO_MIC = 'Lag needs your microphone. Allow it for this site in your browser, then try again.';

let attempt = 0;          // so that Cancel, or a second click, abandons an earlier one
async function beginCall(asHost) {
  const mine = ++attempt;
  openSound();
  setLobby('asking');
  try {
    await openMic(false);
  } catch {
    if (mine === attempt) toLobby(NO_MIC);
    return;
  }
  if (wantCam) try { await openCamera(); } catch { /* a call without a picture still works */ }
  if (mine !== attempt) return;
  muted = false;
  host = asHost;
  if (host) code = newCode();
  delay = { ms: 0, n: 0, mystery: false };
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
  shareMedia();
}

const send = (message) => link?.send(message);

function onPeer() {
  peerHere = true;
  theirState = null;
  network = null;
  buffer = { delay: 0, count: 0 };
  if ($('lost').open) $('lost').close();
  if (mode !== 'call') {
    show('call');
    showTry(0);
    applyDelay(delay);
  } else if (host) {
    toast('Your friend is back.');
  }
  route = null;
  routeAsked = performance.now();
  send({ t: 'delay', ...delay });
  if (host) send({ t: 'try', i: tryNow });
  showMyMedia();
  showTheirMedia();
  showLink();
}

function showLink() {
  $('link-state').dataset.state = peerHere ? 'on' : 'off';
  $('link-text').textContent = peerHere ? 'Connected' : host ? `Away. They can rejoin with ${code}` : 'Disconnected';
}

function onPeerLeft() {
  peerHere = false;
  theirState = null;
  network = null;
  if (delay.mystery) applyDelay({ ...delay, mystery: false });
  toast('Your friend disconnected.');
  showTheirMedia();
  showLink();
}

function onEnded(reason) {
  link = null;
  peerHere = false;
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
  if (delay.mystery) applyDelay({ ...delay, mystery: false });
  $('lost-text').textContent = host
    ? 'The connection service dropped. Rejoin to keep this call open for your friend.'
    : reason === 'noroom' ? 'Couldn’t find the call. Your friend may have left.'
      : 'The link to your friend dropped. The call is still there if they are.';
  showLink();
  if (!$('lost').open) $('lost').showModal();
}

function toLobby(error = '') {
  attempt++;
  link?.close();
  link = null;
  peerHere = false;
  theirState = null;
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
    navigator.share({ title: 'Lag', text: 'Put on headphones and join me for an experiment:', url: inviteLink() }).catch(() => {});
  });
}

// Tell the other person when this tab goes away for good.
addEventListener('pagehide', (event) => { if (!event.persisted) link?.close(); });

// ── Messages from the other person ───────────────────────────────────────────
function onMessage(message) {
  switch (message?.t) {
    case 'delay': {
      const { ms, n, mystery } = message;
      if (!validDelay(ms) || !Number.isInteger(n)) return;
      if (n < delay.n || (n === delay.n && host)) return;      // ours is newer
      return applyDelay({ ms, n, mystery: Boolean(mystery) });
    }
    case 'guess':
      if (!delay.mystery || message.n !== delay.n || !validDelay(message.ms)) return;
      guesses.them = message.ms;
      if (guesses.me === null) toast('Your friend has locked in a guess.');
      return reveal();
    case 'try':
      if (TRIES[message.i]) showTry(message.i);
      return;
    case 'state':
      theirState = { cam: Boolean(message.cam), relay: Boolean(message.relay), muted: Boolean(message.muted) };
      $('link-text').textContent = theirState.muted ? 'Their mic is off' : 'Connected';
      return showTheirMedia();
  }
}

// ── On your own: your voice, late ────────────────────────────────────────────
let reading = 0;          // when the timed reading began, or 0
let times = [];           // { ms, took }

$('solo-open').addEventListener('click', () => {
  delay = { ms: 200, n: 0, mystery: false };
  show('solo');
  $('solo-start').hidden = false;
  $('read').hidden = true;
  $('read-help').hidden = false;
  times = [];
  showTimes();
  applyDelay(delay);
});

$('solo-start').addEventListener('click', async () => {
  const mine = ++attempt;
  openSound();
  try {
    const source = await openMic(true);
    if (mine !== attempt || mode !== 'solo') return closeMedia();
    sound.set(delay.ms);
    source.connect(sound.input);
  } catch {
    return toast(NO_MIC);
  }
  $('solo-start').hidden = true;
  $('read').hidden = false;
  $('read-help').textContent = 'Read it at 200 ms and again with no delay, and compare your times.';
});

function stopReading() {
  reading = 0;
  $('read').textContent = 'Time my reading';
  $('read-clock').hidden = true;
}

$('read').addEventListener('click', () => {
  if (reading) {
    const took = performance.now() - reading;
    times = [...times.filter((t) => t.ms !== delay.ms), { ms: delay.ms, took }].sort((a, b) => a.ms - b.ms);
    stopReading();
    showTimes();
  } else {
    reading = performance.now();
    $('read').textContent = 'Done';
    $('read-clock').hidden = false;
  }
  showDelay();
});

function showTimes() {
  const longest = Math.max(...times.map((t) => t.took));
  const plain = times.find((t) => t.ms < 30);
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
        localStorage.setItem('lag-scheme', input.value);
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
