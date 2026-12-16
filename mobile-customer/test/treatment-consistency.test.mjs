import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {maintenancePriceQuote} from '../../worker/src/maintenance-pricing.js';
const read=name=>readFile(new URL('../../'+name,import.meta.url),'utf8');
const [model,overview,booking,options,html,staff,staffCode]=await Promise.all(['maintenance-selection.js','treatment-overview.js','booking.js','service-options.js','afspraak.html','medewerkers.html','medewerkers-workflow.js'].map(read));
const change=(w,input,value)=>{input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));};
const tick=()=>new Promise(r=>setTimeout(r,10));
function page(t,source,url='https://lattenspecialist.nl/afspraak.html'){
 const dom=new JSDOM(source,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());const w=dom.window;w.eval(model);w.eval(overview);return{w,d:w.document};
}
test('practice preview and posted choice agree on extra wax and premium, with no customer billing',async t=>{
 const {w,d}=page(t,staff,'https://lattenspecialist.nl/medewerkers.html');w.LATTENSPECIALIST_BOOKING={endpoint:'https://example.invalid'};w.sessionStorage.setItem('ls-team-session','synthetic-session');const posts=[];w.fetch=async(url,config)=>{posts.push(JSON.parse(config.body));return{ok:false,json:async()=>({message:'Synthetic preview request captured'})};};w.eval(staffCode);const f=d.querySelector('#practiceForm');change(w,f.elements.finishWax,'ultra');assert.match(d.querySelector('#practiceTreatmentOverview').textContent,/UltraMix Blue/);assert.match(d.querySelector('#practiceTreatmentOverview').textContent,/geen klantfactuur/);f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(posts[0].finishWax,'ultra');assert.equal(posts[0].waxProtocol,'yellow-red');change(w,f.elements.activity,'filing');f.elements.premiumFiling.checked=true;f.elements.premiumFiling.dispatchEvent(new w.Event('change',{bubbles:true}));assert.match(d.querySelector('#practiceTreatmentOverview').textContent,/Racing File S/);assert.doesNotMatch(d.querySelector('#practiceTreatmentOverview').textContent,/UltraMix Blue/);f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(posts[1].premiumFiling,true);assert.equal(Object.hasOwn(posts[1],'finishWax'),false);
});
test('new offers and summaries distinguish included cleaning and extended edge tuning',async t=>{
 const {w,d}=page(t,html);w.eval(options);w.eval(booking);const f=d.querySelector('#requestForm');
 change(w,f.elements.package,'Tussen seizoen door bijvullen');assert.match(d.querySelector('#requestTreatmentOverview').textContent,/Belag polijsten/);let text=d.querySelector('#requestTreatmentOverview').textContent;assert.doesNotMatch(text,/Hot scraping|diamantvijlen/);
 change(w,f.elements.package,'Tussen seizoen door compleet');text=d.querySelector('#requestTreatmentOverview').textContent;assert.match(text,/Hot scraping/);assert.match(text,/Belag polijsten/);assert.doesNotMatch(text,/Volledig handmatig kanten slijpen/g);
 change(w,f.elements.package,'Seizoensklaar');assert.match(d.querySelector('#requestTreatmentOverview').textContent,/Volledig handmatig kanten slijpen/g);assert.match(d.querySelector('#requestSummary').textContent,/45,00/);
});
