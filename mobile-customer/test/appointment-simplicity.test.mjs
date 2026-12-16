import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {readAndValidateLattenspecialist} from '../../worker/src/index.js';

const read=name=>readFile(new URL('../../'+name,import.meta.url),'utf8');
const [html,model,options,booking]=await Promise.all(['afspraak.html','maintenance-selection.js','service-options.js','booking.js'].map(read));
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const change=(w,input,value)=>{input.value=value;input.dispatchEvent(new w.Event('change',{bubbles:true}));};

function setup(t,url='https://lattenspecialist.nl/afspraak.html'){
 const dom=new JSDOM(html,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document,posts=[];
 w.LATTENSPECIALIST_BOOKING={endpoint:'https://fixture.invalid',turnstileSiteKey:'synthetic-public-key'};
 w.turnstile={render:()=>1,getResponse:()=> 'synthetic-token',reset:()=>{}};
 w.fetch=async(url,config={})=>{if(config.method==='POST')posts.push(JSON.parse(config.body));return{ok:true,json:async()=>({ok:true,reference:'LS-2611-TEST23'})};};
 [model,options,booking].forEach(code=>w.eval(code));
 d.querySelector('script[src*=turnstile]').dispatchEvent(new w.Event('load'));
 const f=d.querySelector('#requestForm');f.elements.name.value='Fictieve klant';f.elements.phone.value='0612345678';f.elements.privacyConsent.checked=true;
 return{w,d,f,posts};
}

test('maintenance books a bringing preference without holiday details or an invented collection date',async t=>{
 const {w,d,f,posts}=setup(t);
 for(const name of ['skidate','destination','conditions'])assert.equal(f.elements[name],undefined);
 assert.equal(f.elements.pickupDate.selectedIndex,1);
 assert.doesNotMatch(d.querySelector('#maintenancePlanningFields').textContent,/komend weekend|woensdag erop|eerste skidag/i);
 change(w,f.elements.package,'Tussen seizoen door bijvullen');change(w,f.elements.waxstickCount,'1');
 const date=[...f.elements.pickupDate.options].find(o=>/^\d{4}-\d{2}-\d{2}$/.test(o.value)).value;
 change(w,f.elements.pickupDate,date);
 const summary=d.getElementById('requestSummary').textContent;
 assert.match(summary,/ophalen op afspraak/);assert.doesNotMatch(summary,/Eerste skidag|Bestemming:|Omstandigheden:/);
 assert.match(summary,/37,45/);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();
 assert.equal(posts.length,1,d.getElementById('bookingStatus').textContent);
 for(const name of ['skidate','destination','conditions'])assert.equal(Object.hasOwn(posts[0],name),false);
 assert.match(posts[0].notes,new RegExp(`Brengen ${date}; ophalen op afspraak`));
 assert.equal(readAndValidateLattenspecialist(posts[0]).data.notes,posts[0].notes.replace(/\s+/g,' ').trim());
});

test('legacy package and rush links still submit while stale embedded trip fields are discarded',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Standaard%20waxen%20%26%20slijpen&spoed=1');
 assert.equal(f.elements.package.value,'Seizoensklaar');assert.match(f.elements.urgent.value,/in overleg/);
 for(const [name,value] of Object.entries({skidate:'1999-01-01',destination:'Oude bestemming',conditions:'Koud'})){
  const input=d.createElement('input');input.type='hidden';input.name=name;input.value=value;f.append(input);
 }
 change(w,f.elements.pickupDate,'In overleg');
 assert.doesNotMatch(d.getElementById('requestSummary').textContent,/Oude bestemming|1999|Omstandigheden:/);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();
 assert.equal(posts.length,1);assert.equal(posts[0].package,'Seizoensklaar');assert.match(posts[0].urgent,/in overleg/);
 for(const name of ['skidate','destination','conditions'])assert.equal(Object.hasOwn(posts[0],name),false);
});

test('retired rental links retain maintenance planning and cannot request rental',t=>{
 const {d,f}=setup(t,'https://lattenspecialist.nl/afspraak.html?dienst=verhuur');assert.equal(f.elements.pickupDate.selectedIndex,1);assert.equal(f.querySelector('[name=service][value=Verhuur]'),null);assert.equal(f.elements.rentfrom.disabled,true);
});

test('direct reservation needs only contact details and consent, with optional choices collapsed',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Standaard%20waxen');
 assert.equal(f.querySelectorAll('.step-next,.step-back,.form-progress').length,0);
 assert.equal(d.querySelector('.booking-options').open,false);
 assert.equal(f.elements.name.closest('fieldset').hidden,false);
 assert.equal(f.elements.pickupDate.selectedIndex,1);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();
 assert.equal(posts.length,1);assert.match(posts[0].notes,/Brengen \d{4}-\d{2}-\d{2}; ophalen op afspraak/);const record=readAndValidateLattenspecialist(posts[0]).data;
 assert.equal(record.priceQuote.knownTotalCents,2500);assert.equal(posts[0].pickupDate,'In overleg');
});

test('two material rows price and submit ski pairs and snowboards together',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');
 change(w,f.elements.skiCount,'2');change(w,f.elements.snowboardCount,'1');
 assert.match(d.querySelector('#reservationExtrasTotal').textContent,/72,35/);
 assert.equal(f.elements.material.value,'Meerdere / combinatie');assert.equal(f.elements.amount.value,'3');
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();
 assert.equal(posts.length,1);const value=JSON.parse(posts[0].maintenanceSelection);assert.equal(value.p.basis_wax.s,2);assert.equal(value.p.basis_wax.b,1);
 assert.equal(readAndValidateLattenspecialist(posts[0]).data.priceQuote.knownTotalCents,7235);
});
test('material counts require at least one item and at most twenty, with no fractional or negative amounts',t=>{
 const {w,f}=setup(t);for(const [ski,board]of [['0','0'],['20','1'],['-1','1'],['1.5','0']]){change(w,f.elements.skiCount,ski);change(w,f.elements.snowboardCount,board);assert.equal(f.checkValidity(),false);}
 change(w,f.elements.skiCount,'0');change(w,f.elements.snowboardCount,'2');change(w,f.elements.package,'Tussen seizoen door bijvullen');assert.equal(f.checkValidity(),true);assert.equal(f.elements.material.value,'Snowboard');
});

test('snowboard bindings default on, opt out is free, and zero boards cannot charge bindings',async t=>{
 for(const selected of [true,false]){const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');
 assert.equal(d.querySelector('#snowboardBindingsField').hidden,true);assert.equal(f.elements.snowboardBindings.disabled,true);
 change(w,f.elements.skiCount,'0');change(w,f.elements.snowboardCount,'2');assert.equal(d.querySelector('#snowboardBindingsField').hidden,false);assert.equal(f.elements.snowboardBindings.checked,true);
 f.elements.snowboardBindings.checked=selected;f.elements.snowboardBindings.dispatchEvent(new w.Event('change',{bubbles:true}));
 assert.match(d.querySelector('#reservationExtrasTotal').textContent,selected?/64,90/:/49,90/);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();assert.equal(posts.length,1);
 assert.equal(JSON.parse(posts[0].maintenanceSelection).p.basis_wax.d,selected?2:0);assert.equal(readAndValidateLattenspecialist(posts[0]).data.priceQuote.knownTotalCents,selected?6490:4990);}
 const {w,d,f}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');change(w,f.elements.snowboardCount,'1');change(w,f.elements.snowboardCount,'0');assert.equal(d.querySelector('#snowboardBindingsField').hidden,true);assert.match(d.querySelector('#reservationExtrasTotal').textContent,/19,95/);
});

test('each material keeps its own package and the server receives both with correct binding charges',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');
 change(w,f.elements.snowboardCount,'1');change(w,f.elements.skiPackage,'Tussen seizoen door bijvullen');change(w,f.elements.snowboardPackage,'Seizoensklaar');
 assert.equal(f.elements.skiPackage.value,'Tussen seizoen door bijvullen');assert.equal(f.elements.package.value,'Meerdere pakketten / losse werkzaamheden');assert.match(d.querySelector('#reservationExtrasTotal').textContent,/77,45/);
 change(w,f.elements.skiCount,'2');assert.equal(f.elements.snowboardPackage.value,'Seizoensklaar');assert.match(d.querySelector('#reservationExtrasTotal').textContent,/97,40/);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();assert.equal(posts.length,1);const value=JSON.parse(posts[0].maintenanceSelection);
 assert.equal(value.p.basis_wax.s,2);assert.equal(value.p.basis_wax.b,0);assert.equal(value.p.standaard_slijpen.b,1);assert.equal(value.p.standaard_slijpen.d,1);assert.equal(readAndValidateLattenspecialist(posts[0]).data.priceQuote.knownTotalCents,9740);
});
test('both materials can choose complete cleaning without sharpening',async t=>{
 const {w,d,f}=await setup(t);change(w,f.elements.skiPackage,'Tussen seizoen door compleet');change(w,f.elements.snowboardCount,'1');change(w,f.elements.snowboardPackage,'Tussen seizoen door compleet');f.elements.snowboardBindings.checked=false;f.elements.snowboardBindings.dispatchEvent(new w.Event('change',{bubbles:true}));assert.match(d.querySelector('#requestSummary').textContent,/55,00/);
});

test('only material rows with a quantity require a package',t=>{
 const {w,f}=setup(t);assert.equal(f.checkValidity(),false);change(w,f.elements.skiPackage,'Tussen seizoen door bijvullen');assert.equal(f.checkValidity(),true);
 change(w,f.elements.snowboardCount,'1');assert.equal(f.checkValidity(),false);change(w,f.elements.snowboardPackage,'Tussen seizoen door compleet');assert.equal(f.checkValidity(),true);
 change(w,f.elements.snowboardCount,'0');assert.equal(f.elements.snowboardPackage.disabled,true);change(w,f.elements.snowboardCount,'1');assert.equal(f.elements.snowboardPackage.value,'Tussen seizoen door compleet');
});

test('same package can have different ski and snowboard wax, with matching server prices and workshop plans',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');change(w,f.elements.snowboardCount,'1');change(w,f.elements.skiWax,'beta');change(w,f.elements.snowboardWax,'performance');
 assert.equal(f.elements.skiWax.value,'beta');assert.match(d.querySelector('#reservationExtrasTotal').textContent,/60,40/);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();assert.equal(posts.length,1);const value=JSON.parse(posts[0].maintenanceSelection);assert.equal(value.p.basis_wax.w,'beta');assert.equal(value.p.basis_wax.bw,'performance');assert.equal(readAndValidateLattenspecialist(posts[0]).data.priceQuote.knownTotalCents,6040);
 const {materialPlans}=await import('../../worker/src/inventory.js');const plans=materialPlans(posts[0]);assert.match(plans.find(p=>p.kind==='Ski').waxType,/BetaMix/);assert.match(plans.find(p=>p.kind==='Snowboard').waxType,/Performance/);assert.match(posts[0].notes,/sb: Perf/);
});


test('booking requires no email and shows the request code with phone follow-up',async t=>{
 const {w,d,f,posts}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen');assert.equal(f.elements.email,undefined);
 f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));for(let i=0;i<20&&d.querySelector('#bookingConfirmation').hidden;i++)await tick();
 assert.equal(posts.length,1);assert.equal(readAndValidateLattenspecialist(posts[0]).data.email,'');assert.equal(d.querySelector('#confirmationReference').textContent,'LS-2611-TEST23');assert.match(d.querySelector('#confirmationDelivery').textContent,/telefoonnummer/);assert.doesNotMatch(d.querySelector('#confirmationDelivery').textContent,/kon niet/);
});

test('Na het seizoen hides finish wax for its own material only',async t=>{
 const {w,f,d}=setup(t,'https://lattenspecialist.nl/afspraak.html?pakket=Na%20het%20seizoen');
 assert.equal(f.elements.skiPackage.value,'Na het seizoen');assert.equal(f.elements.skiWax.disabled,true);
 change(w,f.elements.snowboardCount,'1');change(w,f.elements.snowboardPackage,'Tussen seizoen door opfrissen');assert.equal(f.elements.snowboardWax.disabled,false);
 assert.match(d.querySelector('#reservationExtrasTotal').textContent,/62,50/);
});
