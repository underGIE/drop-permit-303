import test from 'node:test';
import assert from 'node:assert/strict';
import {DeskAudio,renderMidi,renderMidiZip} from '../public/audio.js';
import {renderMidiParts} from '../public/desk-midi.js';

async function inspect(take, blob=renderMidi(take), format=1) {
  const data=new Uint8Array(await blob.arrayBuffer());
  const view=new DataView(data.buffer),text=new TextDecoder();
  assert.equal(text.decode(data.slice(0,4)),'MThd');
  assert.equal(view.getUint16(8),format);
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

test('individual SMF0s preserve every SMF1 note, controller, original offset, tempo and ending',async()=>{
  const fixture=take([
    {t:.3,kind:'hit',voice:'kick',vel:.8},
    {t:.5,kind:'on',voice:'bass',id:'hand',midi:40,tone:.19},
    {t:1.3,kind:'move',voice:'bass',id:'hand',midi:47,glide:.2,tone:.82},
    {t:1.55,kind:'hit',voice:'keys',midi:64,dur:.4,vel:.74},
    {t:2.1,kind:'off',voice:'bass',id:'hand'}
  ],{tempos:[{t:0,bpm:116},{t:1,bpm:139}]});
  const tracks=await inspect(fixture);
  const parts=renderMidiParts(fixture);
  assert.deepEqual(parts.map(p=>p.name),['Kick.mid','Acid Bass.mid','Neon Keys.mid']);
  const tempoTrack=tracks['Drop Permit 303 - Tempo'];
  for(const part of parts){
    const name=part.name.slice(0,-4);
    const single=await inspect(fixture,part.blob,0);
    assert.deepEqual(Object.keys(single),[name]);
    const expected=tracks[name],actual=single[name];
    assert.deepEqual(actual.filter(e=>typeof e.type==='number'),expected.filter(e=>typeof e.type==='number'));
    assert.deepEqual(actual.filter(e=>e.type==='meta81'),tempoTrack.filter(e=>e.type==='meta81'));
    assert.deepEqual(actual.at(-1),tempoTrack.at(-1));
    assert(actual.find(e=>e.type===9).tick>0);
  }
  const payload=new Uint8Array(await (await renderMidiZip(fixture)).arrayBuffer());
  const view=new DataView(payload.buffer);
  const end=payload.length-22;
  assert.equal(view.getUint32(end,true),0x06054b50);
  assert.equal(view.getUint16(end+10,true),parts.length);
  let central=view.getUint32(end+16,true);
  for(const part of parts){
    assert.equal(view.getUint32(central,true),0x02014b50);
    const nameLength=view.getUint16(central+28,true),start=view.getUint32(central+42,true);
    const bytes=view.getUint32(central+24,true),crc=view.getUint32(central+16,true);
    const name=new TextDecoder().decode(payload.subarray(central+46,central+46+nameLength));
    assert.equal(name,part.name);assert.equal(bytes,part.blob.size);
    assert.equal(view.getUint32(start,true),0x04034b50);
    assert.equal(view.getUint32(start+14,true),crc);
    const item=payload.subarray(start+30+nameLength,start+30+nameLength+bytes);
    assert.deepEqual(item,new Uint8Array(await part.blob.arrayBuffer()));
    // Independent bit-at-a-time CRC oracle for the table-based archive writer.
    let check=0xffffffff;
    for(const b of item){check^=b;for(let i=0;i<8;i++)check=(check>>>1)^(check&1?0xedb88320:0);}
    assert.equal((check^0xffffffff)>>>0,crc);
    central+=46+nameLength;
  }
  assert.equal(central,end);
  assert.deepEqual(renderMidiParts(take([])),[]);
  assert.equal((await renderMidiZip(take([]))).size,22);
});
