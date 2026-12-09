import {DeskAudio} from './audio.js';
import {sets, scoreStep, degreeMidi} from './score.js';
import {capturePhrase, echoEvents} from './echo.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const clone = value => structuredClone(value);

export class PerformanceDesk {
  constructor(feedback) {
    this.feedback = feedback;
    this.sound = new DeskAudio();
    this.set = sets[0];
    this.variation = 0;
    this.speed = this.set.tempo;
    this.layers = [];
    this.serial = 0;
    this.revision = 0;
    this.running = false;
    this.starting = false;
    this.resetClock();
  }
  resetClock() {
    this.step = 0;
    this.next = .065;
    this.ramp = null;
    this.history = [];
    this.heldNotes = new Set();
    this.lastRelease = null;
    this.capturedEvents = 0;
    this.journal = [];
    this.beforeJournal = new Map();
    this.clock = [{t:0,beat:0,bpm:this.speed}];
    this.visual = [];
    this.dropState = 'open';
    this.pendingReturn = false;
    this.solo = false;
    this.quietUntil = -1;
    this.recordAt = null;
    this.layers.forEach(layer => {layer.origin = 0;});
  }
  get now() { return this.running ? this.sound.now() : 0; }
  pointAt(t) {
    let i = this.clock.length-1;
    while(i>0 && this.clock[i].t>t) i--;
    return this.clock[i];
  }
  beatAt(t) {
    const point=this.pointAt(t);
    return point.beat + (t-point.t)*point.bpm/60;
  }
  async start() {
    if(this.running) return true;
    if(this.starting) { this.sound.unlock(); return this.pending; }
    const token=++this.revision;
    this.starting=true;
    this.resetClock();
    this.pending=this.sound.start().then(()=>{
      if(token!==this.revision) return false;
      this.running=true; this.starting=false;
      this.pump();
      this.timer=setInterval(()=>this.pump(),18);
      return true;
    }).catch(error=>{
      if(token===this.revision) this.starting=false;
      throw error;
    });
    return this.pending;
  }
  stop() {
    this.revision++;
    this.running=false;this.starting=false;
    clearInterval(this.timer);
    this.sound.stop();
    this.visual=[];this.dropState='open';
  }
  tempo(bpm) {
    const target=clamp(Math.round(bpm),96,150);
    if(!this.running) {this.speed=target;return;}
    if(this.ramp?.target===target || (!this.ramp && this.speed===target)) return;
    this.ramp={source:this.speed,target,start:this.step};
  }
  chooseSet(id) {
    const selected=sets.find(s=>s.id===id);
    if(!selected) return;
    this.set=selected;this.variation=0;
    this.tempo(selected.tempo);
  }
  emit(event,{track=true,origin='band'}={}) {
    this.sound.send(event);
    if(track) this.journal.push(event);
    if(origin==='echo' || (event.kind!=='off' && event.kind!=='move')){
      this.visual.push({t:event.t,event,origin});
    }
  }
  pump() {
    if(!this.running) return;
    const now=this.now;
    if(this.next<now-.2) this.next=now+.015;
    while(this.next<now+.070) {
      const beat=this.step/4;
      if(this.ramp) {
        const frac=clamp((this.step-this.ramp.start+1)/16,0,1);
        this.speed=this.ramp.source+(this.ramp.target-this.ramp.source)*frac;
        if(frac===1) this.ramp=null;
      }
      const prev=this.pointAt(this.next);
      if(!this.step || prev.bpm!==this.speed || Math.abs(this.beatAt(this.next)-beat)>.008){
        this.clock.push({t:this.next,beat,bpm:this.speed});
      }
      const sec=60/this.speed;
      if(this.pendingReturn && this.step%4===0) {
        this.pendingReturn=false;this.dropState='open';
        this.visual.push({t:this.next,action:'drop'});
        this.emit({kind:'hit',t:this.next,voice:'stamp',vel:.95,dur:.15});
      }
      if(!this.solo && beat>=this.quietUntil){
        for(const event of scoreStep(this.set.id,this.variation,this.step,sec)) {
          if(this.dropState==='break' && ['kick','snare','hat','stamp','printer'].includes(event.voice)) continue;
          const {offset=0,...sound}=event;
          this.emit({...sound,t:this.next+offset});
        }
      }
      for(const layer of this.layers) {
        if(beat<layer.origin) continue;
        const start=beat-layer.origin;
        const schedule=(answer)=>{
          for(const event of echoEvents(layer.phrase,start,start+.25,{answer,setId:this.set.id})){
            const {beat:at,...sound}=event;
            if(sound.id) sound.id=layer.id+':'+sound.id;
            if(Number.isInteger(sound.degree) && (sound.voice==='bass'||sound.voice==='keys')) {
              sound.midi=degreeMidi(this.set.id,sound.degree,sound.voice);
            }
            this.emit({...sound,t:this.next+(at-start)*sec},{origin:'echo'});
          }
        };
        schedule(false);
        if(this.answer && !this.solo && beat>=this.quietUntil) schedule(true);
      }
      if(this.step%4===0) this.visual.push({t:this.next,action:'beat',beat:Math.floor(beat)%4,bpm:this.speed});
      this.step++;this.next+=sec/4;
    }
    const due=this.visual.filter(v=>v.t<=now).sort((a,b)=>a.t-b.t);
    this.visual=this.visual.filter(v=>v.t>now);
    due.forEach(v=>this.feedback(v));
    if(this.recordAt!==null && now-this.recordAt>=180) this.feedback({action:'limit'});
    if(this.step%16===0 && this.recordAt===null && this.journal.length>1200){
      const cutoff=now-8;
      for(const e of this.journal.filter(e=>e.t<cutoff).sort((a,b)=>a.t-b.t)) trackHeld(this.beforeJournal,e);
      this.journal=this.journal.filter(e=>e.t>=cutoff);
    }
  }
  stroke(velocity=.7) {
    if(!this.running) return;
    const t=this.now;
    this.emit({t,kind:'hit',voice:'stamp',vel:clamp(.16+.82*velocity,0,1),dur:.08},{origin:'hand'});
    if(this.dropState==='break') this.pendingReturn=true;
  }
  accent(velocity){
    if(this.running)this.emit({t:this.now,kind:'hit',voice:'snare',vel:.30+.40*velocity,tone:.75,dur:.065},{origin:'hand'});
  }
  note(g) {
    if(!this.running) return;
    const t=this.now, beat=this.beatAt(t);
    const kind={noteOn:'on',noteMove:'move',noteOff:'off'}[g.type];
    if(!kind) return;
    const event={kind,id:'hand:'+g.id,voice:g.instrument||'bass',t};
    if(kind!=='off') Object.assign(event,{midi:degreeMidi(this.set.id,g.degree,g.instrument),vel:clamp(.3+.68*(g.velocity??.65),.3,1),tone:g.tone??.55,glide:g.glide??0});
    if(kind==='on') this.heldNotes.add(event.id);
    if(kind==='off') {
      this.heldNotes.delete(event.id);
      if(this.heldNotes.size===0) this.lastRelease=beat;
    }
    this.emit(event,{origin:'hand'});
    this.history.push({...event,beat,x:g.x,y:g.y,degree:g.degree});
  }
  capture(bars) {
    if(!this.running || (!this.heldNotes.size && this.capturedEvents===this.history.length)) return false;
    // Finger-up freezes the gesture. Reading the stamp or using VoiceOver can
    // take longer than the bar itself; that wait isn't an authored rest.
    const nowBeat=this.beatAt(this.now);
    const end=this.heldNotes.size || this.lastRelease===null ? nowBeat : Math.min(nowBeat,this.lastRelease+.125);
    const phrase=capturePhrase(this.history,end,bars);
    if(!phrase) return false;
    this.capturedEvents=this.history.length;
    const origin=Math.ceil(this.step/4);
    this.layers.push({id:'double'+(++this.serial),origin,phrase});
    this.quietUntil=origin+4;
    return true;
  }
  undo() {
    const removed=this.layers.pop();
    if(removed) this.capturedEvents=0;
    if(removed && this.running) {
      const prefix=removed.id+':';
      const relevant=this.journal.filter(e=>e.id?.startsWith(prefix));
      const held=new Map();
      for(const [id,e] of this.beforeJournal) if(id.startsWith(prefix)) held.set(id,e);
      relevant.sort((a,b)=>a.t-b.t).forEach(e=>trackHeld(held,e));
      const t=Math.max(this.now,...relevant.slice(-1).map(e=>e.t))+.001;
      for(const e of held.values()) this.emit({t,kind:'off',voice:e.voice,id:e.id});
    }
    if(!this.layers.length) this.solo=false;
  }
  armDrop() {
    if(!this.running) return;
    if(this.dropState==='break') this.pendingReturn=true;
    else {this.dropState='break';this.pendingReturn=false;}
  }
  startRecording() {
    if(this.running && this.recordAt===null) this.recordAt=this.now;
  }
  finishRecording() {
    if(this.recordAt===null) return null;
    const start=this.recordAt,end=this.now;
    this.recordAt=null;
    const head=Math.max(0,start-3), held=new Map(this.beforeJournal);
    const sorted=[...this.journal].sort((a,b)=>a.t-b.t);
    for(const e of sorted) {if(e.t>=head)break;trackHeld(held,e);}
    const events=[...held.values()].map(e=>({...e,kind:'on',t:head-start}));
    for(const e of sorted) if(e.t>=head&&e.t<end) events.push({...e,t:e.t-start});
    const tempos=[{t:0,bpm:this.pointAt(start).bpm},...this.clock.filter(p=>p.t>start&&p.t<end).map(p=>({t:p.t-start,bpm:p.bpm}))];
    return {version:1,title:'',setId:this.set.id,duration:Math.max(.01,end-start),preRoll:start-head,events,tempos};
  }
  snapshotLoops(){return this.layers.map(l=>clone(l.phrase));}
  loadLoops(phrases) {
    while(this.layers.length) this.undo();
    this.layers=phrases.map(phrase=>({id:'double'+(++this.serial),origin:this.running?Math.ceil(this.step/4):0,phrase:clone(phrase)}));
  }
}
function trackHeld(map,event){
  if(!event.id) return;
  if(event.kind==='on') map.set(event.id,event);
  else if(event.kind==='move'&&map.has(event.id)) map.set(event.id,{...map.get(event.id),...event,kind:'on'});
  else if(event.kind==='off') map.delete(event.id);
}
