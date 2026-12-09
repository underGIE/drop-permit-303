import test from 'node:test';
import assert from 'node:assert/strict';
import {sets, scoreStep, degreeMidi} from '../public/score.js';
import {capturePhrase, echoEvents} from '../public/echo.js';

const note = (kind,beat,midi,id='finger',more={}) =>
  ({kind,voice:'bass',id,beat,...(midi == null ? {} : {midi}),...more});

test('three authored modal sets, each with three different melodic and rhythmic openings', () => {
  const fingerprints = new Set();
  const grooves = new Set();
  for (const set of sets) {
    assert.equal(set.names.length,3);
    const scale = new Set(set.scale.map(s=>(set.root+s)%12));
    assert.equal(degreeMidi(set.id,7,'bass'),set.root+12);
    assert.equal(degreeMidi(set.id,0,'keys'),set.root+24);
    for (let variation=0; variation<3; variation++) {
      const bars=Array.from({length:128},(_,s)=>scoreStep(set.id,variation,s,.5));
      const pitched=bars.flat().filter(e=>e.voice==='bass'||e.voice==='keys');
      assert(pitched.every(e=>scale.has(e.midi%12)));
      assert(pitched.every(e=>e.dur>0 && e.vel>0 && e.vel<=1));
      assert(bars.flat().every(e=>e.kind==='hit' && (e.offset??0)<.125));
      const melody=bars.slice(0,16).map(es=>es.filter(e=>e.voice==='bass').map(e=>e.midi));
      fingerprints.add(JSON.stringify(melody));
      const bar = i => bars.slice(i*16,(i+1)*16).map(es=>es.map(e=>[e.voice,e.midi,e.tone]));
      assert.notDeepEqual(bar(0),bar(3));
      if(variation===0) grooves.add(JSON.stringify(bars.slice(0,32).map(es=>es
        .filter(e=>['kick','snare','hat','stamp'].includes(e.voice)).map(e=>[e.voice,e.vel,e.tone]))));
    }
    assert(Array.from({length:32},(_,s)=>scoreStep(set.id,-1,s,.5)).flat().every(e=>!['bass','keys'].includes(e.voice)));
  }
  assert.equal(fingerprints.size,9);
  assert.equal(grooves.size,3);
});

test('acid slides actually visit the half-step and house upper voices share Dorian degrees', () => {
  const acid = Array.from({length:64},(_,s)=>scoreStep('acid',0,s,.48)).flat();
  assert(acid.some(e=>e.fromMidi===40 && e.midi===41 && e.glide>0));
  const chord=scoreStep('house',0,2,.5).filter(e=>e.voice==='keys');
  assert.deepEqual(chord.map(e=>e.midi),[53,60,64]);
});

test('captures exact attack, pause, unquantized movement and velocity, independently of a repeated pointer id', () => {
  const history=[note('on',4.28,40,'finger',{vel:.41,tone:.25}),note('move',4.53,41,'finger',{glide:.13,tone:.73}),
    note('off',4.9),note('on',6.73,47,'finger',{vel:.83}),note('off',7.41)];
  const snapshot=JSON.stringify(history);
  const p=capturePhrase(history,8,1);
  assert.equal(p.beats,4);
  assert.deepEqual(p.events.map(e=>e.kind),['on','move','off','on','off']);
  assert.deepEqual(p.events.map(e=>+e.beat.toFixed(2)),[.28,.53,.90,2.73,3.41]);
  assert.equal(p.events[1].glide,.13);assert.equal(p.events[1].tone,.73);
  assert.notEqual(p.events[0].id,p.events[3].id);
  assert.equal(JSON.stringify(history),snapshot);
  assert.deepEqual(capturePhrase(history,8,1),p);
});

test('held notes reconstruct the last pitch/filter at the capture boundary and always release at the right edge', () => {
  const p=capturePhrase([note('on',0,38,'finger',{vel:.7}),note('move',3,41,'finger',{tone:.8}),note('off',10)],8,1);
  assert.deepEqual(p.events.map(e=>[e.kind,e.beat]),[['on',0],['off',4]]);
  assert.equal(p.events[0].midi,41);assert.equal(p.events[0].vel,.7);assert.equal(p.events[0].tone,.8);
  const border=echoEvents(p,4,4.2);
  assert.deepEqual(border.map(e=>[e.kind,e.id,e.beat]),[['off','echo:0:n0',4],['on','echo:1:n0',4]]);
  const wide=echoEvents(p,0,16.5);
  const sliced=[...echoEvents(p,0,4),...echoEvents(p,4,7),...echoEvents(p,7,16.5)];
  assert.deepEqual(wide,sliced);
});

test('empty, zero-duration, prior phrase endings and tutorial/echo sounds never replace a good phrase', () => {
  for(const h of [[],[note('off',5)],[note('on',8,40)],[note('on',2,40),note('off',4)],
    [note('on',5,40),note('off',5)],[note('on',6,40,'x',{source:'demo'})],
    [note('on',6,40,'echo:1:n0')]]) assert.equal(capturePhrase(h,8,1),null);
  const p=capturePhrase([note('on',1,43),note('off',2)],16,4);
  assert.equal(p.beats,16);
  assert.deepEqual(echoEvents(p,0,1),[]);
  assert.deepEqual(echoEvents(p,2.1,16.9),[]);
});

test('the machine response reproduces original attack rhythm and accents including a missed beat', () => {
  const p=capturePhrase([note('on',0,43,'a',{vel:.4}),note('off',.5,'','a'),
    note('on',2.75,45,'b',{vel:.76}),note('move',3,47,'b'),note('off',3.5,null,'b')],4,1);
  const response=echoEvents(p,0,8,{answer:true,setId:'breaks'});
  assert.deepEqual(response.map(e=>e.beat),[0,2.75,4,6.75]);
  assert(response[0].vel<response[1].vel);
  assert(response.every(e=>e.kind==='hit' && ['stamp','printer','snare'].includes(e.voice)));
});
