import {PerformanceDesk} from './performance.js';
import {sets,degreeMidi} from './score.js';
import {mountPad,TempoTracker} from './pad.js';
import {renderWav,renderMidi,renderMidiZip} from './audio.js';
import {mountScene} from './scene.js';
import {lessons} from './lesson.js';
import {pref,setPref,readTakes,saveTake} from './library.js';

const $=id=>document.getElementById(id);
const scene=mountScene($('scene'));
const desk=new PerformanceDesk(onSound);
const tracker=new TempoTracker();
const keyboard=new Map(), pendingNotes=new Map();
let lesson=pref('graduated',false)?lessons.length:0;
let mirrored=pref('mirrored',false),slow=pref('slow',false),instrument='bass',gliss=false;
let messageTimer, slowFinger, lastPitch, tone=.52, slowNotes=0;
let pendingTake=null,preview=null,previewUrl='',dialogView='',lastTrigger=null;
let demoTimers=[],demoGeneration=0, demoNoteIds=new Set(), isDemo=false;
let runToken=0, busyExport=false, latchedKey=null;
const laneContacts={rhythm:null,melody:null};
desk.variation=lesson<lessons.length?-1:0;
const pad=mountPad($('pad'),{onGesture:handleGesture,mirrored:()=>mirrored,instrument:()=>instrument});
const escapeText=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mins=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
const liveStatus=text=>{$('padStatus').textContent=text;};
function notice(text){$('notice').textContent=text;clearTimeout(messageTimer);messageTimer=setTimeout(()=>$('notice').textContent='',4200);}
function settings(){
  $('pad').dataset.mirrored=String(mirrored);
  $('pad').setAttribute('aria-label',mirrored?'משטח ניצוח, ימין קצב ושמאל מלודיה':'משטח ניצוח, שמאל קצב וימין מלודיה');
}
function showLesson(){
  const step=lessons[lesson],jam=!step;
  $('lesson').dataset.jam=String(jam);
  document.body.dataset.lesson=step?.guide||'jam';
  $('lessonIndex').textContent=jam?'רישיון בתוקף':step.mark;
  $('lessonName').textContent=step?.name||'ג׳אם חופשי';
  $('lessonText').textContent=step?.text||'בנו משפט, שמרו כפיל והחליפו כלי. כפתור ההקלטה שומר הופעה שאפשר לקחת ל־Ableton.';
  $('stageSub').textContent=step?.stage||desk.set.sub;
  $('skipBtn').textContent=jam?'חזרה להדרכה':'לג׳אם חופשי ←';
  $('nextBtn').textContent=lesson===lessons.length-1?'סיום ההדרכה':'הבא ←';
  for(const id of ['nextBtn','slowBtn','demoBtn']) $(id).hidden=jam;
  $('slowBtn').setAttribute('aria-pressed',String(slow));
  $('guide').dataset.form=step?.guide||'off';
  $('guide').style.setProperty('--guide-period',(slow?2.4:1.3)+'s');
  document.querySelectorAll('.lesson-target').forEach(el=>el.classList.remove('lesson-target'));
  const target={capture:$('captureBtn'),keys:document.querySelector('[data-instrument="keys"]'),drop:$('dropBtn')}[step?.guide];
  target?.classList.add('lesson-target');
}
function advance(next=lesson+1){
  if(next<0||next>lessons.length)return;
  cancelDemo();lesson=next;slowNotes=0;slowFinger=undefined;lastPitch=undefined;
  if(lesson===lessons.length){setPref('graduated',true);notice('הרישיון לדרופ בתוקף. הבמה שלכם.');}
  showLesson();
}
function setInstrument(which){
  if(latchedKey && instrument!==which) releaseLatch();
  instrument=which;
  document.querySelectorAll('[data-instrument]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.instrument===which)));
  $('pad').dataset.instrument=which;
}
function setView(){
  $('setTag').textContent=desk.set.title;
  $('variation').innerHTML='<option value="-1">תופים בלבד</option>'+desk.set.names.map((name,i)=>'<option value="'+i+'">'+escapeText(name)+'</option>').join('');
  $('variation').value=String(desk.variation);
  document.querySelectorAll('[data-set]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.set===desk.set.id)));
  if(!desk.running)$('bpm').textContent=Math.round(desk.speed);
  document.body.dataset.set=desk.set.id;scene.mode(desk.set.id);showLesson();
}
function loopView(){
  const n=desk.layers.length;
  $('echoStatus').textContent=n===0?'ממתין למשפט שלך':n===1?'כפיל אחד על הבמה':n+' כפילים על הבמה';
  $('undoBtn').disabled=$('soloBtn').disabled=!n;
  $('soloBtn').setAttribute('aria-pressed',String(desk.solo));
  $('answerBtn').setAttribute('aria-pressed',String(!!desk.answer));
}
function transportView(){
  const rec=desk.recordAt!==null;
  $('playBtn').textContent=desk.running?'■ עצירה':desk.starting?'▶ נגיעה להפעלת שמע':'▶ הפעלת האולפן';
  $('playBtn').setAttribute('aria-pressed',String(desk.running));
  $('recordBtn').textContent=rec?'■ סיום טייק':'● הקלטה';
  $('recordBtn').setAttribute('aria-pressed',String(rec));
  $('air').textContent=rec?'● מקליטים':desk.running?'● בשידור חי':'● הבמה מוכנה';
  document.body.dataset.playing=String(desk.running);document.body.dataset.recording=String(rec);
  $('demoBtn').disabled=rec;
}
function returnView(){
  $('dropBtn').textContent=desk.dropState==='break'?'↑ להחזיר קיק':'↓ דרופ';
  $('dropBtn').setAttribute('aria-pressed',String(desk.dropState==='break'));
}
function onSound(v){
  if(v.action==='beat'){
    $('bpm').textContent=Math.round(v.bpm);scene.tempo(v.bpm);
    [...$('beatLamps').children].forEach((el,i)=>el.classList.toggle('lit',i===v.beat));
    if(desk.recordAt!==null)$('air').textContent='● '+mins(desk.now-desk.recordAt);
  } else if(v.action==='drop'){
    returnView();liveStatus('הקיק חזר על הפעימה');scene.hit('kick',1);
    if(lesson===7)advance();
  } else if(v.action==='limit'){finishTake(true);}
  else if(v.event){
    const e=v.event;
    if(e.kind!=='off')scene.hit(e.voice,e.vel??.65);
    if(v.origin==='echo' && e.source!=='answer'){
      const x=e.x??(.52+((e.midi??48)%12)/26),y=e.y??(1-(e.tone??.5));
      scene.echo(x,y,e.kind!=='off');
    }
  }
}
function start(){
  if(desk.running)return Promise.resolve(true);
  if(!desk.starting)runToken++;
  const tok=runToken;
  const promise=desk.start();transportView();
  return promise.then(ready=>{
    if(tok!==runToken||!ready)return false;
    transportView();if(!$('padStatus').dataset.touched)liveStatus('האולפן פתוח • הובילו את הפעימה');
    return true;
  }).catch(()=>{if(tok===runToken){transportView();notice('השמע ממתין לנגיעה. לחצו על הפעלת האולפן.');}return false;});
}
function stop(){
  runToken++;cancelDemo();pendingNotes.clear();pad.reset();releaseLatch();keyboard.clear();tracker.reset();
  if(desk.recordAt!==null)finishTake(false);
  desk.stop();scene.echo(.5,.5,false);transportView();returnView();
  [...$('beatLamps').children].forEach(el=>el.classList.remove('lit'));liveStatus('הבמה מוכנה');
}
$('playBtn').onclick=()=>{if(desk.running)stop();else start();};
$('pad').addEventListener('touchend',()=>{if(desk.starting)desk.sound.unlock();},{passive:true});
$('pad').addEventListener('click',()=>{if(!desk.running)start();});
function contact(g){
  const el=$('pad').querySelector('.'+g.role+'-contact');el.hidden=!g.down;
  el.style.left=(g.x*100)+'%';el.style.top=(g.y*100)+'%';
  laneContacts[g.role]=g.down?{x:g.x,y:g.y}:null;
  scene.hand(g.role,g.x,g.y,g.down);
}
function handleGesture(g){
  if(g.type==='contact'){
    if(g.down&&isDemo)cancelDemo();
    contact(g);
    if(g.down&&!desk.running) start();
    return;
  }
  if(!desk.running){
    if(g.type==='noteOff'){pendingNotes.delete(g.id);return;}
    if(g.type==='noteMove'){if(pendingNotes.has(g.id))pendingNotes.set(g.id,{...g,type:'noteOn'});return;}
    if(g.type==='noteOn'){pendingNotes.set(g.id,g);start().then(ok=>{if(ok&&pendingNotes.has(g.id))handleGesture(pendingNotes.get(g.id));pendingNotes.delete(g.id);});}
    else if(g.type==='stroke')start().then(ok=>{if(ok)handleGesture(g);});
    return;
  }
  $('padStatus').dataset.touched='1';
  if(g.type==='accent'){
    desk.accent(g.velocity);liveStatus('מכה מודגשת • הטמפו נשמר');
    if(lesson===1)advance();
  }else if(g.type==='stroke'){
    desk.stroke(g.velocity);
    liveStatus(desk.dropState==='break'?'הקיק מחכה לפעימה':'פעימה • '+Math.round(desk.speed)+' BPM');
    if(lesson===1&&g.velocity>.65)advance();
  } else if(g.type==='tempo'){
    desk.tempo(g.bpm);liveStatus('ההרכב עובר ל־'+g.bpm+' BPM');
    if(lesson===0)advance();
  } else {
    const p=laneContacts.melody;
    const event={...g,x:g.x??p?.x,y:g.y??p?.y};
    desk.note(event);
    if(g.type==='noteOff')return;
    liveStatus((g.instrument==='bass'?'בס אסיד':'קלידים')+' • '+noteName(degreeMidi(desk.set.id,g.degree,g.instrument)));
    if(lesson===2){
      if(g.type==='noteOn'){slowFinger=g.id;slowNotes=1;}
      else if(g.id===slowFinger && lastPitch!==g.degree && g.glide>.045)slowNotes++;
      if(slowNotes>=3)advance();
    }else if(lesson===3 && g.type==='noteOn'&&g.velocity>.59)advance();
    else if(lesson===5 && g.instrument==='keys' && desk.layers.length && lastPitch!==g.degree){
      if(++slowNotes>=2)advance();
    }
    lastPitch=g.degree;
  }
}
function noteName(midi){return ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][midi%12]+(Math.floor(midi/12)-1);}
$('sets').innerHTML=sets.map(s=>'<button data-set="'+s.id+'">'+s.title+'</button>').join('');
$('sets').onclick=e=>{const b=e.target.closest('[data-set]');if(b){desk.chooseSet(b.dataset.set);setView();}};
$('variation').onchange=e=>{desk.variation=Number(e.target.value);};
document.querySelectorAll('[data-instrument]').forEach(b=>b.onclick=()=>setInstrument(b.dataset.instrument));
$('captureBtn').onclick=()=>{
  if(!desk.capture(Number($('loopBars').value))){notice('נגנו משפט קצר בצד המלודיה, והרימו יד כדי לשמור אותו כאן.');return;}
  loopView();notice('בשני עותקים. הקשיבו לכפיל בתיבה הקרובה.');
  if(lesson>=2&&lesson<=4)advance(5);
};
$('undoBtn').onclick=()=>{desk.undo();loopView();scene.echo(.5,.5,false);notice('השכבה האחרונה הוסרה');};
$('soloBtn').onclick=()=>{desk.solo=!desk.solo;loopView();};
$('answerBtn').onclick=()=>{if(!desk.layers.length){notice('שומרים קודם משפט בכפתור ״בשני עותקים״');return;}desk.answer=!desk.answer;loopView();};
$('dropBtn').onclick=async()=>{if(!await start())return;desk.armDrop();returnView();if(lesson===6)advance();liveStatus('התופים בחוץ • תנו פעימה כדי להחזיר אותם');};
$('skipBtn').onclick=()=>{if(lesson===lessons.length){advance(0);setPref('graduated',false);}else advance(lessons.length);};
$('nextBtn').onclick=()=>advance();
$('slowBtn').onclick=()=>{slow=!slow;setPref('slow',slow);showLesson();beginDemo();};
function cancelDemo(){
  demoGeneration++;demoTimers.forEach(clearTimeout);demoTimers=[];isDemo=false;
  if(desk.running)for(const id of demoNoteIds)desk.sound.send({t:desk.now,kind:'off',voice:'bass',id});
  demoNoteIds.clear();
  $('pad').classList.remove('demonstrating');$('demoBtn').setAttribute('aria-pressed','false');
  for(const role of ['rhythm','melody'])if(!laneContacts[role])scene.hand(role,.5,.5,false);
}
function demoLater(delay,fn){demoTimers.push(setTimeout(fn,delay));}
async function beginDemo(){
  if(desk.recordAt!==null||lesson>=lessons.length)return;
  cancelDemo();const token=demoGeneration;
  if(!await start()||token!==demoGeneration)return;
  isDemo=true;$('pad').classList.add('demonstrating');$('demoBtn').setAttribute('aria-pressed','true');
  if($('pad').getBoundingClientRect().bottom<90 || $('pad').getBoundingClientRect().top>innerHeight-60) $('pad').scrollIntoView({block:'center',behavior:'instant'});
  const form=lessons[lesson].guide, rhythmic=['rhythm','accent','drop','return'].includes(form);
  const period=(slow?1.35:1)*(form==='fast'?.21:form==='slow'?.72:.52);
  const role=rhythmic?'rhythm':'melody';
  liveStatus('הדגמה • אפשר להצטרף בכל רגע');
  for(let i=0;i<4;i++)demoLater(i*period*1000,()=>{
    if(!desk.running)return;
    const x=rhythmic?(mirrored?.75:.25):((mirrored?0:.5)+.065+i*.10), y=rhythmic?.70:.69-i*.11;
    scene.hand(role,x,y,true);
    if(rhythmic){desk.sound.send({kind:'hit',t:desk.now,voice:'stamp',vel:form==='accent'&&i===3?1:.50});}
    else{
      const id='guide-'+token+'-'+(form==='fast'?i:0);
      desk.sound.send({kind:form==='fast'||i===0?'on':'move',t:desk.now,voice:'bass',id,midi:degreeMidi(desk.set.id,[0,2,4,3][i],'bass'),tone:1-y,vel:.72,glide:form==='fast'?0:.18});demoNoteIds.add(id);
      if(form==='fast')demoLater(period*680,()=>{desk.sound.send({kind:'off',t:desk.now,voice:'bass',id});demoNoteIds.delete(id);});
    }
    if(rhythmic)demoLater(period*470,()=>scene.hand(role,x,.26,true));
  });
  demoLater((4*period+.14)*1000,()=>{cancelDemo();liveStatus('עכשיו תורכם');});
}
$('demoBtn').onclick=()=>{if(isDemo)cancelDemo();else beginDemo();};
async function tap(){
  const time=performance.now();if(!await start())return;
  handleGesture({type:'stroke',velocity:.76});const bpm=tracker.tap(time);
  if(bpm)handleGesture({type:'tempo',bpm});
}
$('tapBtn').onclick=tap;
function releaseLatch(){
  if(latchedKey?.live && desk.running)handleGesture({...latchedKey,type:'noteOff'});
  latchedKey=null;
}
$('articBtn').onclick=()=>{
  gliss=!gliss;if(!gliss)releaseLatch();$('articBtn').setAttribute('aria-pressed',String(gliss));
  if(gliss)notice('גלישה ביד אחת: נוגעים בתווים בזה אחר זה. נגיעה חוזרת באותו תו משחררת אותו.');
};
const keyChars='asdfghjk';
$('noteKeys').innerHTML=[...keyChars].map((key,i)=>'<button type="button" data-degree="'+i+'" aria-label="דרגה '+(i+1)+'">'+(i+1)+'</button>').join('');
async function keyDown(id,degree){
  if(keyboard.has(id))return;
  const entry={id:'key'+id,degree,instrument,tone,velocity:.78,glide:gliss?.15:0};
  keyboard.set(id,entry);
  const ready=await start();if(!ready||!keyboard.has(id))return;
  if(gliss){
    if(latchedKey && latchedKey.instrument===instrument){
      if(latchedKey.degree===degree){releaseLatch();keyboard.delete(id);return;}
      entry.id=latchedKey.id;entry.live=true;latchedKey=entry;handleGesture({...entry,type:'noteMove'});return;
    }
    latchedKey=entry;
  }
  entry.live=true;handleGesture({...entry,type:'noteOn'});
}
function keyUp(id){const entry=keyboard.get(id);if(entry?.live&&(!gliss||entry.id!==latchedKey?.id))handleGesture({...entry,type:'noteOff'});keyboard.delete(id);}
for(const button of $('noteKeys').children){
  const id='n'+button.dataset.degree;
  button.onpointerdown=e=>{e.preventDefault();button.setPointerCapture(e.pointerId);keyDown(id,Number(button.dataset.degree));};
  button.onpointerup=button.onpointercancel=()=>keyUp(id);
  button.onclick=e=>{if(e.detail===0){keyDown(id,Number(button.dataset.degree));setTimeout(()=>keyUp(id),300);}};
}
window.addEventListener('keydown',e=>{
  if($('dialog').open||e.ctrlKey||e.metaKey||e.altKey||e.target.closest('input,select,textarea'))return;
  const key=e.key.toLowerCase(),degree=keyChars.indexOf(key);
  if(key==='escape'){stop();return;}
  if(e.code==='Space' && !e.target.closest('button,summary')){e.preventDefault();if(!e.repeat)tap();return;}
  if(degree>=0&&key.length===1){e.preventDefault();if(!e.repeat)keyDown(key,degree);return;}
  if(e.target===$('pad')&&['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();tone=Math.min(1,Math.max(0,tone+(e.key==='ArrowUp'?.12:-.12)));
    for(const entry of keyboard.values())if(entry.live)handleGesture({...entry,tone,type:'noteMove'});
  }
});
window.addEventListener('keyup',e=>keyUp(e.key.toLowerCase()));
function releasePreview(){if(preview){preview.pause();preview.removeAttribute('src');preview.load();preview=null;}if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl='';}
function openDialog(view,html){
  releasePreview();dialogView=view;$('dialogBody').innerHTML=html;
  if(!$('dialog').open){lastTrigger=document.activeElement;$('dialog').showModal();}
}
$('dialog').addEventListener('close',()=>{releasePreview();dialogView='';lastTrigger?.focus?.({preventScroll:true});});
function syncDialogViewport(){
  const vv=window.visualViewport;if(!vv)return;
  $('dialog').style.setProperty('--viewport-top',vv.offsetTop+'px');$('dialog').style.setProperty('--viewport-height',vv.height+'px');
}
window.visualViewport?.addEventListener('resize',syncDialogViewport);window.visualViewport?.addEventListener('scroll',syncDialogViewport);syncDialogViewport();
$('settingsBtn').onclick=()=>{
  openDialog('settings','<h2>הגדרות נגינה</h2><label><input id="mirrorHands" type="checkbox" '+(mirrored?'checked':'')+'> החלפת צדדים ליד הקצב וליד המלודיה</label><p>אפשר להקיש קצב ביד אחת ואז לעבור למקשי התווים. הטמפו האחרון נשמר.</p><button id="relearn">לנגן שוב את ההדרכה</button>');
  $('mirrorHands').onchange=e=>{pad.reset();mirrored=e.target.checked;setPref('mirrored',mirrored);settings();};
  $('relearn').onclick=()=>{$('dialog').close();advance(0);};
};
function nextTitle(){return 'משמרת '+desk.set.title+' · '+new Date().toLocaleTimeString('he-IL',{hour:'2-digit',minute:'2-digit'});}
async function finishTake(show=true){
  const take=desk.finishRecording();if(!take)return;
  transportView();
  take.id=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random().toString(36).slice(2);
  take.created=Date.now();take.title=nextTitle();take.loops=desk.snapshotLoops();take.variation=desk.variation;
  pendingTake=take;
  try{await saveTake(take);}catch{notice('אין מקום לשמירה מקומית. אפשר לייצא את הטייק לפני היציאה.');}
  if(show&&pendingTake?.id===take.id){if(desk.running)stop();detail(take);}
}
$('recordBtn').onclick=async()=>{
  if(desk.recordAt!==null){await finishTake(true);return;}
  cancelDemo();if(!await start())return;
  desk.startRecording();transportView();notice('הטייק מוקלט. עד שלוש דקות, או לחצו על סיום טייק.');
};
function download(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function detail(take){
  const meta=sets.find(s=>s.id===take.setId)?.title||'';
  openDialog('take','<h2>הטייק שלך</h2><p>'+escapeText(meta)+' · '+mins(take.duration)+' · '+Math.round(take.tempos[0].bpm)+' BPM</p><form id="nameForm"><label>שם ההופעה<input id="takeName" maxlength="80" value="'+escapeText(take.title)+'" required></label><button>שמירה בשם</button></form><div class="take-actions"><button id="listenTake">▶ האזנה לטייק</button><button id="wavBtn">הורדת WAV</button><button id="midiBtn">MIDI ל־Ableton</button></div><details><summary>ייבוא לערוצים נפרדים ב־Ableton</summary><p>חלצו את הקבצים וגררו כל כלי לתחילת ערוץ MIDI משלו ב־Arrangement. כל קובץ כולל את מפת הטמפו של ההופעה.</p><button id="partsBtn">הורדת ערוצי MIDI ב־ZIP</button></details><div id="previewHost"></div><p id="takeInfo" role="status"></p><button id="jamAgain">חזרה לג׳אם עם הכפילים</button>');
  const info=$('takeInfo');
  $('nameForm').onsubmit=async e=>{
    e.preventDefault();const title=$('takeName').value.trim();if(!title)return;
    try{const updated={...take,title};await saveTake(updated);take.title=title;info.textContent='השם נשמר במכשיר';}catch{info.textContent='השמירה המקומית לא הצליחה. אפשר להוריד את הטייק.';}
  };
  const filename=()=>take.title.replace(/[/\\:*?"<>|]/g,' ').trim()||'Drop Permit 303';
  $('midiBtn').onclick=()=>{try{download(renderMidi(take),filename()+'.mid');info.textContent='MIDI רב־ערוצי עם מפת טמפו מוכן.';}catch{info.textContent='יצוא MIDI נכשל. הטייק נשמר לניסיון נוסף.';}};
  $('partsBtn').onclick=async e=>{
    const button=e.currentTarget;button.disabled=true;
    try{download(await renderMidiZip(take),filename()+' - MIDI.zip');info.textContent='ערוצי MIDI נפרדים מוכנים לחילוץ.';}
    catch{info.textContent='יצוא הערוצים לא הושלם. אפשר לנסות שוב.';}
    finally{button.disabled=false;}
  };
  let wave;
  async function bounce(button,listen){
    if(busyExport)return;busyExport=true;button.disabled=true;info.textContent='מכינים את השמע…';
    try{
      wave??=await renderWav(take);
      if(!info.isConnected)return;
      if(listen){
        releasePreview();previewUrl=URL.createObjectURL(wave);preview=document.createElement('audio');
        preview.controls=true;preview.src=previewUrl;$('previewHost').replaceChildren(preview);
        await preview.play().catch(()=>{});info.textContent='אפשר להאזין ולדלג בתוך ההופעה.';
      }else{download(wave,filename()+'.wav');info.textContent='WAV סטריאו מוכן.';}
    }catch{info.textContent='יצוא השמע לא הושלם. הטייק נשמר לניסיון נוסף.';}
    finally{busyExport=false;button.disabled=false;}
  }
  $('listenTake').onclick=e=>bounce(e.currentTarget,true);$('wavBtn').onclick=e=>bounce(e.currentTarget,false);
  $('jamAgain').onclick=()=>{if(desk.running)stop();desk.chooseSet(take.setId);desk.variation=Number.isInteger(take.variation)?take.variation:0;desk.tempo(take.tempos.at(-1)?.bpm||desk.set.tempo);desk.loadLoops(take.loops||[]);setView();loopView();advance(lessons.length);$('dialog').close();start();};
}
$('libraryBtn').onclick=async()=>{
  if(desk.recordAt!==null){await finishTake(true);return;}
  if(desk.running||desk.starting)stop();
  let takes=[];try{takes=await readTakes();}catch{notice('הספרייה המקומית אינה זמינה.');}
  if(pendingTake&&!takes.some(t=>t.id===pendingTake.id))takes.unshift(pendingTake);
  openDialog('library','<h2>הטייקים שלי</h2>'+(takes.length?'<div class="take-list">'+takes.map((t,i)=>'<button data-take="'+i+'"><b>'+escapeText(t.title)+'</b><small>'+mins(t.duration)+' · '+Math.round(t.tempos[0].bpm)+' BPM</small></button>').join('')+'</div>':'<p>כדי לשמור הופעה ראשונה, לחצו על ● הקלטה ונגנו. הטייק יופיע כאן גם אחרי סגירת הדפדפן.</p>'));
  $('dialogBody').querySelectorAll('[data-take]').forEach(b=>b.onclick=()=>detail(takes[Number(b.dataset.take)]));
};
function leave(){if(desk.running||desk.starting)stop();releasePreview();}
window.addEventListener('pagehide',leave);
document.addEventListener('visibilitychange',()=>{if(document.hidden)leave();});
setInstrument('bass');settings();setView();showLesson();transportView();loopView();returnView();
