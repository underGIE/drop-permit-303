// Positions are sixteenths, pitches are scale degrees, lengths are in beats.
// The backing uses finite notes. Live gestures and the Echo Double play separate voices.
export const sets = [
  {
    id: 'house', title: 'האוס לילי', sub: 'רה דורי · קלידים חמים וקיק על כל פעימה',
    root: 38, scale: [0, 2, 3, 5, 7, 9, 10], tempo: 116, color: '#53e5c0',
    names: ['קומת המרתף', 'אור במסדרון', 'משמרת כפולה'],
  },
  {
    id: 'acid', title: 'אסיד 303', sub: 'מי פריגי · גלישות בס ותווים מודגשים',
    root: 40, scale: [0, 1, 3, 5, 7, 8, 10], tempo: 130, color: '#f5ba54',
    names: ['חומצה משרדית', 'סרגל כספית', 'דיו זרחני'],
  },
  {
    id: 'breaks', title: 'ברייקביט', sub: 'סול מינור · קיק מסונקף וסנר שבור',
    root: 43, scale: [0, 2, 3, 5, 7, 8, 10], tempo: 139, color: '#f083cd',
    names: ['תקלה בקומה ג׳', 'תדר פיראטי', 'אחרי הסגירה'],
  },
];

const byId = new Map(sets.map(set => [set.id, set]));
const modulo = (n, period) => ((n % period) + period) % period;

function pitch(set, degree, octave = 0) {
  const index = Math.round(degree);
  return set.root + octave * 12 + Math.floor(index / 7) * 12 + set.scale[modulo(index, 7)];
}

export function degreeMidi(setId, degree, instrument) {
  return pitch(byId.get(setId) || sets[0], Number.isFinite(degree) ? degree : 0, instrument === 'keys' ? 2 : 0);
}

// [step, degree, length in beats, touch, optional degree to glide from]
const bassPhrases = {
  house: [
    [[0,0,.65,.74],[3,4,.22,.46],[6,0,.42,.72],[10,2,.31,.56],[14,-1,.37,.69]],
    [[0,0,.95,.75],[5,2,.3,.52],[7,4,.43,.67],[11,5,.3,.63],[14,4,.4,.7]],
    [[0,0,.34,.78],[2,0,.4,.54],[6,2,.48,.71],[9,-1,.24,.53],[12,4,.43,.7],[15,2,.18,.58]],
  ],
  acid: [
    [[0,0,.45,.81],[3,0,.20,.46],[4,1,.47,.88,0],[7,4,.15,.55],[8,0,.52,.74],[12,7,.47,.90,4],[15,1,.16,.5]],
    [[0,0,.21,.77],[2,1,.24,.58],[5,4,.42,.90,1],[7,6,.19,.53],[9,0,.42,.83],[11,7,.35,.88,6],[14,4,.38,.61]],
    [[0,0,.4,.76],[3,7,.35,.92,0],[6,6,.24,.61],[7,4,.20,.46],[10,1,.51,.9,4],[13,0,.39,.77,1],[15,-3,.18,.53]],
  ],
  breaks: [
    [[0,0,.69,.83],[5,0,.26,.56],[7,2,.2,.7],[10,-3,.61,.76],[14,-1,.28,.58]],
    [[1,0,.57,.78],[4,0,.25,.61],[6,2,.56,.73],[11,4,.34,.80,2],[14,2,.34,.61]],
    [[0,0,.40,.8],[3,4,.28,.58],[5,0,.48,.75],[9,2,.21,.68],[11,6,.45,.76],[15,-1,.18,.52]],
  ],
};

// Roots and upper voices move at different rates over eight bars. Suspensions
// resolve against the next root; the acid pattern keeps its tonic pedal.
const houseRoots = [
  [0,0,3,3,0,0,4,3], [0,0,5,5,3,3,4,4], [0,3,0,3,5,3,4,0],
];
const breakRoots = [
  [0,0,0,4,5,5,3,4], [0,0,5,5,2,2,4,4], [0,3,0,5,0,2,4,4],
];
const kickSteps = {
  house: [[0,4,8,12],[0,4,8,12],[0,4,8,12]],
  acid: [[0,4,8,12],[0,4,8,12],[0,4,8,12]],
  breaks: [[0,3,10],[0,6,9,14],[0,2,7,11]],
};
const keySteps = {
  house: [[2,10],[3,8,14],[1,6,11]],
  acid: [[6],[10],[3,14]],
  breaks: [[2,10],[3,13],[6,14]],
};

function percussion(event, style, variation, bar, pos, beat) {
  const swung = style === 'house' ? .034 : style === 'breaks' ? .024 : 0;
  const late = pos % 2 === 1 ? swung * beat : 0;
  if (kickSteps[style][variation].includes(pos)) {
    event('kick', pos === 0 ? .91 : pos % 4 === 0 ? .82 : .68, .5);
  }
  if (bar % 4 === 3 && pos === (style === 'breaks' ? 13 : 15)) event('kick', .49, .37);
  if (pos === 4 || pos === 12) event('snare', style === 'acid' ? .54 : .77, style === 'house' ? .39 : .65);
  if (style === 'breaks' && (pos === 7 || (bar % 2 === 1 && pos === 13))) {
    event('snare', .27 + .04 * variation, .65, late);
  }
  if (pos % 4 === 2) event('hat', .6 + .03 * variation, style === 'house' ? .79 : .65);
  if (pos % 4 === 0 && (style !== 'house' || variation !== 0)) event('hat', .29, .22);
  if (pos % 2 === 1 && ((pos + variation + bar) % 4 === 0 || (style === 'acid' && bar % 2 === 1))) {
    event('hat', .24 + .04 * (pos % 4), .37, late);
  }
  const wood = style === 'house' ? [7,13] : style === 'acid' ? [10] : [1,8,13];
  if (wood.includes(pos) && (bar + variation) % 2 === 1) event('stamp', .36, .42, late);
  if (bar % 4 === 3 && pos >= 13 && (pos + variation) % 2 === 1) event('printer', .29 + .05 * (pos - 13), .59, late);
}

export function scoreStep(setId, variation, absoluteStep, beatSeconds) {
  if (!Number.isFinite(absoluteStep) || absoluteStep < 0) return [];
  const set = byId.get(setId) || sets[0];
  const index = Number.isInteger(variation) && variation >= 0 && variation < 3 ? variation : 0;
  const beat = beatSeconds > 0 && Number.isFinite(beatSeconds) ? beatSeconds : 60 / set.tempo;
  const step = Math.floor(absoluteStep);
  const bar = Math.floor(step / 16);
  const pos = step % 16;
  const events = [];
  function hit(voice, vel, tone, offset = 0) {
    events.push({kind: 'hit', voice, vel, tone, offset});
  }
  percussion(hit, set.id, index, bar, pos, beat);
  if (variation === -1) return events;

  const acid = set.id === 'acid';
  const house = set.id === 'house';
  const harmonicRoot = acid ? 0 : (house ? houseRoots : breakRoots)[index][bar % 8];
  for (const [onset, originalDegree, length, vel, from] of bassPhrases[set.id][index]) {
    if (onset !== pos) continue;
    const answer = bar % 4 === 3 && pos >= 12;
    const degree = harmonicRoot + originalDegree + (answer ? (acid ? -3 : 2) : 0);
    const tone = acid ? .32 + .26 * (vel - .45) + (bar % 8) * .035 : house ? .31 : .40;
    const event = {kind: 'hit', voice: 'bass', midi: pitch(set,degree), dur: beat * length, vel, tone};
    if (from !== undefined) {
      event.fromMidi = pitch(set,harmonicRoot + from);
      event.glide = Math.min(beat * length * .75, beat * .22);
    }
    events.push(event);
  }
  if (keySteps[set.id][index].includes(pos) && (!acid || bar % 2 === 1)) {
    // Rootless upper voicings leave the sub range for the player and the bass.
    const intervals = acid ? [4,8] : house ? [2,6,8] : [2,4,6];
    for (const [n, interval] of intervals.entries()) {
      const inversion = n === 0 && bar % 4 >= 2 ? 7 : 0;
      events.push({
        kind: 'hit', voice: 'keys', midi: pitch(set,harmonicRoot + interval + inversion, 1),
        dur: beat * (acid ? .23 : house ? (pos === 10 ? .9 : .53) : .28),
        vel: (house ? .30 : .27) - .025 * n, tone: house ? .37 : .55,
        offset: beat * (house ? n * .013 : 0),
      });
    }
  }
  return events;
}
