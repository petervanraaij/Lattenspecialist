import assert from 'node:assert/strict';
import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {maintenanceGuide} from './src/maintenance-guides.js';
import {maintenancePriceQuote} from './src/maintenance-pricing.js';
import {maintenanceFixture} from './maintenance-fixture.mjs';import {getWorkflow,materialPlans,definitionFor} from './src/inventory.js';
const context={window:{},Intl};vm.runInNewContext(readFileSync(new URL('../maintenance-selection.js',import.meta.url),'utf8'),context);
for(const w of ['beta','alpha','ultra','performance'])for(const c of [0,1]){const value={p:{zilver:{s:1,b:1,d:0,w,u:false,c}},e:{},u:false};assert.equal(Math.round(context.window.LATTEN_SELECTION.estimate(value).total*100),maintenancePriceQuote(value).knownTotalCents);}
for(const id of ['basis_wax','basis_slijpen','standaard_wax','standaard_slijpen']){
 const selection={p:{[id]:{s:1,b:0,w:'alpha',u:false,r:2}},e:{},u:false};
 assert.equal(Math.round(context.window.LATTEN_SELECTION.estimate(selection).total*100),maintenancePriceQuote(selection).knownTotalCents);
 const plan=materialPlans({maintenanceSelection:selection})[0];assert.equal(plan.options.extraCleaning,id.startsWith('standaard_'));assert.equal(plan.options.premiumIncluded,['basis_slijpen','standaard_slijpen'].includes(id));assert.equal(plan.options.repairCount,2);
 const steps=definitionFor({kind:plan.kind,package_code:plan.packageCode,wax_type:plan.waxType,selected_options:JSON.stringify({...plan.options,waxSku:plan.waxSku})});
 const codes=steps.map(s=>s.code);assert.equal(codes.includes('deep_clean'),id.startsWith('standaard_'));assert.equal(codes.includes('filing_premium'),['basis_slijpen','standaard_slijpen'].includes(id));assert.equal(codes.includes('filing'),false);assert.ok(codes.includes('repair'));
 assert.ok(codes.indexOf('base_wax')<codes.indexOf('wax'));
 if(id.startsWith('standaard_'))assert.ok(codes.indexOf('liquid_clean')<codes.indexOf('deep_clean')&&codes.indexOf('deep_clean')<codes.indexOf('base_wax'));
}
const storageSelection={p:{opslagwax:{s:1,b:1,w:'beta',u:false}},e:{},u:false};
assert.equal(maintenancePriceQuote(storageSelection).knownTotalCents,3500);
for(const plan of materialPlans({maintenanceSelection:storageSelection})){
 assert.equal(plan.options.storageWax,true);const material={kind:plan.kind,package_code:plan.packageCode,wax_type:plan.waxType,selected_options:JSON.stringify({...plan.options,waxSku:plan.waxSku})};
 const flow=definitionFor(material),wax=flow.find(step=>step.code==='wax');assert.ok(wax);assert.match(wax.instruction,/Niet afschrapen/);assert.deepEqual(wax.requiredItems,['24057','24580']);assert.ok(!flow.some(step=>step.code==='filing'||step.code==='filing_premium'||step.code==='deep_clean'));
 const guide=maintenanceGuide('wax',{...material,combinedWax:true});assert.match(guide.title,/Opslagwax/);assert.ok(guide.checks.some(c=>c.id==='storage_layer'));assert.ok(!guide.checks.some(c=>c.id==='finish'));assert.match(guide.steps.join(' '),/Schraap de opslagwax niet af/);
}
for(const w of ['beta','alpha','ultra','performance'])for(const bw of ['beta','alpha','ultra','performance']){
 const selection={p:{basis_wax:{s:2,b:1,d:1,w,bw,u:false}},e:{},u:false};
 const normalized=context.window.LATTEN_SELECTION.normalize(selection);assert.ok(normalized);assert.equal(Math.round(context.window.LATTEN_SELECTION.estimate(normalized).total*100),maintenancePriceQuote(normalized).knownTotalCents);
 const plans=materialPlans({maintenanceSelection:normalized});assert.equal(plans.length,3);assert.equal(plans[0].waxType,materialPlans({maintenanceSelection:{p:{basis_wax:{s:1,b:0,w,u:false}},e:{},u:false}})[0].waxType);assert.equal(plans[2].waxType,materialPlans({maintenanceSelection:{p:{basis_wax:{s:0,b:1,w:bw,u:false}},e:{},u:false}})[0].waxType);
}
const f=await maintenanceFixture();try{
 const ski=f.materials.find(m=>m.kind==='Ski'),row=()=>f.sql.prepare('SELECT * FROM materials WHERE id=?').get(ski.id);
 let flow=await getWorkflow(f.db,row());assert.ok(flow.steps.find(s=>s.code==='base_wax').order<flow.steps.find(s=>s.code==='wax').order);
 const oldBase=flow.steps.find(s=>s.code==='base_wax');f.sql.prepare('DELETE FROM maintenance_steps WHERE id=?').run(oldBase.id);f.sql.prepare('UPDATE maintenance_steps SET step_order=step_order-1 WHERE material_id=? AND step_order>?').run(ski.id,oldBase.order);flow=await getWorkflow(f.db,row());assert.equal(flow.steps.filter(s=>s.code==='base_wax').length,1);const ids=flow.steps.map(s=>s.id);assert.deepEqual((await getWorkflow(f.db,row())).steps.map(s=>s.id),ids);
 const yellow=flow.steps.find(s=>s.code==='deep_clean'),base=flow.steps.find(s=>s.code==='base_wax'),final=flow.steps.find(s=>s.code==='wax');
 const initial=sku=>Number(f.sql.prepare('SELECT on_hand FROM inventory_items WHERE sku=?').get(sku).on_hand),red=initial('24057'),gold=initial('24101');
 for(const [step,before,after]of [[yellow,150,148],[base,180,176],[final,148,145]]){
  f.sql.prepare("UPDATE maintenance_steps SET status='completed' WHERE material_id=? AND step_order<?").run(ski.id,step.order);
  const start=await f.call('/api/team/operations/steps/'+step.id+'/start','POST',{startWeight:before,guideVersion:step.guide.version},f.staff);assert.equal(start.status,200,JSON.stringify(start));
  const result=await f.call('/api/team/operations/steps/'+step.id+'/finish','POST',{endWeight:after,toolSkus:[],guideChecks:{version:step.guide.version,checkedIds:step.guide.checks.map(c=>c.id)}},f.staff);assert.equal(result.status,200,JSON.stringify(result));
 }
 assert.equal(initial('24057'),red-4);assert.equal(initial('24101'),gold-5);
 const usage=f.sql.prepare('SELECT step_id,sku,quantity FROM maintenance_usage WHERE material_id=?').all(ski.id);assert.ok(usage.some(x=>x.step_id===yellow.id&&x.quantity===2));assert.ok(usage.some(x=>x.step_id===final.id&&x.quantity===3));
 console.log('PASS shared prices red/extra yellow/blue/purple, optional cleaning; red base, cleaning yellow and final yellow recorded separately');
}finally{f.close();}
