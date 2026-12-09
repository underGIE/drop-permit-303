import { clamp, hitLength } from './desk-synth.js';

const PPQ=960;
const channels={
  bass:[0,1,2,3,4,5], keys:[6,7,8,10,11,12,13,14,15],
  kick:[9],snare:[9],hat:[9],stamp:[9],printer:[9]
};
const trackNames={kick:'Kick',snare:'Snare',hat:'Hi-hats',stamp:'Office Stamp',printer:'Dot Matrix',bass:'Acid Bass',keys:'Neon Keys'};
const drumKeys={kick:36,snare:38,hat:42,stamp:76,printer:75};
const u32 = n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];
const ascii=s=>Array.from(s,c=>c.charCodeAt(0));
const byte=n=>clamp(Math.round(n),0,127);
function variable(n) {
  const bytes=[n%128]; n=Math.floor(n/128);
  while(n>0){bytes.unshift((n%128)|128);n=Math.floor(n/128);}
  return bytes;
}
function tempoMap(tempos) {
  let initial=120;
  const ordered=(tempos??[]).filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.bpm)&&p.bpm>0).slice().sort((a,b)=>a.t-b.t);
  for (const e of ordered) if(e.t<=0) initial=e.bpm;
  const points=[{t:0,bpm:clamp(initial,20,480),tick:0}];
  for (const event of ordered) {
    if (event.t<=0) continue;
    const last=points.at(-1), bpm=clamp(event.bpm,20,480);
    if(event.t===last.t){last.bpm=bpm;continue;}
    if(last.bpm!==bpm)points.push({t:event.t,bpm,tick:last.tick+(event.t-last.t)*PPQ*last.bpm/60});
  }
  return {points, tick(t) {
    let low=0,high=points.length-1;
    while(low<high){const mid=Math.ceil((low+high)/2);if(points[mid].t<=t)low=mid;else high=mid-1;}
    const p=points[low];
    return Math.max(0,Math.round(p.tick+(t-p.t)*PPQ*p.bpm/60));
  }};
}
function meta(type,bytes) {return [255,type,...variable(bytes.length),...bytes];}
function encodeTrack(name,events,end) {
  const bytes=[0,...meta(3,new TextEncoder().encode(name))];
  let last=0;
  events.sort((a,b)=>a.tick-b.tick || a.order-b.order);
  for (const e of events) {
    bytes.push(...variable(e.tick-last),...e.bytes);
    last=e.tick;
  }
  bytes.push(...variable(Math.max(0,end-last)),255,47,0);
  return new Blob([new Uint8Array([...ascii('MTrk'),...u32(bytes.length)]),new Uint8Array(bytes)]);
}
function collectNotes(take) {
  const held=new Map(),done=[];
  const events=(take.events??[]).filter(e=>channels[e.voice]&&Number.isFinite(e.t)&&e.t<=take.duration).slice().sort((a,b)=>a.t-b.t);
  function add(e) {
    const midi=byte(e.midi??drumKeys[e.voice]??(e.voice==='bass'?43:62));
    const note={voice:e.voice,t:e.t,end:take.duration,midi,vel:clamp(e.vel??.75,0,1),tone:clamp(e.tone??.53,0,1),from:e.fromMidi??midi,glide:e.glide??.012,moves:[]};
    done.push(note);
    return note;
  }
  for(const e of events) {
    const key=e.voice+':'+(e.id??'hand');
    const active=held.get(key);
    if(e.kind==='hit') add(e).end=Math.min(take.duration,e.t+hitLength(e));
    else if(e.kind==='on'){if(active)active.end=e.t;held.set(key,add(e));}
    else if(e.kind==='off'&&active){active.end=e.t;held.delete(key);}
    else if(e.kind==='move'&&active)active.moves.push(e);
  }
  return done.filter(n=>n.end>Math.max(n.t,0)&&n.vel>0);
}
function pitchSegments(note) {
  const parts=[{t:note.t,pitch:note.midi,from:note.from,span:clamp(note.glide,.003,.45),vel:note.vel}];
  for(const e of note.moves){
    const p=parts.at(-1);
    if (!Number.isFinite(e.midi)||byte(e.midi)===p.pitch) continue;
    const underway=p.from+(p.pitch-p.from)*clamp((e.t-p.t)/p.span,0,1);
    const next={t:e.t,pitch:byte(e.midi),from:e.glide===0?byte(e.midi):underway,span:clamp(e.glide??.012,.003,.45),vel:e.glide===0?clamp(e.vel??note.vel,0,1):p.vel};
    if(next.t===p.t) parts.pop();
    parts.push(next);
  }
  return parts;
}
function bendData(ch,semitones) {
  // A 24-semitone pitch-bend range is set by RPN 0 when the channel is opened.
  const bend=clamp(Math.round(8192+semitones*8192/24),0,16383);
  return [224|ch,bend&127,bend>>7];
}
function arrangeMidi(take) {
  const clock=tempoMap(take.tempos);
  const duration=Math.max(0,take.duration||0),endTick=clock.tick(duration);
  const conductor=[{tick:0,order:0,bytes:meta(88,[4,2,24,8])}];
  for(const {t,bpm} of clock.points) {
    if(t>duration) break;
    const us=Math.round(60e6/bpm);
    conductor.push({tick:clock.tick(t),order:1,bytes:meta(81,[(us>>16)&255,(us>>8)&255,us&255])});
  }
  const parts=[];
  const notes=collectNotes(take);
  for(const [voice,name] of Object.entries(trackNames)) {
    const events=[];
    const busy=new Map(),configured=new Set();
    const add=(tick,order,...bytes)=>events.push({tick,order,bytes});
    for(const note of notes.filter(n=>n.voice===voice)) {
      const start=Math.max(0,note.t),startTick=clock.tick(start);
      const channelPool=channels[voice];
      const ch=channelPool.find(c=>(busy.get(c)??-Infinity)<=start)??channelPool.reduce((a,b)=>busy.get(a)<busy.get(b)?a:b);
      busy.set(ch,note.end);
      if(ch===9) {
        add(startTick,4,153,drumKeys[voice],Math.max(1,byte(note.vel*127)));
        add(Math.max(startTick+1,clock.tick(note.end)),2,137,drumKeys[voice],0);
        continue;
      }
      if(!configured.has(ch)) {
        configured.add(ch);
        add(0,0,192|ch,voice==='bass'?38:4);
        for(const [cc,value] of [[101,0],[100,0],[6,24],[38,0],[101,127],[100,127]])add(0,0,176|ch,cc,value);
      }
      let startingTone=note.tone;
      for(const m of note.moves)if(m.t<=start&&Number.isFinite(m.tone))startingTone=m.tone;
      add(startTick,3,176|ch,74,byte(startingTone*127));
      let lastTone=byte(startingTone*127);
      for(const m of note.moves)if(m.t>start&&m.t<note.end&&Number.isFinite(m.tone)) {
        const tone=byte(m.tone*127);
        if(tone!==lastTone)add(clock.tick(m.t),3,176|ch,74,tone);
        lastTone=tone;
      }
      // Each landed pitch is an editable piano-roll note. Its first samples
      // bend up or down from the preceding pitch for the original glide.
      const parts=pitchSegments(note);
      for(let i=0;i<parts.length;i++) {
        const p=parts[i],next=parts[i+1]?.t??note.end;
        const first=Math.max(0,p.t),end=Math.min(next,note.end);
        if(end<=first)continue;
        const tick=clock.tick(first),off=clock.tick(end);
        if(off<=tick)continue;
        const offset=t=>(p.from-p.pitch)*(1-clamp((t-p.t)/p.span,0,1));
        add(tick,3,...bendData(ch,offset(first)));
        add(tick,4,144|ch,p.pitch,Math.max(1,byte(p.vel*127)));
        if(Math.abs(offset(first))>.002) {
          const glideEnd=Math.min(p.t+p.span,end);
          const count=Math.max(1,Math.ceil((glideEnd-first)*70));
          for(let j=1;j<=count;j++) {
            const at=first+(glideEnd-first)*j/count,pt=clock.tick(at);
            if(pt>tick&&pt<off)add(pt,3,...bendData(ch,offset(at)));
          }
        }
        add(off,2,128|ch,p.pitch,0);
      }
    }
    if(events.some(e=>(e.bytes[0]>>4)===9))parts.push({name,events});
  }
  return {conductor,parts,endTick};
}
function midiFile(format,tracks) {
  const header=new Uint8Array([...ascii('MThd'),0,0,0,6,0,format,0,tracks.length,PPQ>>8,PPQ&255]);
  return new Blob([header,...tracks],{type:'audio/midi'});
}
export function renderMidi(take) {
  const {conductor,parts,endTick}=arrangeMidi(take);
  // Live reads SMF text with a legacy character set. The localized performance
  // title remains in the download filename; the tempo lane has a stable ASCII name.
  const tracks=[encodeTrack('Drop Permit 303 - Tempo',conductor,endTick)];
  for(const part of parts) tracks.push(encodeTrack(part.name,part.events,endTick));
  return midiFile(1,tracks);
}
export function renderMidiParts(take) {
  const {conductor,parts,endTick}=arrangeMidi(take);
  // Each file contains its tempo map and the original leading rests in one track.
  return parts.map(part=>({
    name:part.name+'.mid',
    blob:midiFile(0,[encodeTrack(part.name,[...conductor,...part.events],endTick)])
  }));
}
