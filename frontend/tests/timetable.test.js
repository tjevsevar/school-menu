const assert = require('node:assert/strict');
const { create } = require('../timetable');

class Element {
  constructor(tag = 'div') { this.tagName = tag; this.children = []; this.listeners = {}; this.attributes = {}; this._text = ''; }
  set textContent(value) { this._text = String(value); this.children = []; }
  get textContent() { return this._text + this.children.map((child) => child.textContent).join(''); }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, handler) { this.listeners[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() { this.focused = true; }
  click() { return this.listeners.click?.(); }
}
function setup(saved = null) {
  const elements = new Map();
  const document = { createElement: (tag) => new Element(tag),
    getElementById: (id) => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); } };
  const storage = new Map(saved ? [['school-timetable-selection',JSON.stringify(saved)]] : []);
  const window = { location: { href:'https://example.com/',hash:'' }, history:{ replaceState:() => {} },
    localStorage:{getItem:(key)=>storage.get(key),setItem:(key,value)=>storage.set(key,value)} };
  return {document,window,get:document.getElementById,storage};
}
function data(id = '1', name = '5.b', week = '13') {
  return { success:true,view:'razredi',selected:{id,name},options:[{id:'1',name:'5.b'},{id:'2',name:'6.a'}],
    weeks:[{id:'13',label:'23.–29. 11.'},{id:'14',label:'30. 11.–6. 12.'}],week:{id:week,label:`Teden ${week}`},
    current_week:'13',notes:'Obvestilo',source_url:'https://urniki.easistent.com/urniki/test',
    days:Array.from({length:5},(_,i)=>({name:['Ponedeljek','Torek','Sreda','Četrtek','Petek'][i],date:`2026-11-${23+i}`,label:`${23+i}. 11.`,
      lessons:i===1 ? [] : [{period:'1. ura',time:'7:30 - 8:15',subject:`MAT ${name}`,details:['Učitelj, 12'],badges:['Nadomeščanje']}]})) };
}
const ok = (body) => ({ok:true,status:200,json:async()=>body});

async function run() {
  const ctx=setup(); const calls=[];
  const app=create(ctx.document,async(url)=>{calls.push(url);return ok(data());},ctx.window);
  app.init();
  assert.equal(calls.length,0,'Timetables must load only when opened');
  await ctx.get('timetableTab').click();
  assert.equal(ctx.get('menuView').hidden,true);
  assert.equal(ctx.get('timetableTab').attributes['aria-selected'],'true');
  assert.equal(ctx.get('timetableEntity').value,'1');
  assert.equal(JSON.parse(ctx.storage.get('school-timetable-selection')).entity,'1');
  ctx.get('timetableWeekdays').children[1].click();
  assert.match(ctx.get('timetableContent').textContent,/ni objavljenih ur/);
  ctx.get('timetableOverview').click();
  assert.equal(ctx.get('timetableContent').children.length,5);
  assert.match(ctx.get('timetableContent').textContent,/Nadomeščanje/);
  await ctx.get('timetableNext').click();
  assert.match(calls.at(-1),/week=14/);
  await ctx.get('timetableCurrent').click();
  assert.doesNotMatch(calls.at(-1),/week=/);
  ctx.get('menuTab').click();
  assert.equal(ctx.get('menuView').hidden,false);
  assert.equal(ctx.get('timetableView').hidden,true);

  const persisted=setup({view:'razredi',entity:'2'}); let persistedUrl;
  const persistedApp=create(persisted.document,async(url)=>{persistedUrl=url;return ok(data('2','6.a'));},persisted.window);
  persistedApp.init();await persistedApp.showTab(true);
  assert.match(persistedUrl,/entity=2/);
  assert.match(persisted.get('timetableStatus').textContent,/6.a/);

  const race=setup(); let resolveOld; let requests=0;
  const raceApp=create(race.document,async()=>{requests++; if(requests===2) return new Promise(resolve=>{resolveOld=resolve;});
    return ok(data(requests===1?'1':'2',requests===1?'5.b':'6.a'));},race.window);
  raceApp.init();await raceApp.showTab(true);
  race.get('timetableEntity').value='1';const old=race.get('timetableEntity').listeners.change();
  assert.equal(race.get('timetableContent').textContent,'','Old lessons must disappear while switching');
  race.get('timetableEntity').value='2';await race.get('timetableEntity').listeners.change();
  resolveOld(ok(data('1','OLD')));await old;
  race.get('timetableWeekdays').children[0].click();
  assert.match(race.get('timetableContent').textContent,/6.a/);
  assert.doesNotMatch(race.get('timetableContent').textContent,/OLD/);

  const safe=setup();const unsafe=data('1','<img src=x>');
  const safeApp=create(safe.document,async()=>ok(unsafe),safe.window);safeApp.init();await safeApp.showTab(true);
  safe.get('timetableWeekdays').children[0].click();
  assert.match(safe.get('timetableContent').textContent,/<img src=x>/);
  const broken=setup();let fail=false;
  const brokenApp=create(broken.document,async()=>{if(fail)throw new Error('offline');return ok(data());},broken.window);
  brokenApp.init();await brokenApp.showTab(true);fail=true;await broken.get('timetableRefresh').click();
  assert.equal(broken.get('timetableContent').textContent,'');
  assert.match(broken.get('timetableStatus').textContent,/offline/);
  assert.equal(broken.get('timetableContent').attributes['aria-busy'],'false');
  assert.equal(broken.get('timetableNotes').hidden,true);
  console.log('All timetable frontend tests passed.');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
