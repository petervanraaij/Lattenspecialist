import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {readAndValidateLattenspecialist} from '../../worker/src/index.js';
const read=name=>readFile(new URL('../../'+name,import.meta.url),'utf8');
const [home,selection,choice,options,bookingHtml,booking]=await Promise.all(['onderhoud-kiezen.html','maintenance-selection.js','package-choice.js','service-options.js','afspraak.html','booking.js'].map(read));
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
const change=(w,el,value)=>{el.value=value;el.dispatchEvent(new w.Event('change',{bubbles:true}));};

function catalogue(t,url='https://lattenspecialist.nl/onderhoud-kiezen.html'){
 const dom=new JSDOM(home,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document;[selection,choice].forEach(code=>w.eval(code));
 return{w,d,next:()=>d.getElementById('packageRequest').href};
}
function appointment(t,url='https://lattenspecialist.nl/afspraak.html?pakket=Basis%20waxen'){
 const dom=new JSDOM(bookingHtml,{url,runScripts:'outside-only'});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document,posts=[];
 w.LATTENSPECIALIST_BOOKING={endpoint:'https://example.invalid',turnstileSiteKey:'synthetic-public-key'};
 w.turnstile={render:()=>1,getResponse:()=> 'synthetic-token',reset:()=>{}};
 w.fetch=async(url,config={})=>{assert.equal(config.method,'POST','No retired pickup-availability request is needed');posts.push(JSON.parse(config.body));return{ok:true,json:async()=>({ok:true,reference:'LS-2611-TEST01',confirmationSent:true})};};
 [selection,options,booking].forEach(code=>w.eval(code));d.querySelector('script[src*=turnstile]').dispatchEvent(new w.Event('load'));
 const f=d.getElementById('requestForm');f.elements.name.value='Fictieve klant';f.elements.phone.value='0612345678';f.elements.email.value='fixture@example.test';f.elements.privacyConsent.checked=true;
 change(w,f.elements.pickupDate,'In overleg');
 return{w,d,f,posts};
}
const submit=async page=>{page.f.dispatchEvent(new page.w.Event('submit',{bubbles:true,cancelable:true}));await tick();await tick();};
function twoWaxedSkis(t){const page=catalogue(t);change(page.w,page.d.getElementById('brons-ski'),'2');return page;}

test('Wednesday bringing preferences cross the Dutch year boundary without promising a collection date',t=>{
 const {w,f,d}=appointment(t),RealDate=w.Date;
 w.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-29T23:30:00Z']));}};
 w.LATTEN_SERVICE.dates(f.elements.pickupDate);
 const dates=[...f.elements.pickupDate.options].filter(o=>/^\d{4}-/.test(o.value));
 assert.equal(dates[0].value,'2027-01-06');
 for(const option of dates){assert.equal(new RealDate(option.value+'T12:00:00Z').getUTCDay(),3);assert.doesNotMatch(option.textContent,/ophalen|terug|retour/i);}
 assert.ok([...f.elements.pickupDate.options].some(o=>o.value==='In overleg'));
 change(w,f.elements.pickupDate,dates[0].value);
 assert.match(d.getElementById('requestSummary').textContent,/Brengen 2027-01-06; ophalen op afspraak/);
 assert.doesNotMatch(d.getElementById('requestSummary').textContent,/2027-01-13/);
});
test('waxstick is the only separate checkout extra and never duplicates included standard hot scraping',async t=>{
 const page=appointment(t,'https://lattenspecialist.nl/afspraak.html?pakket=Standaard%20waxen');assert.equal(page.f.elements.firstWaxCount.value,'0');assert.equal(page.f.elements.firstWaxCount.type,'hidden');
 change(page.w,page.f.elements.waxstickCount,'2');assert.match(page.d.querySelector('#reservationExtrasTotal').textContent,/59,95/);await submit(page);
 assert.equal(page.posts.length,1);assert.equal(readAndValidateLattenspecialist(page.posts[0]).data.priceQuote.knownTotalCents,5995);
});
test('invalid waxstick quantities cannot submit',async t=>{
 const page=appointment(t);for(const n of ['-1','1.5','21']){change(page.w,page.f.elements.waxstickCount,n);await submit(page);assert.equal(page.posts.length,0);}
});

test('first upcoming Wednesday is proposed and later choices survive regeneration',t=>{
 const {w,f}=appointment(t),RealDate=w.Date;w.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-16T10:00:00Z']));}};
 const select=f.elements.pickupDate;select.value='';w.LATTEN_SERVICE.dates(select);assert.equal(select.value,'2026-12-23');
 select.value='2026-12-30';w.LATTEN_SERVICE.dates(select);assert.equal(select.value,'2026-12-30');
 select.value='In overleg';w.LATTEN_SERVICE.dates(select);assert.equal(select.value,'In overleg');
});
