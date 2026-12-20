// The picture on the start screen: one question and its answer, drawn on both people's
// clocks. Words travel along the slanted lines, and the slant is the delay.

const ASK = 700;          // how long the question lasts
const THINK = 200;        // the usual gap before an answer
const ANSWER = 750;
const PATIENCE = 900;     // silence before the asker tries again
const AGAIN = 450;        // how long "Hey?" lasts
const SPAN = 3500;

let W = 640;              // drawn at its real size, so the words stay readable on phones
const LEFT = 14;
const X = (ms) => LEFT + (ms / SPAN) * (W - 2 * LEFT);
const ROW = { ana: 66, ben: 196 };
const TALL = 40;

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

function talk(row, start, length, text, kind) {
  const x = X(start);
  const w = X(start + length) - x;
  return `<g class="talk ${kind}"><rect x="${x}" y="${ROW[row] - TALL / 2}" width="${w}" height="${TALL}" rx="12"/>`
    + `<text x="${x + w / 2}" y="${ROW[row] + 5}" text-anchor="middle">${esc(text)}</text></g>`;
}

function travel(from, to, start, length, delay, kind) {
  const dir = ROW[to] > ROW[from] ? 1 : -1;
  const y1 = ROW[from] + dir * (TALL / 2);
  const y2 = ROW[to] - dir * (TALL / 2);
  const points = [[start, y1], [start + length, y1], [start + length + delay, y2], [start + delay, y2]];
  return `<polygon class="travel ${kind}" points="${points.map(([t, y]) => `${X(t)},${y}`).join(' ')}"/>`;
}

/** How one exchange plays out with this much delay each way. All times in ms. */
export function exchange(delay) {
  const heardAt = ASK + THINK + 2 * delay;       // when Ana starts to hear the answer
  const silence = heardAt - ASK;
  const retry = silence > PATIENCE ? ASK + PATIENCE : null;
  const clash = retry !== null && heardAt < retry + AGAIN;
  return { heardAt, silence, retry, clash };
}

export function drawExchange(svg, delay) {
  W = Math.max(280, Math.min(640, svg.clientWidth || 640));
  svg.setAttribute('viewBox', `0 0 ${W} 262`);
  const { heardAt, silence, retry } = exchange(delay);
  const benStarts = ASK + delay + THINK;
  const parts = [
    `<text class="who" x="${LEFT}" y="${ROW.ana - 32}">Ana</text>`,
    `<text class="who" x="${LEFT}" y="${ROW.ben + 44}">Ben</text>`,
    `<line class="rail" x1="${LEFT}" x2="${W - LEFT}" y1="${ROW.ana}" y2="${ROW.ana}"/>`,
    `<line class="rail" x1="${LEFT}" x2="${W - LEFT}" y1="${ROW.ben}" y2="${ROW.ben}"/>`,
    travel('ana', 'ben', 0, ASK, delay, 'a'),
    travel('ben', 'ana', benStarts, ANSWER, delay, 'b'),
    talk('ana', 0, ASK, 'Coffee?', 'a'),
    talk('ben', delay, ASK, 'Coffee?', 'a heard'),
    talk('ben', benStarts, ANSWER, 'Sure!', 'b'),
    talk('ana', heardAt, ANSWER, 'Sure!', 'b heard'),
  ];
  if (retry !== null) parts.push(talk('ana', retry, AGAIN, 'Hey?', 'a again'));
  // The silence Ana sits through, above her lane.
  const y = ROW.ana - 30;
  const [x1, x2] = [X(ASK), X(heardAt)];
  parts.push(`<path class="gap" d="M${x1} ${y + 5}v-10M${x1} ${y}H${x2}M${x2} ${y - 5}v10"/>`);
  parts.push(`<text class="gap-text" x="${Math.max((x1 + x2) / 2, X(ASK) + 14)}" y="${y - 10}" text-anchor="middle">${(silence / 1000).toFixed(2)} s wait</text>`);
  svg.innerHTML = parts.join('');
}

/** What to say about a delay, each way. */
export function describe(delay) {
  if (delay < 50) return { zone: 'ok', name: 'Same room', text: 'Nothing in the way. Replies land about a fifth of a second after you stop, often too fast to notice.' };
  if (delay <= 150) return { zone: 'ok', name: 'A good call', text: 'Most people don’t notice this much. Phone and video networks aim to stay under about 150 ms.' };
  if (delay < 300) return { zone: 'warn', name: 'Something’s off', text: 'Replies feel a little slow and you start to trip over each other, but it’s hard to say why. Old satellite phone calls were here.' };
  if (delay <= 400) return { zone: 'warn', name: 'After you. No, after you.', text: 'You both start, both stop, and both start again. Interrupting, agreeing and joking get hard.' };
  if (delay < 900) return { zone: 'bad', name: 'Colliding', text: 'Every silence sounds like your turn, and by the time you’ve taken it, their answer is already on its way.' };
  return { zone: 'bad', name: 'Calling the Moon', text: 'Natural turn-taking is gone. Astronauts coped by making each turn long and clearly finished. Try saying “over”.' };
}
