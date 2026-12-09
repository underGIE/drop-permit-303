// The same voice graph is used by the live desk and by the offline master.
export const clamp = (x, low, high) => Math.max(low, Math.min(high, x));
const frequency = midi => 440 * 2 ** ((midi - 69) / 12);
const instruments = new Set(['bass', 'keys']);
const floor = 0.0001;

export function hitLength(event) {
  const defaults = { kick:.32, snare:.18, hat:.085, stamp:.10, printer:.105, bass:.19, keys:.22 };
  return clamp(Number.isFinite(event.dur) ? event.dur : defaults[event.voice] || .12, .009, 30);
}

function gain(ctx, destination, level) {
  const node = ctx.createGain();
  node.gain.value = level;
  node.connect(destination);
  return node;
}
function panner(ctx, destination, pan) {
  const node = ctx.createStereoPanner();
  node.pan.value = pan;
  node.connect(destination);
  return node;
}
function filter(ctx, destination, type, hz, q) {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  node.connect(destination);
  return node;
}
function noiseBuffer(ctx) {
  const size = Math.ceil(.6 * ctx.sampleRate);
  const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x303;
  for (let i=0; i<size; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    data[i] = seed / 2147483648 - 1;
  }
  return buffer;
}
function makeGraph(ctx) {
  const master = ctx.createDynamicsCompressor();
  master.threshold.value = -13;
  master.ratio.value = 4;
  master.knee.value = 9;
  master.attack.value = .003;
  master.release.value = .10;
  master.connect(ctx.destination);
  const mix = filter(ctx, master, 'highpass', 23, .6);
  const room = gain(ctx, mix, .28);
  for (const [time, pan] of [[.147,-.62],[.222,.63]]) {
    const delay = ctx.createDelay(.5);
    delay.delayTime.value = time;
    const dark = filter(ctx, panner(ctx, mix, pan), 'lowpass', 1870, .6);
    delay.connect(dark);
    room.connect(delay);
    const feedback = gain(ctx, delay, .22);
    dark.connect(feedback);
  }
  // Drum transients stay dry in front. The keys and metal return across the room.
  const levels = {kick:[.85,0,0],snare:[.69,-.05,.21],hat:[.54,.24,.1],stamp:[.7,-.22,.12],
    printer:[.67,.32,.23],bass:[.76,-.02,.05],keys:[.74,-.05,.46]};
  const buses = {};
  for (const [voice,[level,pan,send]] of Object.entries(levels)) {
    const strip = gain(ctx, panner(ctx,mix,pan),level);
    strip.connect(gain(ctx,room,send));
    buses[voice] = strip;
  }
  return {ctx, buses, noise:noiseBuffer(ctx)};
}
function pulseEnv(ctx, target, t, duration, peak, attack=.002) {
  const env = gain(ctx,target,0);
  env.gain.setValueAtTime(floor,t);
  env.gain.exponentialRampToValueAtTime(Math.max(floor,peak),t+Math.min(attack,duration*.25));
  env.gain.exponentialRampToValueAtTime(floor,t+duration);
  return env;
}
function drumOsc(graph, out, type, t, duration, hz, endHz, peak) {
  const env = pulseEnv(graph.ctx,out,t,duration,peak);
  const osc = graph.ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(hz,t);
  if (endHz!==hz) osc.frequency.exponentialRampToValueAtTime(endHz,t+duration*.66);
  osc.connect(env);
  osc.onended = () => { osc.disconnect(); env.disconnect(); };
  osc.start(t);
  osc.stop(t+duration+.002);
}
function burst(graph,out,t,duration,level,filterType,hz,q) {
  const ctx = graph.ctx;
  const env = pulseEnv(ctx,out,t,duration,level);
  const tone = filter(ctx,env,filterType,hz,q);
  const source = ctx.createBufferSource();
  source.buffer = graph.noise;
  source.loop = true;
  source.connect(tone);
  source.onended = () => { source.disconnect(); tone.disconnect(); env.disconnect(); };
  source.start(t);
  source.stop(t+duration+.002);
}
function drum(graph,e,t) {
  const level = clamp(e.vel ?? .75,0,1);
  if (!level) return;
  const bus = graph.buses[e.voice], dur = hitLength(e);
  switch (e.voice) {
    case 'kick':
      drumOsc(graph,bus,'sine',t,dur,128+level*62,43,level*.91);
      drumOsc(graph,bus,'triangle',t,.048,238,86,level*.25);
      burst(graph,bus,t,.009,level*.14,'bandpass',1850,.85);
      break;
    case 'snare':
      drumOsc(graph,bus,'triangle',t,dur*.72,212,139,level*.44);
      burst(graph,bus,t,dur,level*.79,'highpass',1550,.72);
      break;
    case 'hat':
      burst(graph,bus,t,dur,level*.6,'highpass',6100,.81);
      drumOsc(graph,bus,'square',t,Math.min(dur,.047),3981,3968,level*.058);
      break;
    case 'stamp':
      drumOsc(graph,bus,'triangle',t,dur,393,154,level*.77);
      burst(graph,bus,t,.042,level*.67,'bandpass',1320,1.35);
      drumOsc(graph,bus,'sine',t+.009,.056,820,567,level*.2);
      break;
    case 'printer':
      for (let i=0;i<3;i++) {
        const start=t+i*.011;
        drumOsc(graph,bus,'square',start,dur*.42,1240+i*164,703+i*128,level*(.19-i*.026));
        burst(graph,bus,start,dur*.31,level*.32,'bandpass',2880+i*230,1.7);
      }
      break;
  }
}
// Moving an in-flight glide starts at its instantaneous frequency. WebKit does
// not consistently implement AudioParam.cancelAndHoldAtTime on every parameter.
function pitchAt(curve,t) {
  if (t>=curve.end || curve.end<=curve.start) return curve.to;
  const progress=clamp((t-curve.start)/(curve.end-curve.start),0,1);
  return curve.from + (curve.to-curve.from)*progress;
}
function cutoff(voice,tone) {
  return voice==='bass' ? 120 * 18 ** tone : 480 * 12 ** tone;
}
function melodicVoice(graph,e,t) {
  const ctx=graph.ctx, voice=e.voice, bass=voice==='bass';
  const midi=clamp(e.midi??(bass?43:62),0,127);
  const from=clamp(e.fromMidi??midi,0,127);
  const velocity=clamp(e.vel??.74,0,1), tone=clamp(e.tone??.53,0,1);
  const output=graph.buses[voice];
  const gate=gain(ctx,output,1);
  const body=gain(ctx,gate,0);
  const lp=filter(ctx,body,'lowpass',cutoff(voice,tone),bass ? 4.5+velocity*3.6 : .75);
  const peak=(bass?.52:.48)*velocity;
  body.gain.setValueAtTime(floor,t);
  body.gain.linearRampToValueAtTime(Math.max(floor,peak),t+(bass?.007:.013));
  body.gain.setTargetAtTime(Math.max(floor,peak*(bass?.69:.55)),t+.027,bass?.16:.28);
  lp.detune.setValueAtTime((bass?1100:560)+velocity*(bass?1550:700),t);
  lp.detune.setTargetAtTime(0,t+.009,bass?.095:.19);
  const partials=[];
  const graphNodes=[gate,body,lp];
  function partial(type,ratio,amp,detune=0,pan=0,attackOnly=false) {
    const place=pan ? panner(ctx,lp,pan) : lp;
    if (pan) graphNodes.push(place);
    const mix=gain(ctx,place,amp);
    graphNodes.push(mix);
    if(attackOnly) mix.gain.setTargetAtTime(0,t+.016,.067);
    const osc=ctx.createOscillator();
    osc.type=type;
    osc.detune.value=detune;
    osc.frequency.setValueAtTime(frequency(from)*ratio,t);
    osc.connect(mix);
    osc.start(t);
    partials.push({osc,ratio});
  }
  if (bass) {
    partial('sawtooth',1,.63);
    partial('square',1,.13,2);
    partial('sine',1,.52);
    partial('triangle',2,.12);
  } else {
    partial('triangle',1,.70,-2.9,-.55);
    partial('sine',1,.53,3.2,.56);
    partial('sine',2,.27,2,.20);
    partial('sine',3,.24,-1,-.28,true);
    partial('sine',5,.16,4,.55,true);
  }
  let curve={from,to:from,start:t,end:t};
  let stopped=false;
  const handle = {
    pitch:midi,
    move(next,at) {
      const pitch=clamp(next.midi??handle.pitch,0,127);
      // Ignore duplicate positions so frequent filter-only updates don't delay
      // an already-running glide towards the same note.
      if (pitch!==curve.to) {
        const current=pitchAt(curve,at);
        const span=clamp(next.glide??.012,.003,.45);
        for (const {osc,ratio} of partials) {
          const f=osc.frequency;
          f.cancelScheduledValues(at);
          f.setValueAtTime(frequency(current)*ratio,at);
          f.exponentialRampToValueAtTime(frequency(pitch)*ratio,at+span);
        }
        curve={from:current,to:pitch,start:at,end:at+span};
      }
      if (Number.isFinite(next.tone)) lp.frequency.setTargetAtTime(cutoff(voice,clamp(next.tone,0,1)),at,.012);
      handle.pitch=pitch;
    },
    release(at) {
      if (stopped) return;
      stopped=true;
      const tail=bass?.075:.22;
      gate.gain.setValueAtTime(1,at);
      gate.gain.exponentialRampToValueAtTime(floor,at+tail);
      let remaining=partials.length;
      for (const {osc} of partials) {
        osc.onended=()=>{osc.disconnect(); if (--remaining===0) graphNodes.forEach(n=>n.disconnect());};
        osc.stop(at+tail+.005);
      }
    }
  };
  if(from!==midi) handle.move(e,t);
  return handle;
}
export function createDeskSynth(ctx) {
  const graph=makeGraph(ctx), held=new Map();
  const key=e=>e.voice+':'+(e.id??'hand');
  return {
    send(e,t) {
      if (!graph.buses[e.voice]) return;
      if (e.kind==='hit') {
        if (instruments.has(e.voice)) melodicVoice(graph,e,t).release(t+hitLength(e));
        else drum(graph,e,t);
        return;
      }
      if (!instruments.has(e.voice)) return;
      const id=key(e), active=held.get(id);
      if (e.kind==='on' || (e.kind==='move' && active && e.glide===0 && Number.isFinite(e.midi) && e.midi!==active.pitch)) {
        active?.release(t);
        held.set(id,melodicVoice(graph,e,t));
      } else if(e.kind==='move' && active) active.move(e,t);
      else if(e.kind==='off' && active) { active.release(t); held.delete(id); }
    },
    releaseAll(t) { for (const heldVoice of held.values()) heldVoice.release(t); held.clear(); }
  };
}
