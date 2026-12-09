// Complete the guided show through touch. Supply a local or deployed game URL.
// PLAYWRIGHT_MODULE and CHROMIUM_PATH are optional overrides for custom installs.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  const url = process.argv[2] || 'http://127.0.0.1:8783/';
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {});
  try {
    const page = await browser.newPage({
      viewport: {width:375,height:750}, isMobile:true, hasTouch:true, locale:'he-IL',
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    const pad = page.locator('#pad');
    const steps = [];
    async function atLesson(name) {
      await page.waitForFunction(target => document.body.dataset.lesson === target, name, {timeout:6000});
      steps.push(name);
    }
    let box;
    async function centerPad() {
      await pad.scrollIntoViewIfNeeded();
      box = await pad.boundingBox();
    }
    const cdp = await page.context().newCDPSession(page);
    function finger(type,x,y) {
      const point = {id:1,x:box.x+x*box.width,y:box.y+y*box.height,radiusX:4,radiusY:4,force:0.7};
      return cdp.send('Input.dispatchTouchEvent',{
        type,touchPoints:type==='touchEnd'?[]:[point],
      });
    }
    async function tap(x,y) {
      await finger('touchStart',x,y);
      await pause(60);
      await finger('touchEnd',0,0);
    }
    async function sweep(samples,interval) {
      await finger('touchStart',.54,.75);
      for (let i=1;i<=samples;i++) {
        await pause(interval);
        await finger('touchMove',.54+.39*i/samples,.75-.15*i/samples);
      }
      await finger('touchEnd',0,0);
    }

    await atLesson('rhythm');
    await page.locator('#slowBtn').tap();
    await page.waitForFunction(() => document.querySelector('#pad').classList.contains('demonstrating'));
    await centerPad();
    await finger('touchStart',.28,.62);
    const start = Date.now();
    const until = deadline => pause(Math.max(0,deadline-Date.now()));
    for (let i=1;i<=6;i++) {
      const hit = start+i*500;
      await until(hit-160); await finger('touchMove',.28,.12);
      await until(hit-95); await finger('touchMove',.28,.22);
      await until(hit); await finger('touchMove',.28,.39);
      await until(hit+40); await finger('touchMove',.28,.68);
      if (await page.evaluate(() => document.body.dataset.lesson==='accent')) break;
    }
    await atLesson('accent');
    // A learner often lifts to read the next card, then starts a fresh flick.
    await finger('touchEnd',0,0);
    await finger('touchStart',.28,.12);
    await pause(45);
    await finger('touchMove',.28,.62);
    await finger('touchEnd',0,0);

    await atLesson('slow');
    for (const x of [.55,.76,.91]) await tap(x,.55);
    assert.equal(await page.evaluate(() => document.body.dataset.lesson),'slow','Three taps cannot pass a legato lesson');
    await sweep(28,52);
    await atLesson('fast');
    await sweep(7,12);
    await atLesson('capture');
    await page.locator('#captureBtn').tap();
    await atLesson('keys');
    assert.equal(await page.locator('#undoBtn').isEnabled(),true);
    await page.locator('[data-instrument=keys]').tap();
    await centerPad();
    for (const x of [.60,.80,.71]) await tap(x,.49);
    await atLesson('drop');
    await page.locator('#dropBtn').tap();
    await atLesson('return');
    await centerPad();
    await tap(.24,.49);
    await atLesson('jam');
    assert.equal(await page.locator('#echoStatus').innerText(),'כפיל אחד על הבמה');
    assert.deepEqual(errors,[]);
    console.log('Trusted touch completed the show:',steps.join(' → '));
  } finally {
    await browser.close();
  }
}
run().catch(error=>{ console.error(error); process.exitCode=1; });
