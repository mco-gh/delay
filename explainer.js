// The picture on the start screen: counting out loud, with what you say on top and what
// you hear underneath. The slant between them is the delay.

const BEAT = 200;         // how long each number takes, about one syllable
const COUNT = 6;
const FOCUS = 4;          // the number the picture points at
const SPAN = BEAT * COUNT + 600;
const ROW = { say: 60, hear: 190 };
const TALL = 42;
const LEFT = 6;

/** Count out loud, hearing yourself this late. The svg is drawn at its real size, so the numbers stay readable on phones. */
export function drawCounting(svg, delay) {
  const W = Math.max(260, Math.min(640, svg.clientWidth || 640));
  svg.setAttribute('viewBox', `0 0 ${W} 250`);
  const X = (ms) => LEFT + (ms / SPAN) * (W - 2 * LEFT);
  const wide = X(BEAT) - X(0) - 3;
  const tile = (row, n, start, kind) => `<g class="talk ${kind}"><rect x="${X(start)}" y="${ROW[row] - TALL / 2}" width="${wide}" height="${TALL}" rx="10"/>`
    + `<text x="${X(start) + wide / 2}" y="${ROW[row] + 6}" text-anchor="middle">${n}</text></g>`;

  const focus = X((FOCUS - 1) * BEAT);
  const parts = [
    `<text class="who" x="${LEFT}" y="${ROW.say - 34}">You say</text>`,
    `<text class="who" x="${LEFT}" y="${ROW.hear + 46}">You hear</text>`,
    `<rect class="now" x="${focus - 3}" y="${ROW.say - TALL / 2 - 5}" width="${wide + 6}" height="${ROW.hear - ROW.say + TALL + 10}" rx="13"/>`,
  ];
  for (let n = 1; n <= COUNT; n++) {
    const said = (n - 1) * BEAT;
    const [x1, x2] = [X(said), X(said + delay)];
    const [y1, y2] = [ROW.say + TALL / 2, ROW.hear - TALL / 2];
    parts.push(`<polygon class="travel b" points="${x1},${y1} ${x1 + wide},${y1} ${x2 + wide},${y2} ${x2},${y2}"/>`);
    parts.push(tile('say', n, said, 'a'), tile('hear', n, said + delay, 'b'));
  }
  svg.innerHTML = parts.join('');
}

export function describeCounting(delay) {
  if (delay < 20) return 'You hear each number as you say it, and use the sound to keep your voice on track.';
  if (delay < 130) return 'Each number smears into the next, like talking in an empty hall.';
  if (delay <= 270) return `Just as you say “${FOCUS}”, you hear “${FOCUS - 1}”. This is the hardest delay of all.`;
  if (delay < 450) return 'You’re hearing numbers you finished a moment ago, and your mouth wants to go back to them.';
  return 'Now it’s so late that it’s easier to ignore, like somebody copying you.';
}

/** What a delay on your own voice feels like. */
export function describe(ms) {
  if (ms < 10) return { zone: 'ok', name: 'Off.', text: 'You hear yourself the normal way. Time your reading like this first, so you have something to compare with.' };
  if (ms < 100) return { zone: 'warn', name: 'A bit roomy.', text: 'Like talking in a large, empty hall. Most people cope.' };
  if (ms <= 300) return { zone: 'bad', name: 'The danger zone.', text: 'About the length of a syllable. Are you slowing down? Getting louder? Stretching your words?' };
  if (ms <= 450) return { zone: 'warn', name: 'An echo.', text: 'Your voice starts to come apart from itself, like an announcement in a station.' };
  return { zone: 'ok', name: 'Someone else.', text: 'It’s getting easier to ignore. It sounds less like you, and more like somebody copying you.' };
}
