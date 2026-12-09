import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPad, TempoTracker } from '../public/pad.js';

const rect = { left: 12, top: 28, width: 360, height: 200 };

function trace() {
  const el = new EventTarget();
  const win = new EventTarget();
  const doc = new EventTarget();
  const captured = new Set();
  const events = [];
  doc.defaultView = win;
  el.ownerDocument = doc;
  el.getBoundingClientRect = () => rect;
  el.style = { touchAction: 'auto' };
  el.setPointerCapture = id => captured.add(id);
  el.releasePointerCapture = id => captured.delete(id);
  el.hasPointerCapture = id => captured.has(id);
  const config = { mirror: false, instrument: 'bass' };
  const api = mountPad(el, {
    onGesture: e => events.push(e),
    mirrored: () => config.mirror,
    instrument: () => config.instrument,
  });
  function point(x, y, time) {
    return { clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y, timeStamp: time };
  }
  function send(type, id, x, y, time, samples = []) {
    const e = new Event(type, { cancelable: true });
    Object.defineProperties(e, Object.fromEntries(Object.entries({
      ...point(x, y, time), pointerId: id, button: 0,
      getCoalescedEvents: () => samples.map(([a,b,t]) => point(a,b,t)),
    }).map(([key, value]) => [key, { value }])));
    el.dispatchEvent(e);
  }
  return { api, el, doc, win, send, events, captured, config, of: type => events.filter(e => e.type === type) };
}

test('four strokes determine musical time from their three intervals, within the live range', () => {
  for (const [period, expected] of [[600,100],[500,120],[420,143],[310,150],[840,96]]) {
    const clock = new TempoTracker();
    const got = [0,1,2,3].map(beat => clock.tap(beat * period));
    assert.deepEqual(got,[null,null,null,expected]);
    clock.reset();
    assert.equal(clock.tap(5000),null);
  }
});

test('a bounce, missed beat, stale pointer stream or long hold does not move a steady clock', () => {
  const clock = new TempoTracker();
  for (const time of [0,500,1000]) clock.tap(time);
  assert.equal(clock.tap(1500),120);
  assert.equal(clock.tap(1600),null);
  assert.equal(clock.tap(1450),null);
  assert.equal(clock.tap(2000),120);
  assert.equal(clock.tap(3000),null);
  assert.equal(clock.tap(3500),null);
  assert.equal(clock.tap(4000),null);
  assert.equal(clock.tap(4500),120);
  assert.equal(clock.tap(7000),null);
  assert.equal(clock.tap(NaN),null);
});

test('real downstrokes require an upstroke before rearming; speed and period stay independent', () => {
  function conduct(downMs) {
    const p = trace();
    p.send('pointerdown',1,.22,.5,0);
    for (let beat=1;beat<=5;beat++) {
      const target=beat*500;
      p.send('pointermove',1,.22,.12,target-downMs-50);
      for (let i=0;i<=4;i++) p.send('pointermove',1,.22,.12+.23*i/4,target-downMs+downMs*i/4);
      // More travel close to the foot cannot retrigger another hit.
      p.send('pointermove',1,.22,.68,target+55);
    }
    p.send('pointerup',1,.22,.68,2580);
    return p;
  }
  const slow = conduct(260);
  const rapid = conduct(42);
  for (const p of [slow,rapid]) {
    assert.equal(p.of('stroke').length,6);
    assert.equal(p.of('tempo').at(-1).bpm,120);
  }
  assert(rapid.of('stroke').at(-1).velocity > slow.of('stroke').at(-1).velocity + .35);
});

test('two fingers stay independent through crossing, changed preferences, release and lost capture', () => {
  const p = trace();
  p.send('pointerdown',7,.76,.64,0);
  p.send('pointerdown',3,.26,.52,20);
  p.config.mirror = true;
  p.config.instrument = 'keys';
  p.send('pointermove',7,.25,.32,800);
  p.send('pointermove',3,.85,.46,801);
  assert.equal(p.of('noteMove').at(-1).instrument,'bass');
  assert(p.of('contact').some(e=>e.role==='melody' && e.x<.3));
  assert(p.of('contact').some(e=>e.role==='rhythm' && e.x>.8));
  p.send('lostpointercapture',3,.85,.46,850);
  assert.equal(p.of('noteOff').length,0);
  p.send('pointercancel',7,.25,.32,910);
  p.send('lostpointercapture',7,.25,.32,920);
  assert.equal(p.of('noteOff').length,1);
  assert.equal(p.of('noteOn')[0].id,p.of('noteOff')[0].id);
  assert.equal(p.captured.size,0);
  p.send('pointerdown',8,.25,.49,1100);
  assert.equal(p.of('noteOn').at(-1).instrument,'keys');
});

test('a first sharp pull accents its touch-down without introducing a second beat', () => {
  const p = trace();
  for (let beat=0;beat<4;beat++) {
    const at=beat*500;
    p.send('pointerdown',1,.23,.18,at);
    p.send('pointermove',1,.23,.28,at+24);
    p.send('pointermove',1,.23,.57,at+55);
    p.send('pointerup',1,.23,.57,at+80);
  }
  assert.equal(p.of('accent').length,4);
  assert(p.of('accent').every(e=>e.velocity>.65 && Math.abs(e.x-.23)<1e-6));
  assert.equal(p.of('stroke').length,4);
  assert.deepEqual(p.of('tempo'),[{type:'tempo',bpm:120}]);
  const slow=trace();
  slow.send('pointerdown',1,.23,.18,0);
  slow.send('pointermove',1,.23,.41,205);
  assert.equal(slow.of('accent').length,0);
});

test('same melodic path at two speeds produces actual glides vs retriggers; raising a held key changes only tone', () => {
  function sweep(duration) {
    const p=trace();
    p.send('pointerdown',6,.55,.8,0);
    for (let i=1;i<=24;i++) p.send('pointermove',6,.55+.39*i/24,.8,i*duration/24);
    p.send('pointerup',6,.94,.8,duration+30);
    return p;
  }
  const slow=sweep(1200), quick=sweep(180);
  assert.equal(slow.of('noteOn').length,1);
  assert(slow.of('noteMove').filter(e=>e.glide>.045).length>=5);
  assert(quick.of('noteOn').length>=6);
  assert.equal(quick.of('noteOn').length,quick.of('noteOff').length);
  assert.equal(new Set(quick.of('noteOn').map(e=>e.id)).size,quick.of('noteOn').length);
  const p=trace();
  p.send('pointerdown',1,.73,.85,0);
  p.send('pointermove',1,.73,.15,380);
  assert.equal(p.of('noteOn').length,1);
  assert(p.of('noteMove')[0].tone>.8);
  assert.equal(p.of('noteMove')[0].degree,p.of('noteOn')[0].degree);
});

test('accidental extra touches are ignored, page interruption clears held voices, dispose removes handlers', () => {
  const p=trace();
  p.send('pointerdown',5,.65,.75,0);
  p.send('pointerdown',6,.77,.75,20);
  p.send('pointerdown',7,.2,.75,40);
  p.send('pointerdown',8,.12,.75,60);
  assert.equal(p.of('contact').length,2);
  assert.equal(p.captured.size,2);
  p.doc.hidden=true;
  p.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(p.captured.size,0);
  assert.equal(p.of('noteOff').length,1);
  const count=p.events.length;
  p.api.dispose();
  p.send('pointerdown',6,.6,.5,80);
  assert.equal(p.events.length,count);
  assert.equal(p.el.style.touchAction,'auto');
});

test('coalesced samples preserve the same filter and articulation as separate pointer frames', () => {
  const points = [[.62,.52,75],[.7,.52,150],[.78,.39,240],[.84,.39,310]];
  const p=trace(), q=trace();
  p.send('pointerdown',3,.55,.65,0);
  q.send('pointerdown',3,.55,.65,0);
  for (const [x,y,t] of points) p.send('pointermove',3,x,y,t);
  q.send('pointermove',3,.84,.39,310,points);
  assert.deepEqual(p.events.filter(e=>e.type!=='contact'),q.events.filter(e=>e.type!=='contact'));
});
