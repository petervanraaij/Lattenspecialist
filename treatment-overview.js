(() => {
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const price = value => Number(value).toLocaleString('nl-NL',{style:'currency',currency:'EUR'});
  const rates = () => window.LATTEN_SELECTION.treatmentPrices;
  const waxes = {alpha:['AlphaMix Yellow','Voor zachte, nieuwe sneeuw'],ultra:['UltraMix Blue','Voor koude, oudere sneeuw'],performance:['Performance Purple','Voor de fijnproever: onze meest luxe waxafwerking, als extra op de rode basis. Slijtvaste wax voor sneeuw van 0 tot -12 °C, met weinig vuilopname']};
  const skuKey = value => ({'24101':'alpha','24121':'ultra','27933':'performance','24057':'beta'})[String(value)] || '';
  const filing = ['Edge Tuning: staalkanten controleren.','Handmatig slijpen op de afgesproken hoek.','Bramen verwijderen, kanten tunen en het resultaat nalopen.'];
  const waxing = ['Normale voorbereiding: belag beoordelen, afnemen en borstelen.','Hot Waxing: BetaMix Red als warme basiswax aanbrengen.','Afkoelen en overtollige wax afschrapen.','Base Brushing & Finishing: bestaande structuur vrijborstelen en belag polijsten.'];
  function group(scope) {
    const standard=[],extra=[];
    if(scope.storage)return{title:scope.title||'Opslagwax',standard:['Belag reinigen en voorzien van een beschermende opslagwax.','De waxlaag blijft zitten tijdens de opslag.','Vóór de volgende wintersport moet de opslaglaag nog worden afgewerkt.'],extra:[]};
    if(scope.tier){
      if(scope.tier==='standaard')standard.push('Hot scraping: intensieve waxreiniging om oude waxresten en vervuiling zoveel mogelijk te verwijderen.');
      standard.push('Belag zorgvuldig schoonmaken en voorbereiden op de waxbeurt.');
      standard.push('Verzorgen met Holmenkol BetaMix hotwax, zorgvuldig afwerken en de bestaande structuur vrijborstelen.');
      if(scope.tier==='standaard')standard.push('Belag polijsten: extra polijstafwerking van het glijvlak.');
      if(scope.filing)standard.push(scope.tier==='standaard'?'Uitgebreide handmatige kantentuning, met hoogwaardige racing-diamantvijlen voor een extra fijne kantenafwerking.':'Kanten op de afgesproken hoek slijpen en zorgvuldig afwerken voor grip en controle.');
    }
    if(!scope.tier&&scope.filing)standard.push(...filing);
    if(!scope.tier&&scope.wax)standard.push(...waxing);
    if(scope.structure&&!scope.wax)standard.push('Base Brushing & Finishing: bestaande structuur vrijborstelen en belag polijsten.');
    if(scope.repair)standard.push('Afgesproken kleine, oppervlakkige belagreparaties beoordelen, vullen en vlak afwerken.');
    if(!scope.tier&&scope.premiumIncluded)standard.push('Premium slijpen inbegrepen: na de basisbewerking fijn afwerken met Racing File S en World Cup-diamant medium, op dezelfde afgesproken hoek.');
    if(!scope.tier&&scope.premium&&!scope.premiumIncluded)extra.push({title:'Premium slijpen',fee:price(rates().premiumFiling)+' per materiaal',steps:['Na de standaardbewerking fijn afwerken met Racing File S.','Resterende bramen nalopen met World Cup-diamant medium.','Dezelfde afgesproken hoek aanhouden; geen automatische hoekwijziging.']});
    if(waxes[scope.finishWax])extra.push({title:'Extra eindwax · '+waxes[scope.finishWax][0],fee:scope.tier||scope.finishWax==='performance'?'ski’s '+price(rates().purpleSki)+' · snowboard '+price(rates().purpleSnowboard):price(rates().extraEndWax)+' per materiaal',steps:['Eerst de rode basis aanbrengen, laten afkoelen en overtollige wax afschrapen. Base Brushing & Finishing: bestaande structuur vrijborstelen en belag polijsten.','Daarna de gekozen eindwax aanbrengen, laten afkoelen en overtollige wax afschrapen. Base Brushing & Finishing: bestaande structuur vrijborstelen en belag polijsten.',waxes[scope.finishWax][1]+'.']});
    if(scope.intensive)extra.push({title:'Hot Scraping – intensieve warmwaxreiniging',fee:price(rates().intensiveCleaning)+' per materiaal',steps:['Een vrijwillige aanvulling die je vooraf zelf kiest; normale voorbereiding blijft inbegrepen.','Bij Hot Scraping brengen we warme reinigingswax aan en schrapen we die af terwijl de wax nog warm is. Zo nemen we extra vuil en oude waxresten mee vóór de nieuwe waxbeurt.']});
    if(scope.tier)extra.filter(item=>item.title.startsWith('Extra eindwax')).forEach(item=>{item.steps=['Extra eindwax bovenop de BetaMix-basis, met een verzorgde borstelafwerking.',waxes[scope.finishWax][1]+'.'];});
    if(scope.tier==='basis')extra.forEach(item=>{item.steps=item.steps.map(step=>step.replace(' en polijsten we het belag','').replace(' en belag polijsten',''));});
    return {title:scope.title||'Gekozen behandeling',standard,extra,training:!!scope.training,yellowPractice:!!scope.yellowPractice};
  }
  function selection(value,{intensiveCount=0}={}) {
    if(!value)return[];
    const groups=Object.entries(value.p||{}).flatMap(([id,item])=>item.bw?[[id,{...item,b:0}],[id,{...item,s:0,w:item.bw}]]:[[id,item]]).filter(([,item])=>item.s+item.b>0).map(([id,item])=>group({title:window.LATTEN_SELECTION.packages[id],storage:id==='opslagwax',tier:id.startsWith('basis_')?'basis':id.startsWith('standaard_')?'standaard':'',filing:id.endsWith('_slijpen')||(!id.includes('_')&&id!=='brons'),wax:id!=='slijpen',premium:!!item.f,premiumIncluded:['goud','platinum','standaard_slijpen'].includes(id),finishWax:item.w,intensive:item.c>0,repair:id==='platinum'||item.r>0}));
    if(intensiveCount>0){const extra=group({title:'Hot Scraping · '+intensiveCount+' materiaal',intensive:true});groups.push(extra);}
    return groups;
  }
  function workflow(value) {
    const steps=value.steps||[],has=code=>steps.some(step=>step.code===code),material=value.material||{};
    const wax=steps.find(step=>['practice_finish_wax','wax'].includes(step.code));
    const finish=skuKey(wax?.waxDetails?.sku || wax?.requiredItems?.find(i=>skuKey(i.sku))?.sku || '') || (/alpha|yellow/i.test(material.waxType||'')?'alpha':/ultra|blue/i.test(material.waxType||'')?'ultra':/purple|performance/i.test(material.waxType||'')?'performance':'beta');
    const base=has('base_wax')||steps.some(step=>['practice_wax','wax'].includes(step.code)&&(step.waxDetails?.sku==='24057'||step.requiredItems?.some(i=>i.sku==='24057')));
    const tier=(material.package||'').startsWith('Basis ')?'basis':(material.package||'').startsWith('Standaard ')?'standaard':'';
    const result=group({title:material.package||'Deze opdracht',storage:material.package==='Opslagwax',tier,filing:has('filing')||has('filing_premium')||has('practice_filing'),wax:base,premium:has('filing_premium')||has('premium_file')||has('premium_diamond'),premiumIncluded:!!material.premiumIncluded,finishWax:finish!=='beta'&&wax?finish:'',intensive:!tier&&has('deep_clean'),structure:has('structure'),repair:has('repair')||has('practice_repair'),training:!!value.isTraining||!!value.summary?.isTraining,yellowPractice:has('practice_clean')});
    // Historical workplans describe their actual stored steps, never promise a newly inserted base layer.
    if(wax&&!base)result.standard.push('Voer de vastgelegde waxbewerking uit volgens de bewaarde instructie bij deze stap.');
    return result.standard.length||result.extra.length||result.yellowPractice?[result]:[];
  }
  function offer(id){
    const groups=selection({p:{[id]:{s:1,b:0,w:id==='slijpen'?'none':'beta',u:false}},e:{},u:false});const item=groups[0];if(!item||id==='opslagwax')return groups;
    if(['slijpen','zilver'].includes(id))item.extra.push(...group({premium:true}).extra);
    if(id!=='slijpen'){for(const finishWax of ['alpha','ultra','performance'])item.extra.push(...group({finishWax,tier:id.includes('_')?id.split('_')[0]:''}).extra);if(!id.includes('_'))item.extra.push(...group({intensive:true}).extra);}
    if(!['slijpen','platinum'].includes(id))item.extra.push({title:'Kleine belagreparaties',fee:price(rates().repair)+' per beschadiging',steps:['Kleine, oppervlakkige beschadigingen beoordelen, vullen en handmatig vlak afwerken. Grotere of complexe schade en de prijs daarvan bespreken we vooraf.']});
    item.extra.push({title:'Spoedonderhoud',fee:price(rates().urgent)+' per gekozen pakket',steps:['Spoed in overleg, minimaal twee werkdagen vooraf en na bevestiging. Je brengt en haalt het materiaal zelf in Wamel.']});return groups;
  }
  function render(groups,{open=false,extraHeading='Gekozen extra’s',publicOffer=false}={}) {
    if(!groups?.length)return '';
    return `<details class="treatment-overview"${open?' open':''}><summary>Standaard werkzaamheden en gekozen extra’s</summary><div class="treatment-overview-body">${groups.map(g=>`<article><h4>${escape(g.title)}</h4><div class="treatment-scope-columns"><div><strong>Standaard inbegrepen</strong><ul>${g.standard.map(text=>`<li>${escape(text)}</li>`).join('')||'<li>Volg de vastgelegde afzonderlijke handeling.</li>'}</ul></div><div><strong>${escape(extraHeading)}</strong>${g.extra.length?g.extra.map(item=>`<section><b>${escape(item.title)}</b><small>${g.training?'Klanttoeslag ter informatie: ':''}${escape(item.fee)}</small><ol>${item.steps.map(text=>`<li>${escape(text)}</li>`).join('')}</ol></section>`).join(''):'<p>Geen extra afwerking gekozen. Voeg geen betaald meerwerk toe zonder akkoord.</p>'}</div></div>${g.yellowPractice?'<p class="treatment-scope-note">Deze oefening bevat bewust een gele reinigingsgang en daarna rode basiswax. Bij klantwerk is intensieve reiniging een afzonderlijk gekozen extra; de normale voorbereiding blijft inbegrepen.</p>':''}${g.training?'<p class="treatment-scope-note">Oefenen maakt geen klantfactuur. Tijd, gereedschap en werkelijk materiaalverbruik worden wel geregistreerd.</p>':''}</article>`).join('')}<p class="treatment-scope-note">Gele reinigingswax is iets anders dan gele eindwax. Een materiaal is één paar ski’s of één snowboard. We voeren het werk uit zoals afgesproken op de bevestigde aanvraag.</p></div></details>`;
  }
  window.LSTreatmentOverview={selection,workflow,offer,render};
})();
