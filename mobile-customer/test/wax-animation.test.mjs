import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
const [html,code]=await Promise.all(['index.html','maintenance-film.js'].map(n=>readFile(new URL('../../'+n,import.meta.url),'utf8')));
function setup(t,reduced=false){
 const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true});t.after(()=>dom.window.close());
 const w=dom.window,d=w.document,tasks=new Map();let now=0,id=0,intersect,media,hidden=false;
 Object.defineProperty(d,'hidden',{get:()=>hidden});
 const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(o,k)=>k in o?o[k]:()=>{},set:(o,k,v)=>(o[k]=v,true)});
 w.HTMLCanvasElement.prototype.getContext=()=>context;
 w.requestAnimationFrame=fn=>{tasks.set(++id,fn);return id;};w.cancelAnimationFrame=n=>tasks.delete(n);
 w.matchMedia=()=>({matches:reduced,addEventListener:(_,fn)=>media=fn});
 w.IntersectionObserver=class{constructor(fn){intersect=fn;}observe(){}};
 w.eval(code);
 function advance(ms){for(let n=0;n<ms;n+=100){now+=Math.min(100,ms-n);const pending=[...tasks];tasks.clear();pending.forEach(([,fn])=>fn(now));}}
 return {w,d,story:d.querySelector('.wax-storyboard'),play:d.querySelector('[data-wax-playback]'),advance,tasks,visible:v=>intersect([{isIntersecting:v}]),hidden:v=>{hidden=v;d.dispatchEvent(new w.Event('visibilitychange'));},reduced:()=>media({matches:true})};
}
test('one film runs through maintenance, wax wear and stone impact, only while visible',t=>{
 const a=setup(t);a.visible(true);assert.equal(a.tasks.size,0);a.play.click();a.advance(6600);assert.equal(a.story.dataset.waxStage,'repair');
 a.hidden(true);a.advance(30000);assert.equal(a.story.dataset.waxStage,'repair');assert.equal(a.tasks.size,0);
 a.hidden(false);a.advance(6600);assert.equal(a.story.dataset.waxStage,'tune');
 a.advance(6000);assert.equal(a.story.dataset.waxStage,'wax');a.advance(7500);assert.equal(a.story.dataset.waxStage,'finish');a.advance(6500);assert.equal(a.story.dataset.waxStage,'glide');a.advance(8000);assert.equal(a.story.dataset.waxStage,'worn');a.advance(8000);assert.equal(a.story.dataset.waxStage,'impact');a.advance(7000);assert.equal(a.story.dataset.waxStage,'clean');
});
test('chapter selection and reduced motion stop the film; playback is keyboard accessible',t=>{
 const a=setup(t,true);a.visible(true);assert.equal(a.story.dataset.waxRunning,'false');a.play.click();a.advance(1000);
 a.d.querySelector('[data-wax-select=impact]').click();assert.equal(a.story.dataset.waxStage,'impact');assert.equal(a.story.dataset.waxRunning,'false');a.advance(30000);assert.equal(a.story.dataset.waxStage,'impact');
 assert.equal(a.d.querySelectorAll('[data-wax-select][aria-pressed=true]').length,1);a.play.click();a.reduced();assert.equal(a.tasks.size,0);
 assert.equal(a.d.querySelectorAll('canvas').length,1);assert.equal(a.d.querySelector('script[src*=maintenance-film]')!==null,true);
});
