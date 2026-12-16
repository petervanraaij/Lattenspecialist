import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {maintenancePriceQuote} from '../../worker/src/maintenance-pricing.js';
import {materialPlans,definitionFor} from '../../worker/src/inventory.js';
test('five treatments have agreed totals and distinct complete/refresh/storage workplans',()=>{
 const ctx={window:{},Intl};vm.runInNewContext(readFileSync(new URL('../../maintenance-selection.js',import.meta.url),'utf8'),ctx);
 const m=ctx.window.LATTEN_SELECTION;
 assert.deepEqual(Object.keys(m.packages).slice(0,5),['standaard_slijpen','standaard_wax','basis_slijpen','basis_wax','opslagwax']);
 for(const [id,ski,board,clean,filing] of [['standaard_slijpen',45,50,true,true],['standaard_wax',25,30,true,false],['basis_slijpen',35,40,false,true],['basis_wax',19.95,24.95,false,false],['opslagwax',15,20,false,false]]){
  const value={p:{[id]:{s:1,b:1,w:'beta',d:0,u:false}},e:{},u:false};
  assert.equal(Math.round(m.estimate(value).total*100),Math.round((ski+board)*100));assert.equal(maintenancePriceQuote(value).knownTotalCents,Math.round((ski+board)*100));
  for(const plan of materialPlans({maintenanceSelection:value})){
   const steps=definitionFor({kind:plan.kind,package_code:plan.packageCode,wax_type:plan.waxType,selected_options:JSON.stringify({...plan.options,waxSku:plan.waxSku})});
   assert.equal(steps.some(s=>s.code==='deep_clean'),clean,id);assert.equal(steps.some(s=>s.code==='filing_premium'),filing,id);
   const wax=steps.find(s=>s.code==='wax');assert.match(wax.instruction,id==='opslagwax'?/Niet afschrapen/:/polijst/,id);
  }
 }
});
