(() => {
  const packages={standaard_slijpen:'Seizoensklaar',standaard_wax:'Tussen seizoen door compleet',basis_slijpen:'Tussen seizoen door opfrissen',basis_wax:'Tussen seizoen door bijvullen',opslagwax:'Na het seizoen',slijpen:'Brons',brons:'Koper',zilver:'Zilver',goud:'Goud',platinum:'Platinum'};
  const waxes = {none:'Geen wax', beta:'BetaMix Red', alpha:'AlphaMix Yellow (ski + € 5,00 · snowboard + € 8,00)', ultra:'UltraMix Blue (ski + € 5,00 · snowboard + € 8,00)', performance:'Performance Purple (ski + € 5,00 · snowboard + € 8,00)'};
  const waxNotes = {none:'', beta:'BetaMix Red', alpha:'AlphaMix Yellow (ski + € 5,00 · snowboard + € 8,00)', ultra:'UltraMix Blue (ski + € 5,00 · snowboard + € 8,00)', performance:'Perf. +€5 ski/+€8 sb'};
  const extras = {edges:'Staalkanten aan belag- én zijkant slijpen en tunen', repair:'Kleine, oppervlakkige belagreparaties', complex:'Grotere of complexere reparaties', bindings:'Snowboardbindingen demonteren + monteren'};
  const extraNotes = {edges:'Staalkanten aan belag- én zijkant slijpen', repair:'Kleine reparaties', complex:'Complexe reparaties (prijs in overleg)', bindings:'Bindingen dem./mont.'};
  const prices = {opslagwax:{s:15,b:20},basis_wax:{s:19.95,b:24.95},basis_slijpen:{s:35,b:40},standaard_wax:{s:25,b:30},standaard_slijpen:{s:45,b:50},
    brons:{s:19.95,b:24.95},
    slijpen:{s:24.95,b:29.95},
    zilver:{s:34.95,b:39.95},
    goud:{s:42.45,b:47.45},
    platinum:{s:49.95,b:54.95}
  };
  const treatmentPrices=Object.freeze({premiumFiling:8,extraEndWax:2.5,purpleSki:5,purpleSnowboard:8,intensiveCleaning:5,urgent:10,repair:8,bindings:7.5});
  const performanceSkiPrice = treatmentPrices.purpleSki, performanceSnowboardPrice = treatmentPrices.purpleSnowboard, urgentPrice = treatmentPrices.urgent, repairPrice = treatmentPrices.repair;
  const own = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
  const quantity = value => Number.isInteger(value) && value >= 0 && value <= 20;
  const empty = () => ({p:{}, e:{}, u:false});
  const bindingPrice = count => new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(count * treatmentPrices.bindings);
  const formatPrice = amount => new Intl.NumberFormat('nl-NL',{style:'currency',currency:'EUR'}).format(amount);
  function normalize(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || !value.p || !value.e || typeof value.p !== 'object' || typeof value.e !== 'object' || Array.isArray(value.p) || Array.isArray(value.e) || typeof value.u !== 'boolean') return null;
    const result = empty();
    for (const [id, item] of Object.entries(value.p)) {
      if (!own(packages,id) || !item || !quantity(item.s) || !quantity(item.b) || !own(waxes,item.w) || typeof item.u !== 'boolean') return null;
      if ((id === 'slijpen' && item.w !== 'none') || (id !== 'slijpen' && item.w === 'none')) return null;
      if (item.bw !== undefined && (!item.s || !item.b || !own(waxes,item.bw) || item.bw==='none' || id==='slijpen' || id==='opslagwax'&&item.bw!=='beta')) return null;
      if (item.f !== undefined && typeof item.f !== 'boolean') return null;
      if (id === 'opslagwax' && (item.w !== 'beta' || item.f || item.c)) return null;
      if (item.f && id === 'brons') return null;
      if ((id.startsWith('basis_') || id.startsWith('standaard_')) && (item.f || item.c)) return null;
      const bindings = item.d === undefined ? 0 : item.d;
      if (!quantity(bindings) || bindings > item.b) return null;
      const repairs = item.r === undefined ? 0 : item.r;
      if (!quantity(repairs) || (repairs && id === 'slijpen')) return null;
      const cleaning = item.c === undefined ? 0 : item.c;
      if (!quantity(cleaning) || cleaning > item.s + item.b || (cleaning && id === 'slijpen')) return null;
      if (item.s + item.b) {
        result.p[id] = {s:item.s,b:item.b,d:bindings,w:item.w,u:item.u};
        if(item.bw && item.bw!==item.w)result.p[id].bw=item.bw;
        if (item.f) result.p[id].f = true;
        if (repairs) result.p[id].r = repairs;
        if (cleaning) result.p[id].c = cleaning;
      }
    }
    for (const [id, item] of Object.entries(value.e)) {
      if (!own(extras,id) || !item || !quantity(item.q) || !['ski','snowboard'].includes(item.m) || (id === 'bindings' && item.m !== 'snowboard')) return null;
      if (item.q) result.e[id] = {q:item.q,m:item.m};
    }
    if (Object.values(result.p).reduce((sum,item) => sum + item.s + item.b,0) > 20) return null;
    result.u = Object.keys(result.e).length > 0 && value.u;
    return result;
  }
  const hasItems = value => Object.keys(value.p).length > 0 || Object.keys(value.e).length > 0;
  const cleaningCount = value => Object.values(value.p).reduce((sum,item) => sum + (item.c || 0),0);
  const withoutCleaning = value => {
    const result = normalize(value);
    if (result) Object.values(result.p).forEach(item => { delete item.c; });
    return result;
  };
  function estimate(value) {
    const normalized = normalize(value);
    if (!normalized) return null;
    let amount = 0, total = 0, needsAssessment = Object.keys(normalized.e).length > 0;
    for (const [id,item] of Object.entries(normalized.p)) {
      const packagePrice = prices[id];
      amount += item.s + item.b;
      total += item.s * packagePrice.s + item.b * packagePrice.b;
      for(const [count,wax,kind] of [[item.s,item.w,'s'],[item.b,item.bw||item.w,'b']]){
        if(wax==='performance')total+=count*(kind==='s'?performanceSkiPrice:performanceSnowboardPrice);
        else if(['alpha','ultra'].includes(wax))total+=count*(id.startsWith('basis_')||id.startsWith('standaard_')?(kind==='s'?5:8):treatmentPrices.extraEndWax);
      }
      if (item.f && !['goud','platinum','standaard_slijpen'].includes(id)) total += (item.s + item.b) * treatmentPrices.premiumFiling;
      if (item.u) total += urgentPrice;
      total += item.d * treatmentPrices.bindings;
      total += (item.c || 0) * treatmentPrices.intensiveCleaning;
      if (item.r) { total += item.r * repairPrice; needsAssessment = true; }
    }
    return {amount,total,formatted:formatPrice(total),needsAssessment};
  }
  function parse(text) {
    if (!text || text.length > 5000) return null;
    try { return normalize(JSON.parse(text)); } catch { return null; }
  }
  function describe(value) {
    const lines = [];
    for (const [id,name] of Object.entries(packages)) {
      const item = value.p[id];
      if (!item) continue;
      const materials = [item.s ? `${item.s}× ski's (paar)` : '',item.b ? `${item.b}× snowboard` : ''].filter(Boolean).join(' + ');
      lines.push(`${name}: ${materials}${item.w === 'none' ? '' : ` · ${item.bw ? `ski’s: ${waxes[item.w]} · snowboard: ${waxes[item.bw]}` : waxes[item.w]}`}${item.u ? ' · Spoed + € 10,00 · zelf brengen en ophalen · minimaal 2 werkdagen vooraf' : ''}${item.d ? ` · ${item.d}× bindingen demonteren + monteren (+ ${bindingPrice(item.d)})` : ''}${item.r ? ` · ${item.r}× kleine belagreparaties in totaal (€ 8,00 per reparatie; grotere schade na overleg)` : ''}`);
      if (id === 'opslagwax') lines.push(`${name}: beschermende waxlaag blijft zitten; vóór gebruik nog laten afwerken`);
      if (id === 'standaard_slijpen') lines.push(`${name}: handmatig slijpen van belag- en zijkant van de staalkanten en hoogwaardige racing-diamantafwerking inbegrepen`);
      else if (['goud','platinum'].includes(id)) lines.push(`${name}: premium slijpen inbegrepen (Racing File S + diamant medium)`);
      else if (item.f) lines.push(`${name}: premium slijpen (fijne vijl + diamant medium), ${item.s + item.b}x EUR 8,00 = ${formatPrice((item.s + item.b)*8)}`);
      if (item.c) lines.push(`${name}: Hot Scraping (extra waxreiniging) ${item.c}× € 5,00 = ${formatPrice(item.c * 5)}`);
    }
    for (const [id,name] of Object.entries(extras)) {
      const item = value.e[id];
      if (item) lines.push(`${item.q}× ${name} · ${item.m === 'ski' ? "ski's" : 'snowboard'}`);
    }
    if (value.u) lines.push('Spoed bij losse werkzaamheden: + € 10,00 · zelf brengen en ophalen · minimaal 2 werkdagen vooraf.');
    return lines;
  }
  // Keep the complete selection within the existing booking API's notes limit.
  function notes(value) {
    const lines = ['Onderhoudskeuze:'];
    for (const [id,name] of Object.entries(packages)) {
      const item = value.p[id];
      if (!item) continue;
      const materials = [item.s ? `${item.s}x ski` : '',item.b ? `${item.b}x snowboard` : ''].filter(Boolean).join('+');
      lines.push(`${name}: ${materials}${waxNotes[item.w] ? `; ${item.bw ? `ski: ${waxNotes[item.w]}; sb: ${waxNotes[item.bw]}` : waxNotes[item.w]}` : ''}${item.u ? '; spoed+€10' : ''}${item.d ? `; bindingen ${item.d}x à€7,50` : ''}${item.r ? `; kleine rep. ${item.r}x €8/st.` : ''}`);
      if (id === 'opslagwax') lines.push('Opslagwax: beschermende waxlaag blijft zitten; voor gebruik nog afwerken');
      if (item.f && !['goud','platinum','standaard_slijpen'].includes(id)) lines.push(`${name}: premium ${item.s + item.b}x EUR8`);
      if (item.c) lines.push(`${name}: extra waxreiniging ${item.c}x à€5`);
    }
    for (const [id,name] of Object.entries(extraNotes)) {
      const item = value.e[id];
      if (item) lines.push(`Los: ${item.q}x ${name} (${item.m})`);
    }
    if (value.u) lines.push('Los: spoed+€10.');
    if (value.u || Object.values(value.p).some(item => item.u)) lines.push('Spoed: 2 werkd.; zelf brengen/halen.');
    return lines.join(' | ');
  }
  function legacy(value) {
    const materials = new Set();
    let amount = 0;
    for (const item of Object.values(value.p)) {
      if (item.s) materials.add('Ski');
      if (item.b) materials.add('Snowboard');
      amount += item.s + item.b;
    }
    for (const item of Object.values(value.e)) materials.add(item.m === 'ski' ? 'Ski' : 'Snowboard');
    const names = Object.keys(value.p);
    return {
      material:materials.size === 1 ? [...materials][0] : 'Meerdere / combinatie',
      amount:String(amount || Math.max(1,...Object.values(value.e).map(item => item.q))),
      package:names.length === 1 && !Object.keys(value.e).length ? packages[names[0]] : names.length ? 'Meerdere pakketten / losse werkzaamheden' : 'Losse werkzaamheden / advies',
      urgent:value.u || Object.values(value.p).some(item => item.u) ? 'Ja, in overleg; minimaal 2 werkdagen vooraf; zelf brengen en ophalen' : 'Nee'
    };
  }
  window.LATTEN_SELECTION = {treatmentPrices,packages,waxes,extras,empty,normalize,hasItems,parse,describe,notes,legacy,bindingPrice,estimate,cleaningCount,withoutCleaning};
})();
