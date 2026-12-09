import test from 'node:test';
import assert from 'node:assert/strict';
import {DeskAudio,renderMidi} from '../public/audio.js';

async function inspect(take) {
  const data=new Uint8Array(await renderMidi(take).arrayBuffer());
  const view=new DataView(data.buffer),text=new TextDecoder();
  assert.equal(text.decode(data.slice(0,4)),'MThd');
  assert.equal(view.getUint16(8),1);
  assert.equal(view.getUint16(12),960);
  const tracks={};
  let pos=14;
  function readDelta() {let n=0,b;do{b=data[pos++];n=n*128+(b&127);}while(b&128);return n;}
  for(let i=0;i<view.getUint16(10);i++) {
    assert.equal(text.decode(data.slice(pos,pos+4)),'MTrk');
    const stop=pos+8+view.getUint32(pos+4);pos+=8;
    let tick=0,name;const events=[];
    while(pos<stop){
      tick+=readDelta();const status=data[pos++];
      if(status===255) {
        const type=data[pos++],len=readDelta(),bytes=data.slice(pos,pos+len);pos+=len;
        if(type===3)name=text.decode(bytes);
        events.push({tick,type:'meta'+type,bytes:[...bytes]});
      }else{
        const opcode=status>>4;
        const len=[12,13].includes(opcode)?1:2,bytes=data.slice(pos,pos+len);pos+=len;
        events.push({tick,type:opcode,ch:status&15,bytes:[...bytes]});
      }
    }
    assert.equal(pos,stop);
    tracks[name]=events;
  }
  assert.equal(pos,data.length);
  return tracks;
}
const take=(events,other={})=>({title:'Test take',duration:3,tempos:[{t:0,bpm:120}],events,...other});
test('SMF1 exports the played tempo changes, notes, drums, independent pitch bend and CC74',async()=>{
  const tracks=await inspect(take([
    {t:0,kind:'on',voice:'bass',id:'x',midi:40,vel:.75,tone:.2},
    {t:.5,kind:'move',voice:'bass',id:'x',midi:41,tone:.8,glide:.12},
    {t:.5,kind:'hit',voice:'bass',midi:47,vel:.5,dur:.6},
    {t:1,kind:'hit',voice:'kick',vel:.88},
    {t:1.15,kind:'hit',voice:'printer',vel:.7},
    {t:2,kind:'off',voice:'bass',id:'x'}
  ],{title:'הסט שלי',tempos:[{t:0,bpm:120},{t:1,bpm:100}]}));
  const tempos=tracks['Drop Permit 303 - Tempo'].filter(e=>e.type==='meta81');
  assert.deepEqual(tempos.map(e=>[e.tick,e.bytes[0]*65536+e.bytes[1]*256+e.bytes[2]]),[[0,500000],[1920,600000]]);
  assert.equal(tracks.Kick.find(e=>e.type===9).ch,9);
  assert.equal(tracks['Dot Matrix'].find(e=>e.type===9).bytes[0],75);
  const bass=tracks['Acid Bass'];
  assert.deepEqual(bass.filter(e=>e.type===9).map(e=>[e.tick,e.bytes[0]]),[[0,40],[960,41],[960,47]]);
  assert.notEqual(bass.filter(e=>e.type===9)[1].ch,bass.filter(e=>e.type===9)[2].ch);
  assert.equal(bass.filter(e=>e.type===8).at(-1).tick,3520);
  const glide=bass.filter(e=>e.type===14&&e.tick>=960&&e.tick<1280&&e.ch===0);
  assert(glide.length>=5);
  assert(glide[0].bytes[1]<64);
  assert.deepEqual(glide.at(-1).bytes,[0,64]);
  assert(bass.some(e=>e.type===11&&e.bytes[0]===74&&e.bytes[1]===102));
});
test('a held pre-roll note is playable at zero and finished or silent pre-roll never appears',async()=>{
  const tracks=await inspect(take([
    {t:-1.5,kind:'hit',voice:'snare',vel:1},
    {t:-1.1,kind:'on',voice:'keys',id:'hand',midi:64,tone:.4},
    {t:-.25,kind:'move',voice:'keys',id:'hand',midi:67,tone:.72,glide:.13},
    {t:.38,kind:'off',voice:'keys',id:'hand'},
    {t:.39,kind:'hit',voice:'kick',vel:0}
  ],{preRoll:2,tempos:[{t:-2,bpm:100}]}));
  assert.equal(tracks.Snare,undefined);assert.equal(tracks.Kick,undefined);
  const keys=tracks['Neon Keys'];
  assert.deepEqual(keys.filter(e=>e.type===9).map(e=>[e.tick,e.bytes[0]]),[[0,67]]);
  assert.equal(keys.find(e=>e.type===8).tick,608);
});
test('pending Safari unlock reuses its context, stopping it cannot revive disposed audio',async t=>{
  const contexts=[];
  class Suspended {
    constructor(){this.state='suspended';this.waiters=[];contexts.push(this);}
    resume(){return new Promise(resolve=>this.waiters.push(resolve));}
    close(){this.state='closed';this.waiters.forEach(r=>r());return Promise.resolve();}
  }
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'AudioContext');
  Object.defineProperty(globalThis,'AudioContext',{configurable:true,value:Suspended});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'AudioContext',descriptor);else delete globalThis.AudioContext;});
  const desk=new DeskAudio();
  const pending=desk.start();desk.unlock();assert.equal(contexts.length,1);assert.equal(contexts[0].waiters.length,2);
  desk.stop();await pending;assert.equal(desk.now(),0);
  assert(!desk.synth);assert.equal(contexts[0].state,'closed');
});
