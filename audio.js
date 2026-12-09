import { createDeskSynth } from './desk-synth.js';
export { renderMidi } from './desk-midi.js';
export { renderMidiZip } from './desk-zip.js';

export class DeskAudio {
  constructor() { this.context=null; this.synth=null; this.origin=0; this.pending=null; }
  start() {
    if(this.synth && this.context?.state==='running')return Promise.resolve();
    if(this.pending){this.unlock();return this.pending;}
    const Audio=globalThis.AudioContext??globalThis.webkitAudioContext;
    if(!Audio)return Promise.reject(new Error('הדפדפן הזה אינו תומך בנגינה'));
    const ctx=this.context??new Audio({latencyHint:'interactive'});
    this.context=ctx;
    this.pending=ctx.resume().then(()=>{
      if(ctx!==this.context)return;
      if(ctx.state!=='running')throw new Error('נוגעים שוב כדי להפעיל שמע');
      if(!this.synth){this.synth=createDeskSynth(ctx);this.origin=ctx.currentTime;}
    }).catch(error=>{
      if(this.context===ctx)this.stop();
      throw error;
    }).finally(()=>{if(this.context===ctx)this.pending=null;});
    return this.pending;
  }
  unlock() {
    const ctx=this.context;
    if(ctx&&ctx.state!=='running'&&ctx.state!=='closed')ctx.resume().catch(()=>{});
  }
  now(){return this.context&&this.synth?Math.max(0,this.context.currentTime-this.origin):0;}
  send(event){
    if(!this.synth||!this.context)return;
    this.synth.send(event,Math.max(this.context.currentTime,this.origin+(Number.isFinite(event.t)?event.t:this.now())));
  }
  stop(){
    const ctx=this.context;
    this.context=null;this.synth=null;this.pending=null;
    if(ctx&&ctx.state!=='closed')ctx.close().catch(()=>{});
  }
}

function pcmWave(buffer,skip) {
  const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
  const frames=left.length-skip,bytes=frames*4;
  const head=new DataView(new ArrayBuffer(44));
  const label=(offset,s)=>{for(let i=0;i<s.length;i++)head.setUint8(offset+i,s.charCodeAt(i));};
  label(0,'RIFF');head.setUint32(4,bytes+36,true);label(8,'WAVE');label(12,'fmt ');
  head.setUint32(16,16,true);head.setUint16(20,1,true);head.setUint16(22,2,true);
  head.setUint32(24,buffer.sampleRate,true);head.setUint32(28,buffer.sampleRate*4,true);
  head.setUint16(32,4,true);head.setUint16(34,16,true);label(36,'data');head.setUint32(40,bytes,true);
  const parts=[head];const chunk=65536;
  for(let from=0;from<frames;from+=chunk) {
    const count=Math.min(chunk,frames-from),data=new DataView(new ArrayBuffer(count*4));
    for(let i=0;i<count;i++) {
      const index=skip+from+i;
      data.setInt16(i*4,Math.round(Math.max(-1,Math.min(1,left[index]))*32767),true);
      data.setInt16(i*4+2,Math.round(Math.max(-1,Math.min(1,right[index]))*32767),true);
    }
    parts.push(data);
  }
  return new Blob(parts,{type:'audio/wav'});
}

export async function renderWav(take) {
  const Offline=globalThis.OfflineAudioContext??globalThis.webkitOfflineAudioContext;
  if(!Offline)throw new Error('הדפדפן הזה אינו תומך ביצוא שמע');
  const rate=48000,preRoll=Math.max(0,take.preRoll||0),duration=Math.max(0,take.duration||0);
  const offset=Math.round(preRoll*rate);
  const ctx=new Offline(2,offset+Math.ceil((duration+1.35)*rate),rate);
  const synth=createDeskSynth(ctx);
  const events=(take.events??[]).filter(e=>Number.isFinite(e.t)&&e.t>=-preRoll-1/rate&&e.t<=duration).slice().sort((a,b)=>a.t-b.t);
  // Reconstruct the sample boundary before adding a pre-roll offset. Floating
  // cancellation near a boundary can otherwise start a bent oscillator a sample late.
  for(const event of events)synth.send(event,Math.max(0,(Math.round(event.t*rate)+offset)/rate));
  synth.releaseAll(duration+offset/rate);
  return pcmWave(await ctx.startRendering(),offset);
}
