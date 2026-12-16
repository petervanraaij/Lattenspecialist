import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const read=name=>readFile(new URL('../../'+name,import.meta.url),'utf8');
const [html,model,manual,beheer]=await Promise.all(['beheer.html','maintenance-selection.js','manual-maintenance.js','beheer.js'].map(read));
const tick=()=>new Promise(r=>setTimeout(r,25));
async function setup(t,records=[]){
 const dom=new JSDOM(html,{url:'https://lattenspecialist.nl/beheer.html',runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window,d=w.document,posts=[];
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.LATTENSPECIALIST_BOOKING={endpoint:'https://fixture.invalid'};w.sessionStorage.setItem('lattenspecialist-admin-token','synthetic');
 w.fetch=async(url,options={})=>{let result={dates:[]};if(new URL(url).pathname==='/api/admin/reservations')result={records};if(options.method==='PATCH'){const raw=JSON.parse(options.body);posts.push(raw);result={record:{...records[0],...raw,closedAt:raw.closed?'2026-12-16T10:00:00Z':null}};}return{ok:true,status:200,json:async()=>result};};
 w.eval(model);w.eval(manual);w.eval(beheer);await tick();await tick();return{w,d,posts};
}
test('widget shortcuts prefill the requested material with a current package',async t=>{
 const {w,d}=await setup(t);for(const material of ['Ski','Snowboard']){w.dispatchEvent(new w.CustomEvent('lattenspecialist:new-request',{detail:{material}}));const card=d.querySelector('[data-manual-package=standaard_slijpen]');assert.equal(card.open,true);assert.equal(card.querySelector('[data-count=s]').value,material==='Ski'?'1':'0');assert.equal(card.querySelector('[data-count=b]').value,material==='Snowboard'?'1':'0');assert.equal(d.querySelector('[data-manual-package=brons]').hidden,true);}
});
test('a received request can be closed directly without photos or a workplan',async t=>{
 const {d,posts}=await setup(t,[{reference:'LS-2612-ABC234',name:'Fictieve klant',phone:'0612345678',service:'Onderhoud',material:'Ski',amount:'1',package:'Basis waxen',currentStep:3,plannedMinutes:60,waxType:'Nog te bepalen',revision:0}]);
 const button=d.querySelector('[data-simple-close]');assert.ok(button);button.click();await tick();await tick();assert.equal(posts.length,1);assert.equal(posts[0].closed,true);assert.ok(d.querySelector('[data-reference]').textContent.includes('Afgemeld'));
});
test('manual selection preserves different ski and snowboard wax for one package',t=>{
 const dom=new JSDOM('<form><input type="checkbox" name="urgent"><div id="manualMaintenanceSelection"></div></form>',{runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;w.eval(model);w.eval(manual);const editor=w.LattenManualSelection.mount(w.document.querySelector('form'));
 editor.set({p:{basis_wax:{s:1,b:1,d:1,w:'beta',bw:'performance',u:false}},e:{},u:false});const value=editor.get().selection;assert.equal(value.p.basis_wax.bw,'performance');assert.equal(w.LATTEN_SELECTION.estimate(value).total,60.4);
});
