// New requests only. Existing reservation snapshots are never repriced.
export function maintenancePriceQuote(selection,extras={}){
 if(!selection)return null;
 const value=typeof selection==='string'?JSON.parse(selection):selection;
 const prices={opslagwax:[1495,1995],basis_wax:[1995,2495],basis_slijpen:[3495,3995],standaard_wax:[2500,3000],standaard_slijpen:[4500,5000],brons:[1995,2495],slijpen:[2495,2995],zilver:[3495,3995],goud:[4245,4745],platinum:[4995,5495]};
 let cents=0,cleaning=0;
 for(const [id,p]of Object.entries(value.p)){
  cents+=p.s*prices[id][0]+p.b*prices[id][1];
  for(const [count,wax,kind]of [[p.s,p.w,'s'],[p.b,p.bw||p.w,'b']]){
   if(wax==='performance')cents+=count*(kind==='s'?500:800);
   else if(['alpha','ultra'].includes(wax))cents+=count*(id.startsWith('basis_')||id.startsWith('standaard_')?(kind==='s'?500:800):250);
  }
  if(p.f&&!['goud','platinum','standaard_slijpen'].includes(id))cents+=(p.s+p.b)*800;
  if(p.u)cents+=1000;
  cents+=(p.d||0)*750+(p.r||0)*800+(p.c||0)*500;cleaning+=p.c||0;
 }
 cents+=Math.max(0,Number(extras.firstWaxCount||0)-cleaning)*500+Number(extras.waxstickCount||0)*1750;
 if(value.u&&Object.keys(value.e).length)cents+=1000;
 return{version:'2026-12-16-drie-behandelingen',currency:'EUR',knownTotalCents:cents,includesVat:true,requiresConfirmation:true,needsAssessment:Object.keys(value.e).length>0||Object.values(value.p).some(p=>p.r>0)};
}
