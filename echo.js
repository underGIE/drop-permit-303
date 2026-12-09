// The capture timeline is measured in musical beats, to keep rests and slides in
// place when the wizard changes the tempo. Seconds are retained only for glide envelopes.
const noteFields = ['voice', 'midi', 'vel', 'tone', 'glide', 'x', 'y', 'degree'];
function values(event) {
  const note = {};
  for (const key of noteFields) {
    if (event[key] !== undefined) note[key] = event[key];
  }
  return note;
}

export function capturePhrase(history, endBeat, bars = 1) {
  if (!Number.isFinite(endBeat) || !Array.isArray(history)) return null;
  const beats = bars === 4 ? 16 : 4;
  const start = endBeat - beats;
  const events = [];
  const active = new Map();
  const audible = new Set();
  let serial = 0;

  function emit(item, kind, beat, data = {}) {
    events.push({...data, voice: item.state.voice, id: item.id, kind, beat});
  }
  function close(item, beat) {
    if (beat > item.start && beat > 0) audible.add(item.id);
    emit(item, 'off', beat, {x: item.state.x, y: item.state.y});
  }
  const source = history.filter(event =>
    event && Number.isFinite(event.beat) && event.beat <= endBeat &&
    event.id != null && ['on','move','off'].includes(event.kind) &&
    (event.voice === 'bass' || event.voice === 'keys') &&
    !['demo','score','echo','answer'].includes(event.source) &&
    !String(event.id).startsWith('echo:')
  ).sort((a, b) => a.beat - b.beat);

  // Reconstruct keys already depressed at the left edge. A release exactly on
  // that edge produces zero audible duration and is filtered out at the end.
  let i = 0;
  for (; i < source.length && source[i].beat < start; i++) {
    const e = source[i];
    if (e.kind === 'off') active.delete(e.id);
    else if (e.kind === 'on' && Number.isFinite(e.midi)) {
      active.set(e.id, {id: 'n' + serial++, state: values(e), start: 0});
    } else if (e.kind === 'move' && active.has(e.id)) {
      Object.assign(active.get(e.id).state, values(e));
    }
  }
  for (const item of active.values()) emit(item, 'on', 0, {...item.state, glide: 0});
  for (; i < source.length; i++) {
    const e = source[i];
    const beat = Math.max(0, Math.min(beats, e.beat - start));
    const item = active.get(e.id);
    if (e.kind === 'off') {
      if (item) { close(item, beat); active.delete(e.id); }
      continue;
    }
    if (beat >= beats) continue;
    if (e.kind === 'on' && Number.isFinite(e.midi)) {
      if (item) close(item, beat);
      const next = {id: 'n' + serial++, state: values(e), start: beat};
      active.set(e.id, next);
      emit(next, 'on', beat, next.state);
    } else if (e.kind === 'move' && item) {
      Object.assign(item.state, values(e));
      emit(item, 'move', beat, values(e));
    }
  }
  for (const item of active.values()) close(item, beats);
  const sound = events.filter(e => audible.has(e.id));
  return sound.length ? {beats, events: sound} : null;
}

const answerVoice = {
  house: ['stamp','printer','stamp','printer'],
  acid: ['printer','printer','stamp'],
  breaks: ['stamp','printer','snare','printer'],
};

export function echoEvents(phrase, fromBeat, toBeat, {answer = false, setId = 'house'} = {}) {
  if (!phrase || !Array.isArray(phrase.events) || !(phrase.beats > 0) ||
      !Number.isFinite(fromBeat) || !Number.isFinite(toBeat) || toBeat <= fromBeat || toBeat <= 0) return [];
  const output = [];
  const period = phrase.beats;
  // An 'off' at the last beat of a phrase belongs to the outgoing repetition.
  // Include it before the first 'on' of the next pass, even for a fresh scheduler slice.
  const first = Math.max(0, Math.floor(fromBeat / period) - 1);
  const last = Math.ceil(toBeat / period) - 1;
  const instruments = answerVoice[setId] || answerVoice.house;
  for (let cycle = first; cycle <= last; cycle++) {
    let attack = 0;
    for (const e of phrase.events) {
      const beat = cycle * period + e.beat;
      if (answer) {
        if (e.kind !== 'on') continue;
        const voice = instruments[attack++ % instruments.length];
        if (beat < fromBeat || beat >= toBeat) continue;
        output.push({kind:'hit', voice, beat, vel:.24 + .5 * (e.vel ?? .65),
          tone:.25 + .55 * (e.tone ?? .4), source:'answer', x:e.x, y:e.y});
      } else if (beat >= fromBeat && beat < toBeat) {
        output.push({...e, id:'echo:' + cycle + ':' + e.id, beat, source:'echo'});
      }
    }
  }
  return output;
}
