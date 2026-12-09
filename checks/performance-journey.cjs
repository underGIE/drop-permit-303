const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {mkdir,writeFile}=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');

async function main(){
  const base=process.argv[2]||'http://127.0.0.1:8783/';
  const output=process.env.ARTIFACTS;
  if(output)await mkdir(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,acceptDownloads:true});
    const errors=[],bad=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400)bad.push([r.status(),r.url()]);});
    await page.goto(base);await page.getByRole('button',{name:'▶ הפעלת האולפן'}).waitFor();
    await page.waitForFunction(()=>document.querySelector('#lessonText').textContent.length>10);
    if(output)await page.screenshot({path:path.join(output,'phone.png')});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.locator('#playBtn').tap();await page.waitForFunction(()=>document.body.dataset.playing==='true');
    await page.locator('#skipBtn').tap();
    await page.getByRole('button',{name:'אסיד 303',exact:true}).tap();await page.locator('#variation').selectOption('-1');
    await page.locator('#recordBtn').tap();await page.waitForFunction(()=>document.body.dataset.recording==='true');
    const pad=page.locator('#pad');await pad.scrollIntoViewIfNeeded();
    const rect=await pad.boundingBox(),session=await page.context().newCDPSession(page);
    const pt=(id,x,y)=>({id,x:rect.x+rect.width*x,y:rect.y+rect.height*y,radiusX:5,radiusY:5,force:.7});
    const touch=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
    const wait=n=>new Promise(resolve=>setTimeout(resolve,n));
    await touch('touchStart',[pt(1,.6,.65)]);
    await touch('touchStart',[pt(1,.6,.65),pt(2,.24,.26)]);
    for(let i=1;i<=20;i++){await touch('touchMove',[pt(1,.6+.29*i/20,.65-.35*i/20),pt(2,.24,.26+.42*Math.sin(i*Math.PI/8)**2)]);await wait(38);}
    await wait(240);await touch('touchEnd',[]);
    await page.locator('#captureBtn').tap();await page.waitForFunction(()=>!document.querySelector('#undoBtn').disabled);
    await page.locator('#answerBtn').tap();assert.equal(await page.locator('#answerBtn').getAttribute('aria-pressed'),'true');
    await page.locator('[data-instrument="keys"]').tap();await pad.scrollIntoViewIfNeeded();await pad.focus();
    await page.keyboard.down('d');await wait(240);await page.keyboard.up('d');await page.keyboard.down('g');await wait(500);await page.keyboard.up('g');
    // Use the same one-handed stroke mapping. Measure tempo via the recorded SMF below.
    for(let i=0;i<5;i++){await page.keyboard.down('Space');await page.keyboard.up('Space');await wait(585);}
    await page.locator('#dropBtn').tap();assert.equal(await page.locator('#dropBtn').getAttribute('aria-pressed'),'true');
    await pad.focus();await page.keyboard.press('Space');await page.waitForFunction(()=>document.querySelector('#dropBtn').getAttribute('aria-pressed')==='false');
    await wait(1000);
    await page.locator('#recordBtn').tap();await page.locator('#takeName').fill('משמרת בדיקה');
    await page.getByRole('button',{name:'שמירה בשם'}).click();await page.getByText('השם נשמר במכשיר').waitFor();
    for(const [id,ext] of [['midiBtn','mid'],['wavBtn','wav']]){
      const waitDownload=page.waitForEvent('download');await page.locator('#'+id).click();
      const file=await waitDownload;
      assert((await file.suggestedFilename()).endsWith('.'+ext));
      if(output)await file.saveAs(path.join(output,'live-take.'+ext));
    }
    await page.locator('#dialog summary').click();
    const waitParts=page.waitForEvent('download');await page.locator('#partsBtn').click();
    const parts=await waitParts;assert(parts.suggestedFilename().endsWith('.zip'));
    if(output)await parts.saveAs(path.join(output,'live-parts.zip'));
    const take=await page.evaluate(async()=>{
      const {readTakes}=await import(new URL('library.js',location.href).href);
      return (await readTakes())[0];
    });
    assert(take.loops[0].events.some(e=>e.kind==='move'),'recorded expressive moves');
    assert(take.events.some(e=>e.voice==='keys'&&e.kind==='on'),'live keys');
    assert(take.events.some(e=>e.id?.startsWith('double')),'sounding echo clone');
    assert(take.events.some(e=>e.source==='answer'),'machine answer');
    assert(take.tempos.length>3&&take.tempos.at(-1).bpm<120,'recorded tempo ramp');
    if(output)await writeFile(path.join(output,'live-take.json'),JSON.stringify(take));
    await page.reload();await page.locator('#libraryBtn').tap();
    await page.getByRole('button',{name:/משמרת בדיקה/}).tap();await page.locator('#listenTake').tap();
    await page.waitForFunction(()=>document.querySelector('#previewHost audio')?.duration>4);
    await page.locator('#jamAgain').tap();await page.waitForFunction(()=>document.body.dataset.playing==='true');
    assert.equal(await page.locator('#undoBtn').isDisabled(),false);
    await page.locator('#undoBtn').tap();assert.equal(await page.locator('#undoBtn').isDisabled(),true);
    await page.locator('#playBtn').tap();await page.waitForFunction(()=>document.body.dataset.playing==='false');
    for(const [width,height] of [[320,650],[1280,840]]){
      await page.setViewportSize({width,height});await page.evaluate(()=>window.scrollTo(0,0));await wait(150);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width);
      if(output)await page.screenshot({path:path.join(output,'desk-'+width+'.png')});
    }
    assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
    console.log(JSON.stringify({duration:take.duration,events:take.events.length,tempoStart:take.tempos[0].bpm,tempoEnd:take.tempos.at(-1).bpm,checks:'touch, echo, machine answer, tempo, drop, save, WAV, MIDI, replay, reopen, undo, 320/390/1280 layouts'}));
  }finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
