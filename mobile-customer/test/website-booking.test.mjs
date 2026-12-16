import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const read = name => readFile(new URL('../../'+name,import.meta.url),'utf8');
const [html,code,home,choice,metrics,selection,serviceOptions] = await Promise.all(['afspraak.html','booking.js','onderhoud-kiezen.html','package-choice.js','website-metrics.js','maintenance-selection.js','service-options.js'].map(read));
const turn=()=>new Promise(resolve=>setTimeout(resolve,25));
async function setup(t, {url='https://lattenspecialist.nl/afspraak.html',confirmationSent=true,fail=false}={}) {
 const dom=new JSDOM(html,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document,posts=[];
 w.LATTENSPECIALIST_BOOKING={endpoint:'https://api.example',turnstileSiteKey:'public-test'};
 w.turnstile={render:()=>1,getResponse:()=> 'test-token',reset:()=>{}};
 w.fetch=async (url,options={})=>{
  if(options.method==='POST') {posts.push(JSON.parse(options.body)); await turn();return {ok:!fail,json:async()=>fail?{message:'Tijdelijk niet beschikbaar'}:{ok:true,reference:'LS-2609-ABC234',confirmationSent}};}
  return {ok:true,json:async()=>({dates:['2099-12-12','2099-12-13']})};
 };
 w.eval(selection);w.eval(serviceOptions);w.eval(code);d.querySelector('script[src*="turnstile/v0"]').dispatchEvent(new w.Event('load'));await turn();
 return {w,d,f:d.querySelector('form'),posts};
}
const change=(w,input,value)=>{input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));};
function complete(w,f) {
 change(w,f.elements.package,'Basis waxen & slijpen');change(w,f.elements.logistics,'Zelf brengen en zelf ophalen');change(w,f.elements.pickupDate,'In overleg');
 f.elements.name.value='Voorbeeld';f.elements.phone.value='0612345678';f.elements.email.value='test@example.com';f.elements.privacyConsent.checked=true;
}
const submit=(w,f)=>f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
function homepage(t,url='https://lattenspecialist.nl/onderhoud-kiezen.html') {
 const dom=new JSDOM(home,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.eval(selection);w.eval(choice);
 return {w,d,model:w.LATTEN_SELECTION};
}
const chosen=d=>JSON.parse(new URL(d.querySelector('#packageRequest').href).searchParams.get('keuze'));
const waxChoices={beta:'Holmenkol BetaMix Red (standaard inbegrepen)',alpha:'Holmenkol AlphaMix Yellow (+ € 2,50)',ultra:'Holmenkol UltraMix Blue (+ € 2,50)',performance:'Performance Wax (ski + € 5,00 · snowboard + € 7,50)'};

const ids=['basis_wax','basis_slijpen','standaard_wax','standaard_slijpen'];
test('five offers include storage wax and every link opens the preselected reservation',async t=>{
 const {d}=homepage(t);const landing=new JSDOM(await read('index.html'));t.after(()=>landing.window.close());
 assert.deepEqual([...d.querySelectorAll('[data-package] .price-row strong')].map(e=>e.textContent),['€ 19,95','€ 24,95','€ 34,95','€ 39,95','€ 24,95','€ 29,95','€ 42,45','€ 47,45','€ 14,95','€ 19,95']);assert.equal(d.querySelectorAll('[data-package]').length,5);assert.equal(d.querySelectorAll('.package-grid--packages > [data-package]').length,5);
 assert.equal(landing.window.document.querySelectorAll('.offer-grid--packages > .offer-card').length,5);
 for(const id of ids){const card=landing.window.document.querySelector(`[data-offer-card=${id}]`);const link=new URL(card.querySelector('a').getAttribute('href'),'https://lattenspecialist.nl');assert.equal(link.pathname,'/afspraak.html');assert.equal(link.searchParams.get('pakket'),Object.values({basis_wax:'Basis waxen',basis_slijpen:'Basis waxen & slijpen',standaard_wax:'Standaard waxen',standaard_slijpen:'Standaard waxen & slijpen'})[ids.indexOf(id)]);}
 assert.equal(d.querySelectorAll('[name=homepageCleaning],[name=homepagePremium]').length,0);
 assert.equal(chosen(d),null);
});
test('all four treatments price every wax, repairs and both materials identically on client and server',async t=>{
 const {model}=homepage(t);const {maintenancePriceQuote}=await import('../../worker/src/maintenance-pricing.js');
 const prices=[[1995,2495],[3495,3995],[2495,2995],[4245,4745]];
 for(const [i,id]of ids.entries())for(const w of ['beta','alpha','ultra','performance'])for(const kind of ['s','b']){
  const value=model.normalize({p:{[id]:{s:kind==='s'?1:0,b:kind==='b'?1:0,w,u:false,r:2}},e:{},u:false});
  const expected=prices[i][kind==='s'?0:1]+1500+(w==='beta'?0:kind==='s'?500:750);
  assert.equal(Math.round(model.estimate(value).total*100),expected);
  assert.equal(maintenancePriceQuote(value).knownTotalCents,expected);
 }
});
test('mixed selection transfers repairs, wax, bindings and rush to one valid request without double charging',async t=>{
 const {w,d,model}=homepage(t);
 change(w,d.querySelector('#basis_wax-ski'),'2');change(w,d.querySelector('#basis_wax-repairs'),'3');
 change(w,d.querySelector('#standaard_slijpen-snowboard'),'1');change(w,d.querySelector('#standaard_slijpen-bindings'),'1');
 const standard=d.querySelector('[data-package=standaard_slijpen]');change(w,standard.querySelector('[name=homepageWax]'),'ultra');standard.querySelector('[name=homepageUrgent]').click();
 const value=chosen(d);assert.equal(model.estimate(value).total,134.85);
 const page=await setup(t,{url:d.querySelector('#packageRequest').href});complete(page.w,page.f);page.f.elements.waxstickCount.value='1';page.f.elements.notes.value='Graag vooraf bellen.';
 submit(page.w,page.f);await turn();await turn();assert.equal(page.posts.length,1,page.d.querySelector('#bookingStatus').textContent);
 assert.deepEqual(JSON.parse(page.posts[0].maintenanceSelection),value);assert.equal(page.posts[0].firstWaxCount||0,0);assert.equal(Number(page.posts[0].waxstickCount),1);
 const {readAndValidateLattenspecialist}=await import('../../worker/src/index.js');const record=readAndValidateLattenspecialist(page.posts[0]).data;
 assert.equal(record.priceQuote.knownTotalCents,15235);assert.match(record.notes,/Graag vooraf bellen/);
 const restored=homepage(t,page.d.querySelector('#editMaintenanceSelection').href);assert.deepEqual(chosen(restored.d),value);
});
test('new direct bookings submit a structured package with included standard cleaning and no optional surcharge',async t=>{
 for(const [id,name]of Object.entries({basis_wax:'Basis waxen',basis_slijpen:'Basis waxen & slijpen',standaard_wax:'Standaard waxen',standaard_slijpen:'Standaard waxen & slijpen'})){
  const page=await setup(t,{url:'https://lattenspecialist.nl/afspraak.html?pakket='+encodeURIComponent(name)});complete(page.w,page.f);change(page.w,page.f.elements.package,name);submit(page.w,page.f);await turn();await turn();
  assert.equal(page.posts.length,1);const value=JSON.parse(page.posts[0].maintenanceSelection);assert.ok(value.p[id]);assert.equal(value.p[id].c,undefined);assert.equal(page.posts[0].firstWaxCount||0,0);
 }
});
test('invalid counts cannot create a partial order; bindings clamp when boards are removed',t=>{
 const {w,d,model}=homepage(t);change(w,d.querySelector('#basis_wax-snowboard'),'2');change(w,d.querySelector('#basis_wax-bindings'),'2');change(w,d.querySelector('#basis_wax-snowboard'),'1');assert.equal(chosen(d).p.basis_wax.d,1);
 change(w,d.querySelector('#basis_wax-ski'),'20');assert.equal(d.querySelector('#packageRequest').getAttribute('aria-disabled'),'true');
 assert.equal(model.normalize({p:{standaard_wax:{s:1,b:0,w:'beta',u:false,c:1}},e:{},u:false}),null);
});
test('rental is absent from public pages, the form, customer app, sitemap and old entry pages',async t=>{
 for(const name of ['index.html','onderhoud-kiezen.html','afspraak.html','service.html','app.html','sitemap.xml','dakkoffer.html','verhuur.html']){
  const source=await read(name);assert.doesNotMatch(source,/dakkoffer|huurvoorwaarden|value="Verhuur"/i,name);
 }
 const page=await setup(t,{url:'https://lattenspecialist.nl/afspraak.html?dienst=verhuur'});assert.equal(page.d.querySelector('[name=service]:checked').value,'Onderhoud');
 assert.equal(page.d.querySelector('#rentalFields').hidden,true);
});

test('storage wax uses its own price, survives mixed booking and does not offer a finishing wax',async t=>{
 const page=homepage(t);change(page.w,page.d.querySelector('#opslagwax-ski'),'1');change(page.w,page.d.querySelector('#opslagwax-snowboard'),'1');const value=chosen(page.d);assert.equal(page.model.estimate(value).total,34.9);assert.equal(value.p.opslagwax.w,'beta');
 const book=await setup(t,{url:page.d.querySelector('#packageRequest').href});complete(book.w,book.f);submit(book.w,book.f);await turn();await turn();assert.equal(book.posts.length,1);const {readAndValidateLattenspecialist}=await import('../../worker/src/index.js');assert.equal(readAndValidateLattenspecialist(book.posts[0]).data.priceQuote.knownTotalCents,3490);assert.match(book.posts[0].notes || book.posts[0].message || JSON.stringify(book.posts[0]),/waxlaag blijft zitten/);
 const direct=await setup(t,{url:'https://lattenspecialist.nl/afspraak.html?pakket=Opslagwax&wax=performance'});assert.equal(direct.f.elements.package.value,'Opslagwax');assert.equal(direct.f.elements.performanceWax.disabled,true);change(direct.w,direct.f.elements.pickupDate,'In overleg');direct.f.elements.name.value='Opslag test';direct.f.elements.phone.value='0612345678';direct.f.elements.email.value='test@example.test';direct.f.elements.privacyConsent.checked=true;submit(direct.w,direct.f);await turn();await turn();assert.equal(direct.posts.length,1);assert.equal(readAndValidateLattenspecialist(direct.posts[0]).data.priceQuote.knownTotalCents,1495);
 const invalid={p:{opslagwax:{s:1,b:0,w:'performance',u:false}},e:{},u:false};assert.equal(page.model.normalize(invalid),null);
});

test('mixed waxes survive the advanced selection editor without changing price',t=>{
 const value={p:{basis_wax:{s:1,b:1,d:1,w:'beta',bw:'ultra',u:false}},e:{},u:false};const page=homepage(t,'https://lattenspecialist.nl/onderhoud-kiezen.html?keuze='+encodeURIComponent(JSON.stringify(value)));const actual=chosen(page.d);assert.equal(actual.p.basis_wax.bw,'ultra');assert.equal(page.model.estimate(actual).total,59.9);
});
