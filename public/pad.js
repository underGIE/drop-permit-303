// Time is measured in milliseconds, independently of brush speed or screen refresh.
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export class TempoTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.last = null;
    this.intervals = [];
  }

  tap(timeMs) {
    if (!Number.isFinite(timeMs)) return null;
    if (this.last === null) {
      this.last = timeMs;
      return null;
    }
    const interval = timeMs - this.last;
    // Ignore switch bounce without moving the time of the last real beat.
    if (interval < 245) return null;
    this.last = timeMs;
    if (interval > 1100) {
      this.intervals.length = 0;
      return null;
    }
    this.intervals.push(interval);
    if (this.intervals.length > 3) this.intervals.shift();
    if (this.intervals.length < 3) return null;
    const [shortest, median, longest] = [...this.intervals].sort((a, b) => a - b);
    // A missed beat or a stray eighth-note should not slew the entire band.
    if (shortest < median * 0.78 || longest > median * 1.25) return null;
    return clamp(Math.round(60000 / median), 96, 150);
  }
}

const interactive = 'button, input, select, a[href], textarea, [contenteditable="true"]';
const downDistance = 0.22;
const rearmDistance = 0.17;
const toneChange = 0.018;
const fastAttack = 1.7; // short dimension of the pad per second
const pitchMargin = 0.085; // fraction of a pitch cell

export function mountPad(el, { onGesture, mirrored = () => false, instrument = () => 'bass' }) {
  const active = new Map();
  const tracker = new TempoTracker();
  const doc = el.ownerDocument;
  const win = doc?.defaultView;
  const previousTouchAction = el.style.touchAction;
  const remove = [];
  let noteSerial = 0;
  let disposed = false;
  el.style.touchAction = 'none';

  function listen(target, name, fn, options) {
    if (!target) return;
    target.addEventListener(name, fn, options);
    remove.push(() => target.removeEventListener(name, fn, options));
  }

  function position(event, rect) {
    return {
      x: clamp((event.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((event.clientY - rect.top) / rect.height, 0, 1),
    };
  }

  function pitchAt(hand, x, previous) {
    const laneX = clamp(x * 2 - (hand.startsRight ? 1 : 0), 0, 1);
    const cell = laneX * 8;
    if (previous != null && cell >= previous - pitchMargin && cell < previous + 1 + pitchMargin) {
      return previous;
    }
    return Math.min(7, Math.floor(cell));
  }

  function contact(hand, down) {
    onGesture({ type: 'contact', role: hand.role, x: hand.x, y: hand.y, down });
  }

  function note(hand, type) {
    onGesture({
      type,
      id: hand.noteId,
      instrument: hand.instrument,
      x: hand.x,
      y: hand.y,
      degree: hand.degree,
      tone: hand.tone,
      velocity: hand.velocity,
      glide: hand.glide,
    });
  }

  function strike(hand, time) {
    hand.lastStrike = time;
    onGesture({ type: 'stroke', velocity: hand.velocity, x: hand.x, y: hand.y });
    const bpm = tracker.tap(time);
    if (bpm !== null) onGesture({ type: 'tempo', bpm });
  }

  function down(event) {
    if (disposed || event.button !== 0 || active.has(event.pointerId)) return;
    if (event.target?.closest?.(interactive)) return;
    const rect = el.getBoundingClientRect();
    if (!(rect.width && rect.height)) return;
    const p = position(event, rect);
    const startsRight = p.x >= 0.5;
    const role = startsRight !== Boolean(mirrored()) ? 'melody' : 'rhythm';
    if ([...active.values()].some(hand => hand.role === role)) return;
    event.preventDefault();
    const hand = {
      ...p, startsRight, role, instrument: instrument(), time: event.timeStamp,
      velocity: 0.58, glide: 0, speed: 0, tone: 1 - p.y,
      upper: p.y, lower: p.y, armed: true,
      lastStrike: -Infinity, lastNoteChange: event.timeStamp,
    };
    active.set(event.pointerId, hand);
    if (el.setPointerCapture) {
      try { el.setPointerCapture(event.pointerId); } catch { /* Pointer already ended. */ }
    }
    contact(hand, true);
    if (role === 'rhythm') {
      strike(hand, event.timeStamp);
    } else {
      hand.degree = pitchAt(hand, hand.x);
      hand.noteId = 'hand-' + ++noteSerial;
      note(hand, 'noteOn');
    }
  }

  function moveRhythm(hand, time) {
    if (!hand.armed) {
      hand.lower = Math.max(hand.lower, hand.y);
      if (hand.lower - hand.y >= rearmDistance) {
        hand.upper = hand.y;
        hand.armed = true;
      }
      return;
    }
    hand.upper = Math.min(hand.upper, hand.y);
    if (hand.y - hand.upper < downDistance) return;
    hand.lower = hand.y;
    hand.armed = false;
    // A fresh touch already counted as a beat. Keep the sharp attack audible
    // when the player immediately flicks downward, without clocking a second beat.
    if (time - hand.lastStrike >= 220) {
      strike(hand, time);
    } else if (hand.velocity > 0.65) {
      onGesture({type:'accent',velocity:hand.velocity,x:hand.x,y:hand.y});
    }
  }

  function moveNote(hand, time) {
    const nextDegree = pitchAt(hand, hand.x, hand.degree);
    const nextTone = 1 - hand.y;
    const changedPitch = nextDegree !== hand.degree;
    if (!changedPitch && (Math.abs(nextTone - hand.tone) < toneChange || time - hand.lastNoteChange < 16)) return;
    hand.tone = nextTone;
    hand.lastNoteChange = time;
    // A slow pitch crossing bends the sounding oscillator. A swift crossing
    // retriggers its envelope. Filter-only moves preserve the sustained note.
    if (changedPitch && hand.speed >= fastAttack) {
      note(hand, 'noteOff');
      hand.noteId = 'hand-' + ++noteSerial;
      hand.degree = nextDegree;
      hand.glide = 0;
      note(hand, 'noteOn');
    } else {
      hand.degree = nextDegree;
      hand.glide = changedPitch ? clamp(0.18 - hand.speed * 0.065, 0.05, 0.18) : 0.018;
      note(hand, 'noteMove');
    }
  }

  function sample(hand, event, rect) {
    const p = position(event, rect);
    const time = event.timeStamp;
    if (time < hand.time) return;
    const elapsed = Math.max(1, time - hand.time);
    const distance = Math.hypot((p.x - hand.x) * rect.width, (p.y - hand.y) * rect.height);
    const speed = distance * 1000 / (elapsed * Math.min(rect.width, rect.height));
    // Time-weighted smoothing gives a 60 Hz and a 120 Hz digitizer the same response.
    const weight = 1 - Math.exp(-elapsed / 26);
    hand.speed += weight * (speed - hand.speed);
    hand.velocity = clamp(0.23 + hand.speed * 0.235, 0.23, 1);
    hand.time = time;
    Object.assign(hand, p);
    if (hand.role === 'rhythm') moveRhythm(hand, time);
    else moveNote(hand, time);
  }

  function move(event) {
    const hand = active.get(event.pointerId);
    if (!hand) return;
    event.preventDefault();
    const rect = el.getBoundingClientRect();
    if (!(rect.width && rect.height)) return;
    const coalesced = event.getCoalescedEvents?.() ?? [];
    for (const point of coalesced) sample(hand, point, rect);
    const last = coalesced.at(-1);
    if (!last || last.clientX !== event.clientX || last.clientY !== event.clientY) sample(hand, event, rect);
    contact(hand, true);
  }

  function release(id) {
    const hand = active.get(id);
    if (!hand) return;
    active.delete(id);
    if (hand.role === 'melody') note(hand, 'noteOff');
    contact(hand, false);
    if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
  }

  function reset() {
    for (const id of [...active.keys()]) release(id);
    tracker.reset();
  }

  function finish(event) {
    if (!active.has(event.pointerId)) return;
    if (event.cancelable) event.preventDefault();
    release(event.pointerId);
  }

  listen(el, 'pointerdown', down, { passive: false });
  listen(el, 'pointermove', move, { passive: false });
  listen(el, 'pointerup', finish);
  listen(el, 'pointercancel', finish);
  listen(el, 'lostpointercapture', finish);
  listen(el, 'contextmenu', event => event.preventDefault());
  listen(win, 'blur', reset);
  listen(win, 'pagehide', reset);
  listen(win, 'orientationchange', reset);
  listen(doc, 'visibilitychange', () => { if (doc.hidden) reset(); });

  return {
    reset,
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      for (const detach of remove) detach();
      el.style.touchAction = previousTouchAction;
    },
  };
}
