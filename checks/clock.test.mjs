import test from 'node:test';
import assert from 'node:assert/strict';
import {PerformanceDesk} from '../public/performance.js';
import {TempoTracker} from '../public/pad.js';
import {degreeMidi} from '../public/score.js';
function controlledDesk(){
  const events=[];
  const desk=new PerformanceDesk(()=>{});
  let wall=0;
  desk.sound={now:()=>wall,send:e=>events.push({...e})};
  desk.running=true;desk.variation=-1;
  function advance(seconds){
    const end=wall+seconds;
    while(wall<end){wall=Math.min(wall+.018,end);desk.pump();}
  }
  return {desk,events,advance};
}
for(const [ms,bpm] of [[600,100],[500,120],[420,143]]){
  test('four strokes drive the actual backing kick to '+bpm+' BPM',()=>{
    const {desk,events,advance}=controlledDesk();
    const track=new TempoTracker();
    for(let i=0;i<4;i++){
      const next=track.tap(desk.now*1000);
      desk.stroke(.9);if(next)desk.tempo(next);advance(ms/1000);
    }
    advance(4);
    const last=events.filter(e=>e.voice==='kick').slice(-4);
    assert.equal(last.length,4);
    for(let i=1;i<last.length;i++)assert(Math.abs(60/(last[i].t-last[i-1].t)-bpm)<=2);
    assert.equal(desk.speed,bpm);
  });
}
test('echo preserves the player’s degree and spacing when changing rooms and resting',()=>{
  const {desk,events,advance}=controlledDesk();
  advance(.2);desk.note({type:'noteOn',id:1,instrument:'bass',degree:1,tone:.8,velocity:.6});
  advance(.16);desk.note({type:'noteOff',id:1,instrument:'bass'});advance(.16);
  // A first-time player can read the directions for several bars before stamping.
  advance(5);
  assert(desk.capture(1));
  desk.chooseSet('acid');advance(3);
  assert(events.some(e=>e.kind==='on'&&e.id?.startsWith('double')&&e.midi===degreeMidi('acid',1,'bass')));
  const copy=desk.snapshotLoops();
  assert.equal(desk.capture(1),false);
  assert.deepEqual(desk.snapshotLoops(),copy);
});
