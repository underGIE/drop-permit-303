// Run with Playwright Chromium installed. The server only serves this test's ES modules.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { readFile,writeFile } = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assets=path.join(__dirname,'..','public');

async function run() {
  const server=createServer(async(req,res)=>{
    if(req.url==='/') {res.setHeader('Content-Type','text/html');res.end('<button>Start the desk</button>');return;}
    if(!/^\/(audio|desk-synth|desk-midi|desk-zip|score)\.js$/.test(req.url)){res.writeHead(404);res.end();return;}
    try{res.setHeader('Content-Type','text/javascript');res.end(await readFile(path.join(assets,req.url.slice(1))));}
    catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
    const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
    await page.evaluate(async()=>{
      const {DeskAudio}=await import('/audio.js');
      document.querySelector('button').onclick=async()=>{
        window.desk=new DeskAudio();
        await window.desk.start();
        const d=window.desk;
        const fixture=[
          {kind:'hit',voice:'kick',vel:.87},
          {kind:'on',voice:'bass',id:'a',midi:41,tone:.35,vel:.77},
          {kind:'move',voice:'bass',id:'a',midi:48,tone:.82,vel:.8,glide:.18},
          {kind:'off',voice:'bass',id:'a'}];
        const head=d.now()+.16;
        window.liveTake={title:'Audible live vs bounce',duration:1.28,tempos:[{t:0,bpm:120}],
          events:fixture.map((e,i)=>({...e,t:[0,.28,.67,1.02][i]}))};
        for(const event of window.liveTake.events)d.send({...event,t:head+event.t});
        window.started=true;
      };
      const realConnect=AudioNode.prototype.connect;
      AudioNode.prototype.connect=function(destination,...args){
        if(this.context instanceof AudioContext && destination===this.context.destination){
          const analyser=this.context.createAnalyser();
          realConnect.call(this,analyser);
          const pcm=new Float32Array(512);analyser.fftSize=512;const peaks=[];
          const capture=this.context.createScriptProcessor(1024,2,2),chunks=[];
          realConnect.call(this,capture);
          realConnect.call(capture,this.context.destination);
          capture.onaudioprocess=e=>chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
          window.live={peaks,ctx:this.context,chunks,rate:this.context.sampleRate};
          const id=setInterval(()=>{
            if(this.context.state==='closed'){clearInterval(id);return;}
            analyser.getFloatTimeDomainData(pcm);peaks.push(Math.max(...pcm.map(Math.abs)));
          },20);
        }
        return realConnect.call(this,destination,...args);
      };
    });
    await page.getByRole('button').click();
    await page.waitForFunction(()=>window.started&&window.live.peaks.filter(p=>p>.01).length>25&&window.desk.now()>1.58);
    const live=await page.evaluate(async()=>{
      const peak=Math.max(...window.live.peaks); const ticks=window.live.peaks.filter(p=>p>.01).length;
      window.desk.stop();
      const {renderWav}=await import('/audio.js');
      const {chunks,rate}=window.live;
      const heard=new Float32Array(chunks.length*1024);
      chunks.forEach((chunk,i)=>heard.set(chunk,i*1024));
      const data=new Int16Array(await (await renderWav(window.liveTake)).arrayBuffer(),44);
      const bounced=new Float32Array(data.length/2);
      for(let i=0;i<bounced.length;i++)bounced[i]=data[i*2]/32768;
      function envelope(pcm,rate) {
        const onset=pcm.findIndex(v=>Math.abs(v)>.038);
        if(onset<0)throw Error('no pulse in take for comparison');
        return Array.from({length:114},(_,i)=>{
          let power=0;const a=onset+Math.round(i*.01*rate),n=Math.round(.01*rate);
          if(a+n>pcm.length)throw Error('truncated live PCM');
          for(let j=a;j<a+n;j++)power+=pcm[j]*pcm[j];
          return Math.sqrt(power/n);
        });
      }
      const a=envelope(heard,rate),b=envelope(bounced,48000);
      const dot=a.reduce((n,x,i)=>n+x*b[i],0);
      const norm=v=>Math.sqrt(v.reduce((sum,x)=>sum+x*x,0));
      return {peak,ticks,sampleRate:rate,liveVsBounceEnvelope:dot/(norm(a)*norm(b))};
    });
    await page.waitForFunction(()=>window.live.ctx.state==='closed');
    assert(live.peak>.12&&live.peak<=1.01);
    assert(live.liveVsBounceEnvelope>.97,'recorded live performance differs from the bounced take: '+JSON.stringify(live));
    const answer=await page.evaluate(async()=>{
      const {renderWav}=await import('/audio.js');
      const {scoreStep,sets}=await import('/score.js');
      const rate=48000;
      async function bounce(events,duration=1.8,other={}) {
        const blob=await renderWav({title:'Test',events,duration,tempos:[],...other});
        const buffer=await blob.arrayBuffer(),view=new DataView(buffer);
        if(view.getUint16(22,true)!==2 || view.getUint32(24,true)!==rate)throw Error('invalid stereo WAV');
        return {pcm:new Int16Array(buffer,44),blob};
      }
      const rms=(pcm,other,from,to)=>{let sum=0,n=0;
        for(let i=Math.floor(from*rate)*2;i<Math.min(pcm.length,to*rate*2);i++) {const v=(pcm[i]-(other?other[i]:0))/32768;sum+=v*v;n++;}
        return Math.sqrt(sum/Math.max(1,n));
      };
      function onset(pcm,at) {
        const end=Math.min(pcm.length/2,Math.floor((at+.108)*rate));
        for(let i=Math.max(0,Math.floor((at-.038)*rate));i<end;i++)if(Math.abs(pcm[i*2])>1050)return i/rate;
        throw Error('kick onset missing near '+at);
      }
      const tempos=[];
      for (const ms of [600,500,420]) {
        const delta=ms/1000;
        const beats=Array.from({length:4},(_,i)=>({t:.08+i*delta,kind:'hit',voice:'kick',vel:.85}));
        const {pcm}=await bounce(beats,4*delta+.1);
        const strikes=beats.map(e=>onset(pcm,e.t));
        tempos.push(180/(strikes[3]-strikes[0]));
      }
      const notes=[
        {t:.05,kind:'on',voice:'bass',id:'x',midi:40,tone:.22,vel:.63},
        {t:.55,kind:'move',voice:'bass',id:'x',midi:47,tone:.65,glide:.20,vel:.63},
        {t:1.25,kind:'off',voice:'bass',id:'x'}
      ];
      const slow=(await bounce(notes)).pcm;
      const sharp=(await bounce(notes.map(e=>e.kind==='move'?{...e,glide:0,vel:.93}:e))).pcm;
      const open=(await bounce(notes.map(e=>({...e,tone:.99})))).pcm;
      const echo=[...notes,...notes.map(e=>({...e,t:e.t+.24,id:'double',voice:'keys',midi:e.midi==null?undefined:e.midi+12}))];
      const combined=await bounce(echo,1.8);
      const full=(await bounce(notes)).pcm;
      const trimmed=(await bounce(notes.map(e=>({...e,t:e.t-.75})),1.05,{preRoll:.75})).pcm;
      const clip=full.slice(.75*rate*2);
      const mixed=combined.pcm;
      let peak=0,side=0;
      for(let i=0;i<mixed.length;i+=2){peak=Math.max(peak,Math.abs(mixed[i]),Math.abs(mixed[i+1]));side+=(mixed[i]-mixed[i+1])**2;}
      const demoTakes=[];
      for(const set of sets) {
        const beat=60/set.tempo,events=[];
        for(let i=0;i<16;i++)for(const event of scoreStep(set.id,0,i,beat))events.push({...event,t:i*beat/4+(event.offset??0)});
        const {pcm}=await bounce(events,4*beat+.07);
        demoTakes.push({id:set.id,level:rms(pcm,null,.03,4*beat)});
      }
      return {stats:{tempos,slowFastDifference:rms(slow,sharp,.555,.85),toneDifference:rms(slow,open,.05,.52),
        recoveredPreRollError:rms(trimmed,clip,.01,.85),heldRms:rms(slow,null,.9,1.22),
        tailRms:rms(mixed,null,1.7,2.05),finalRms:rms(mixed,null,2.93,3.14),peak:peak/32768,
        stereoSideRms:Math.sqrt(side/(mixed.length/2))/32768,demoTakes}};
    });
    const s=answer.stats;
    console.log(JSON.stringify({live,...s},null,2));
    assert(s.tempos.every((v,i)=>Math.abs(v-[100,120,60/.42][i])<.16));
    assert(s.slowFastDifference>.015,'glide and retrigger sounded identical');
    assert(s.toneDifference>.008,'filter inaudible');
    assert(s.recoveredPreRollError<.0002,'negative-time state did not reproduce original tail');
    assert(s.heldRms>.012&&s.peak>.13&&s.peak<.9995&&s.stereoSideRms>.0018);
    assert(s.tailRms>.0001&&s.finalRms<.001);
    assert(s.demoTakes.every(d=>d.level>.02));
    if(process.env.DESK_QA_RESULTS)await writeFile(process.env.DESK_QA_RESULTS,JSON.stringify({live,...s},null,2));
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
