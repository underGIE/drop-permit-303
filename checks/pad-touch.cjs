// Run with Playwright and Chromium. Pointer events originate in the browser's touch stack.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function run() {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    const padCode = await readFile(path.resolve(__dirname,'../public/pad.js'),'utf8');
    await page.route('http://pad.test/**',route=>{
      if (new URL(route.request().url()).pathname === '/pad.js')
        return route.fulfill({contentType:'text/javascript',body:padCode});
      return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{height:1300px;margin:0}main{margin:60px 10px;width:calc(100% - 20px);height:240px;background:#123}</style>
<main></main><script type="module">import{mountPad}from'/pad.js';
window.trace=[];const pad=document.querySelector('main');mountPad(pad,{onGesture:e=>trace.push(e)});
window.trusted=[];for (const e of ['pointerdown','pointerup','pointermove','pointercancel'])pad.addEventListener(e,p=>trusted.push(p.isTrusted));
window.ready=true;</script>`});
    });
    await page.goto('http://pad.test/');
    await page.waitForFunction(()=>window.ready);
    const cdp = await page.context().newCDPSession(page);
    const box = await page.locator('main').boundingBox();
    const point = (id,x,y)=>({id,x:box.x+x*box.width,y:box.y+y*box.height,radiusX:4,radiusY:4,force:.65});
    const base = Date.now()/1000;
    const touch = (type,points,ms)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points,timestamp:base+ms/1000});
    const notes = await page.evaluate(()=>window.trace.length);
    assert.equal(notes,0);
    const left=(y,x=.23)=>point(11,x,y),right=(x,y=.55)=>point(22,x,y);
    await touch('touchStart',[right(.75)],0);
    await touch('touchStart',[right(.75),left(.5)],50);
    for (let b=1;b<=5;b++) {
      const t=50+b*500;
      await touch('touchMove',[right(.75),left(.12)],t-180);
      await touch('touchMove',[right(.75),left(.23)],t-100);
      await touch('touchMove',[right(.75),left(.48)],t);
      await touch('touchMove',[right(.75),left(.68)],t+40);
    }
    await touch('touchMove',[right(.2,.30),left(.69,.8)],2900);
    await touch('touchCancel',[],3000);
    const events = await page.evaluate(()=>window.trace);
    assert.deepEqual(await page.evaluate(()=>window.trusted.every(Boolean)),true);
    assert(events.some(e=>e.type==='tempo' && Math.abs(e.bpm-120)<=1));
    const contacts = events.filter(e=>e.type==='contact');
    assert(contacts.some(e=>e.role==='melody' && e.x<.3 && e.down));
    assert(contacts.some(e=>e.role==='rhythm' && e.x>.7 && e.down));
    assert.deepEqual(new Set(contacts.filter(e=>!e.down).map(e=>e.role)),new Set(['rhythm','melody']));
    const ended=events.filter(e=>e.type==='noteOff').map(e=>e.id);
    assert(events.filter(e=>e.type==='noteOn').every(e=>ended.includes(e.id)));
    assert.equal(await page.evaluate(()=>scrollY),0);
    assert.deepEqual(errors,[]);
    console.log('Trusted Chromium two-touch input: independently held note, 120 BPM downstrokes, crossed fingers, touchcancel releases both, no scroll or exceptions.');
  } finally { await browser.close(); }
}
run().catch(error=>{ console.error(error); process.exitCode=1; });
