(() => {
  const oldPackageNames={'Basis waxen & slijpen':'Tussen seizoen door opfrissen','Basis waxen':'Tussen seizoen door bijvullen','Standaard waxen':'Tussen seizoen door compleet','Standaard waxen & slijpen':'Seizoensklaar','Tussentijds bijwaxen':'Tussen seizoen door bijvullen','Complete waxbeurt':'Tussen seizoen door compleet','Complete seizoensbeurt':'Seizoensklaar','Opslagwax':'Na het seizoen'};
  const bookingUrl=new URL(location.href);if(oldPackageNames[bookingUrl.searchParams.get('pakket')]){bookingUrl.searchParams.set('pakket',oldPackageNames[bookingUrl.searchParams.get('pakket')]);history.replaceState(null,'',bookingUrl);}
  const form = document.querySelector('#requestForm');
  if (!form) return;
  const config = window.LATTENSPECIALIST_BOOKING || {};
  const endpoint = String(config.endpoint || '').replace(/\/$/, '');
  const maintenanceFields = document.querySelector('#maintenanceFields');
  const rentalFields = document.querySelector('#rentalFields');
  const maintenancePlanningFields = document.querySelector('#maintenancePlanningFields');
  const rentalPlanningFields = document.querySelector('#rentalPlanningFields');
  const addressFields = document.querySelector('#pickupAddressFields');
  const pickupDateField = document.querySelector('#pickupDateField');
  const summary = document.querySelector('#requestSummary');
  const selectionModel = window.LATTEN_SELECTION;
  let maintenanceSelection = null;
  let cleaningPreferences = {};
  const selectionPanel = document.querySelector('#maintenanceSelection');
  const singleMaintenanceFields = document.querySelector('#singleMaintenanceFields');
  const status = document.querySelector('#bookingStatus');
  const addressStatus = document.querySelector('#addressStatus');
  const submitButton = form.querySelector('.form-submit');
  const confirmation = document.querySelector('#bookingConfirmation');
  const turnstileContainer = document.querySelector('#turnstileContainer');
  const rentalPrice = document.querySelector('#rentalPrice');
  const steps = [...form.querySelectorAll('[data-form-step]')];
  const progressSteps = [...form.querySelectorAll('[data-progress-step]')];
  let currentStep = 1;
  let turnstileWidgetId = null, addressTimer, addressController;
  let addressVersion = 0, lastAddressQuery = '', outsidePickupArea = false, submitting = false;
  const rentalPrices = {
    'Dakkoffer met daksteunen': '€ 10 per dag · € 15 per weekend · € 20 per week'
  };
  const rentalLabels = {'Complete set': 'Complete skiset'};
  const getValue = name => String(form.elements[name]?.value || '').trim();
  const selectedService = () => form.querySelector('input[name="service"]:checked')?.value || 'Onderhoud';
  const sharpeningOnly = () => !maintenanceSelection && getValue('package') === 'Brons';
  const needsRush = () => selectedService() === 'Onderhoud' && (maintenanceSelection
    ? maintenanceSelection.u || Object.values(maintenanceSelection.p).some(item => item.u)
    : getValue('urgent') !== 'Nee');
  const usesPickup = () => false;
  const serviceOptions=window.LATTEN_SERVICE;
  const waxAmount=()=>{
    const value=maintenanceSelection||singleSelection();
    return value?Object.entries(value.p).reduce((n,[id,item])=>n+(id==='slijpen'||id==='opslagwax'||id.startsWith('basis_')||id.startsWith('standaard_')?0:item.s+item.b),0):0;
  };
  const extraOptions=()=>serviceOptions.read(form,waxAmount());
  const planningNote=()=>getValue('pickupDate')&&getValue('pickupDate')!=='In overleg'?`Brengen ${getValue('pickupDate')}; ophalen op afspraak`:'Brengen en ophalen op afspraak';
  const totalWithExtras=()=>{
    if(selectedService()!=='Onderhoud')return null;
    if(maintenanceSelection)return selectionModel.estimate(maintenanceSelection).total+extraOptions().total;
    const value=singleSelection();
    const estimate=value&&selectionModel.estimate(value);
    return estimate?estimate.total+extraOptions().total:null;
  };
  const formatDate = value => {
    if (!value || value === 'In overleg') return value || 'Nog niet ingevuld';
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('nl-NL', {weekday:'long', day:'numeric', month:'long', year:'numeric'}).format(date);
  };
  const showStatus = (message, type) => { status.textContent = message; status.className = `booking-status is-visible is-${type}`; };
  const clearStatus = () => { status.textContent = ''; status.className = 'booking-status'; };
  const setAddressStatus = (message, type = '') => { addressStatus.textContent = message; addressStatus.className = `address-status${type ? ` is-${type}` : ''}`; };
  const toggleFields = (container, visible) => {
    if (!container) return;
    container.hidden = !visible;
    container.querySelectorAll('input, select, textarea').forEach(input => { input.disabled = !visible; });
  };
  const showStep = (step, focus = true) => {
    if (form.classList.contains("quick-booking")) return;
    currentStep = Math.min(3, Math.max(1, step));
    steps.forEach(panel => { panel.hidden = Number(panel.dataset.formStep) !== currentStep; });
    progressSteps.forEach(item => {
      const number = Number(item.dataset.progressStep);
      item.classList.toggle('is-active', number === currentStep);
      item.classList.toggle('is-complete', number < currentStep);
      if (number === currentStep) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
    });
    if (focus) {
      const legend = steps.find(panel => Number(panel.dataset.formStep) === currentStep)?.querySelector('legend');
      legend?.setAttribute('tabindex', '-1');
      legend?.focus({preventScroll:true});
      form.scrollIntoView?.({block:'start', behavior:'smooth'});
    }
  };
  const validateCurrentStep = () => {
    const panel = steps.find(item => Number(item.dataset.formStep) === currentStep);
    const fields = [...panel.querySelectorAll('input, select, textarea')].filter(field => !field.disabled && field.type !== 'hidden');
    const invalid = fields.find(field => !field.checkValidity());
    if (!invalid) return true;
    invalid.reportValidity();
    invalid.focus();
    return false;
  };
  const buildSummary = () => {
    const service = selectedService();
    const lines = [`Dienst: ${service}`];
    if (service === 'Onderhoud') {
      if (maintenanceSelection) {
        lines.push(...selectionModel.describe(maintenanceSelection));
        lines.push(`Totaal vanaf: ${selectionModel.estimate(maintenanceSelection).formatted}`);
      }
      else {
        const value=singleSelection();if(value)lines.push(...selectionModel.describe(value));else lines.push('Kies voor elk materiaal een pakket.');

      }
      if(!maintenanceSelection&&Number(getValue('snowboardCount'))>0)lines.push(form.elements.snowboardBindings.checked?`Bindingen demonteren en monteren: ${getValue('snowboardCount')} × € 7,50`:'Bindingen zelf verwijderen: geen toeslag');
      if(!maintenanceSelection&&form.elements.premiumFiling?.checked)lines.push('Premium slijpen: Racing File S en World Cup-diamant medium · + € 7,50 per materiaal');
      lines.push(...extraOptions().lines, `Brengafspraak: ${planningNote()}`);
      if (totalWithExtras()!==null) lines.push(`Totaal vanaf inclusief extra’s: ${serviceOptions.price(totalWithExtras())}`);
      lines.push(`Brengen en ophalen: ${getValue('logistics')}`);
      if (usesPickup()) lines.push(`Ophaaldatum: ${formatDate(getValue('pickupDate'))}`, `Ophaal- en terugbrenglocatie: ${getValue('address') || 'Nog invullen'}`);
      if (!maintenanceSelection) lines.push(`Spoed: ${getValue('urgent')}`);
    } else {
      lines.push(`Dakkoffer: ${getValue('rentaltype')}`, `Huurprijs: ${rentalPrices[getValue('rentaltype')] || '-'}`, `Periode: ${formatDate(getValue('rentfrom'))} t/m ${formatDate(getValue('rentto'))}`);
    }
    lines.push('', `Naam: ${getValue('name') || '-'}`, `Mobiel: ${getValue('phone') || '-'}`, `WhatsApp-updates: ${form.elements.whatsappConsent.checked ? 'Ja' : 'Nee'}`);
    if (getValue('notes')) lines.push(`Opmerking: ${getValue('notes')}`);
    return lines.join('\n');
  };
  function singleSelection(){
    const value=selectionModel.empty();
    for (const [kind,key] of [['ski','s'],['snowboard','b']]) {
      const count=Number(getValue(kind+'Count'));if(!count)continue;
      const id=Object.keys(selectionModel.packages).find(key=>selectionModel.packages[key]===getValue(kind+'Package'));
      if(!id)return null;
      const item=value.p[id]||(value.p[id]={s:0,b:0,d:0,w:id==='slijpen'?'none':id==='opslagwax'?'beta':getValue(kind+'Wax')||'beta',u:needsRush(),...(id!=='brons'&&form.elements.premiumFiling?.checked?{f:true}:{})});
      const wax=id==='slijpen'?'none':id==='opslagwax'?'beta':getValue(kind+'Wax')||'beta';
      if(key==='b'&&item.s&&item.w!==wax)item.bw=wax;
      item[key]=count;if(key==='b'&&form.elements.snowboardBindings.checked)item.d=count;
    }
    return selectionModel.normalize(value);
  }
  function updateTreatmentOverview(){
    const value=maintenanceSelection||singleSelection();
    let scope=document.querySelector('#requestTreatmentOverview');if(!scope){scope=document.createElement('div');scope.id='requestTreatmentOverview';summary.after(scope);}
    if(window.LSTreatmentOverview)scope.innerHTML=selectedService()==='Onderhoud'?window.LSTreatmentOverview.render(window.LSTreatmentOverview.selection(value,{intensiveCount:Number(form.elements.firstWaxCount.value)||0})):'';
  }
  const baseSelectionNotes = () => {const value=maintenanceSelection||singleSelection();return selectedService()==='Onderhoud'&&value?selectionModel.notes(value):'';};
  const selectionNotes = () => selectedService()!=='Onderhoud'?'':[serviceOptions.compactNote(baseSelectionNotes()),extraOptions().note,planningNote()].filter(Boolean).join(' | ');
  function currentEditingSelection(){
    const value=selectionModel.normalize(maintenanceSelection);
    let remaining=Math.max(0,Math.min(waxAmount(),Math.trunc(Number(form.elements.firstWaxCount.value)||0)));
    // Preserve the selected package distribution where possible, then distribute any added cleaning.
    for(const [id,preferred] of Object.entries(cleaningPreferences)){
      const item=value.p[id];if(!item||id==='slijpen')continue;
      const count=Math.min(remaining,preferred,item.s+item.b);if(count)item.c=count;remaining-=count;
    }
    for(const [id,item] of Object.entries(value.p)){
      if(id==='slijpen'||!remaining)continue;
      const count=Math.min(remaining,item.s+item.b-(item.c||0));if(count)item.c=(item.c||0)+count;remaining-=count;
    }
    return value;
  }
  const updateForm = () => {
    if (!maintenanceSelection) {
      const skis=Number(getValue('skiCount')), boards=Number(getValue('snowboardCount'));
      form.elements.material.value=skis&&boards?'Meerdere / combinatie':boards?'Snowboard':'Ski';
      form.elements.amount.value=skis+boards;
      const value=singleSelection();if(value&&selectionModel.hasItems(value))form.elements.package.value=selectionModel.legacy(value).package;
      form.elements.skiCount.setCustomValidity(skis+boards<1?'Vul minstens één paar ski’s of één snowboard in.':skis+boards>20?'Kies maximaal 20 materialen in totaal.':'');
    }
    toggleFields(maintenanceFields, selectedService() === 'Onderhoud');
    toggleFields(rentalFields, selectedService() === 'Verhuur');
    toggleFields(maintenancePlanningFields, selectedService() === 'Onderhoud');
    toggleFields(rentalPlanningFields, selectedService() === 'Verhuur');
    singleMaintenanceFields.hidden = !!maintenanceSelection;
    for (const name of ['skiCount','snowboardCount']) form.elements[name].disabled=!!maintenanceSelection;
    for(const kind of ['ski','snowboard']){
      const active=!maintenanceSelection&&Number(getValue(kind+'Count'))>0;
      form.elements[kind+'Package'].disabled=!active;
      form.elements[kind+'Package'].required=active;
      form.elements[kind+'Package'].closest('label').hidden=!active;
      const waxActive=active&&!['Opslagwax','Na het seizoen','Brons'].includes(getValue(kind+'Package'));
      form.elements[kind+'Wax'].disabled=!waxActive;
      form.elements[kind+'Wax'].closest('label').hidden=!waxActive;
    }
    const bindingsVisible=!maintenanceSelection&&Number(getValue('snowboardCount'))>0;
    document.querySelector('#snowboardBindingsField').hidden=!bindingsVisible;
    form.elements.snowboardBindings.disabled=!bindingsVisible;
    selectionPanel.hidden = !maintenanceSelection;
    form.elements.urgent.closest('label').hidden = !!maintenanceSelection;
    if (maintenanceSelection) {
      const values = selectionModel.legacy(maintenanceSelection);
      for (const name of ['package','material','amount']) form.elements[name].value = values[name];
      form.elements.urgent.value = values.urgent === 'Nee' ? 'Nee' : form.elements.urgent.querySelector('[data-urgent="yes"]').value;
    }
    const rush = needsRush();
    if (rush) form.elements.logistics.value = 'Zelf brengen en zelf ophalen';
    form.elements.logistics.disabled = rush;
    form.elements.logistics.closest('label').title = rush ? 'Bij spoed breng en haal je het materiaal altijd zelf.' : '';
    const premiumField=document.querySelector('#singlePremiumField');
    if(premiumField){const allowed=selectedService()==='Onderhoud'&&!maintenanceSelection&&['Brons','Zilver'].includes(getValue('package'))&&['Ski','Snowboard'].includes(getValue('material'));premiumField.hidden=!allowed;form.elements.premiumFiling.disabled=!allowed;if(!allowed)form.elements.premiumFiling.checked=false;}
    const hideWax = selectedService() !== 'Onderhoud' || !!maintenanceSelection || sharpeningOnly() || !['ski','snowboard'].some(kind=>Number(getValue(kind+'Count'))>0&&!['Opslagwax','Na het seizoen','Brons'].includes(getValue(kind+'Package')));
    document.querySelector('#waxChoiceField').hidden = true;
    document.querySelector('#waxChoiceNote').hidden = true;
    form.elements.performanceWax.disabled = hideWax;
    if (rentalPrice && selectedService() === 'Verhuur') rentalPrice.textContent = `${rentalLabels[getValue('rentaltype')] || getValue('rentaltype')}: ${rentalPrices[getValue('rentaltype')] || ''}. Prijzen zijn inclusief btw.`;
    toggleFields(addressFields, false);
    toggleFields(pickupDateField, selectedService()==='Onderhoud');
    toggleFields(document.querySelector('#maintenanceExtras'),selectedService()==='Onderhoud');
    if(selectedService()==='Onderhoud'){const extra=extraOptions(),total=totalWithExtras();document.querySelector('#reservationExtrasTotal').textContent=extra.valid?(total!==null?`Totaal vanaf ${serviceOptions.price(total)}`:'Kies je pakket om de prijs te zien.'):'Controleer de aantallen.';}
    if(maintenanceSelection&&selectedService()==='Onderhoud')document.getElementById('editMaintenanceSelection').href=`/onderhoud-kiezen.html?keuze=${encodeURIComponent(JSON.stringify(currentEditingSelection()))}#pakketten`;
    ['postcode','houseNumber','address'].forEach(name=>{form.elements[name].required=false;});
    form.elements.pickupDate.required=selectedService()==='Onderhoud';
    form.elements.address.setCustomValidity(usesPickup() && outsidePickupArea ? 'Deze plaats valt buiten het gratis servicegebied. Kies zelf brengen in Wamel of in overleg.' : '');
    form.elements.rentto.setCustomValidity(selectedService() === 'Verhuur' && getValue('rentfrom') && getValue('rentto') && getValue('rentto') < getValue('rentfrom') ? 'Kies een einddatum op of na de begindatum.' : '');
    const reservedNotes = selectionNotes();
    const noteLimit = 800 - reservedNotes.length - (reservedNotes ? 1 : 0);
    form.elements.notes.maxLength = Math.max(0,noteLimit);
    form.elements.notes.setCustomValidity(getValue('notes').length > noteLimit ? `Maak je opmerking korter: er is ruimte voor ${noteLimit} tekens.` : '');
    document.querySelector('#notesRemaining').textContent = `Nog ${Math.max(0,noteLimit - form.elements.notes.value.length)} tekens voor je opmerking.`;
    summary.textContent = buildSummary();
    updateTreatmentOverview();
  };
  const loadAvailability = async () => { serviceOptions.dates(form.elements.pickupDate);updateForm(); };
  const lookupAddress = async () => {
    const postcode = getValue('postcode').toUpperCase().replace(/\s+/g, '');
    const houseNumber = getValue('houseNumber');
    if (!usesPickup() || !/^\d{4}[A-Z]{2}$/.test(postcode) || !/^\d{1,5}/.test(houseNumber) || !endpoint) return;
    const query = `${postcode}|${houseNumber}`;
    if (query === lastAddressQuery) return;
    const version = addressVersion;
    addressController = new AbortController();
    const controller = addressController;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setAddressStatus('Adres opzoeken…', 'loading');
    try {
      const response = await fetch(`${endpoint}/api/address?postcode=${encodeURIComponent(postcode)}&houseNumber=${encodeURIComponent(houseNumber)}`, {cache:'no-store', signal:controller.signal});
      const result = await response.json();
      if (version !== addressVersion || !usesPickup()) return;
      if (!response.ok || !result.address?.address) throw new Error('Adres niet gevonden.');
      lastAddressQuery = query;
      form.elements.postcode.value = result.address.postcode;
      form.elements.houseNumber.value = result.address.houseNumber;
      form.elements.address.value = result.address.address;
      form.elements.addressCity.value = result.address.city;
      outsidePickupArea = result.address.freePickup === false;
      setAddressStatus(outsidePickupArea ? 'Dit adres ligt buiten het gratis servicegebied. Kies zelf brengen in Wamel of in overleg.' : 'Adres gevonden en binnen het gratis servicegebied.', outsidePickupArea ? 'warning' : 'success');
      updateForm();
    } catch {
      if (version !== addressVersion || !usesPickup()) return;
      setAddressStatus('Het adres kon niet worden opgezocht. Vul je ophaal- en terugbrenglocatie handmatig in; we controleren het servicegebied bij de planning.', 'warning');
    } finally { window.clearTimeout(timeout); }
  };
  const scheduleAddressLookup = () => {
    window.clearTimeout(addressTimer);
    addressController?.abort();
    addressVersion += 1;
    lastAddressQuery = ''; outsidePickupArea = false;
    form.elements.address.value = ''; form.elements.addressCity.value = '';
    setAddressStatus('Het adres verschijnt na het invullen van postcode en huisnummer.');
    addressTimer = window.setTimeout(lookupAddress, 450);
  };
  const resetRequest = () => {
    addressController?.abort(); addressVersion += 1; window.clearTimeout(addressTimer);
    maintenanceSelection = null;
    form.reset(); lastAddressQuery = ''; outsidePickupArea = false;
    setAddressStatus('Het adres verschijnt na het invullen van postcode en huisnummer.');
    clearStatus(); updateForm(); loadAvailability(); showStep(1, false);
  };
  const today = new Date();
  const minimum = [today.getFullYear(), String(today.getMonth()+1).padStart(2,'0'), String(today.getDate()).padStart(2,'0')].join('-');
  ['rentfrom','rentto'].forEach(name => { form.elements[name].min = minimum; });
  const params = new URLSearchParams(location.search);
  const requestedSelection = selectionModel?.parse(params.get('keuze'));
  if (requestedSelection && selectionModel.hasItems(requestedSelection)) {
    maintenanceSelection = selectionModel.withoutCleaning(requestedSelection);
    cleaningPreferences=Object.fromEntries(Object.entries(requestedSelection.p).map(([id,item])=>[id,item.c||0]));
    form.elements.firstWaxCount.value = String(selectionModel.cleaningCount(requestedSelection));
    const list = document.querySelector('#maintenanceSelectionItems');
    selectionModel.describe(requestedSelection).forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
    document.querySelector('#maintenanceSelectionTotal').textContent = `Totaal vanaf ${selectionModel.estimate(requestedSelection).formatted}`;
    document.querySelector('#editMaintenanceSelection').href = `/onderhoud-kiezen.html?keuze=${encodeURIComponent(JSON.stringify(requestedSelection))}#pakketten`;
  }
  const packageChoice = params.get('pakket');
  if ([...form.elements.package.options].some(option => option.value && option.value === packageChoice)) form.elements.package.value = packageChoice;
  for(const kind of ['ski','snowboard'])form.elements[kind+'Package'].value=form.elements.package.value;
  const waxChoice = [...form.elements.performanceWax.options].find(option => option.dataset.wax === params.get('wax'));
  if (waxChoice) form.elements.performanceWax.value = waxChoice.value;
  for(const kind of ['ski','snowboard'])form.elements[kind+'Wax'].value=waxChoice?.dataset.wax||'beta';
  if (params.get('spoed') === '1') form.elements.urgent.value = form.elements.urgent.querySelector('[data-urgent="yes"]').value;

  const loadTurnstile = () => {
    if (!config.turnstileSiteKey) return;
    turnstileContainer.hidden = false;
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true; script.defer = true;
    script.addEventListener('load', () => { turnstileWidgetId = window.turnstile.render(turnstileContainer, {sitekey:config.turnstileSiteKey, theme:'light', language:'nl'}); });
    script.addEventListener('error', () => showStatus('De beveiligingscontrole kon niet worden geladen. Vernieuw de pagina en probeer het opnieuw.', 'error'));
    document.head.appendChild(script);
  };
  form.addEventListener('input', event => {
    if (event.target.matches('[name="postcode"], [name="houseNumber"]')) scheduleAddressLookup();
    updateForm();
  });
  form.addEventListener('change', event => {
    if(event.target.name==='performanceWax')for(const kind of ['ski','snowboard'])form.elements[kind+'Wax'].value=form.elements.performanceWax.selectedOptions[0]?.dataset.wax||'beta';
    if(!maintenanceSelection&&(event.target.name==='package'||event.target===form))for(const kind of ['ski','snowboard'])form.elements[kind+'Package'].value=getValue('package');
    if (!maintenanceSelection && ['material','amount'].includes(event.target.name)) {
      form.elements.skiCount.value=getValue('material')==='Ski'?getValue('amount'):0;
      form.elements.snowboardCount.value=getValue('material')==='Snowboard'?getValue('amount'):0;
    }
    updateForm(); if (usesPickup()) lookupAddress(); });
  form.querySelectorAll('.step-next').forEach(button => button.addEventListener('click', () => {
    clearStatus(); updateForm();
    if (!validateCurrentStep()) return;
    if(currentStep===1&&selectedService()==='Onderhoud'&&window.LATTEN_WAXSTICK?.offer(form,()=>{updateForm();showStep(2);}))return;
    showStep(currentStep + 1);
  }));
  form.querySelectorAll('.step-back').forEach(button => button.addEventListener('click', () => showStep(currentStep - 1)));
  form.addEventListener('invalid', event => {
    const details=event.target.closest('details'); if(details) details.open=true;
  }, true);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;
    clearStatus(); updateForm();
    if (!form.checkValidity()) {
      const invalid = form.querySelector(':invalid');
      const invalidStep = Number(invalid?.closest('[data-form-step]')?.dataset.formStep || 3);
      showStep(invalidStep, false); form.reportValidity(); invalid?.focus(); return;
    }
    if (form.elements.website.value) { resetRequest(); showStatus('Bedankt. Je aanvraag is ontvangen.', 'success'); return; }
    if (!endpoint || !config.turnstileSiteKey) { showStatus('Het formulier is tijdelijk niet beschikbaar. Gebruik “Reserveer via WhatsApp” of mail naar info@lattenspecialist.nl.', 'error'); return; }
    const turnstileToken = window.turnstile && turnstileWidgetId !== null ? window.turnstile.getResponse(turnstileWidgetId) : '';
    if (!turnstileToken) { showStatus('Voltooi eerst de beveiligingscontrole en verstuur de aanvraag opnieuw.', 'error'); return; }
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    // Ignore trip data from older embedded app versions; appointments need no ski holiday details.
    ['skidate','destination','conditions','skiCount','snowboardCount'].forEach(name=>{delete payload[name];});
    payload.privacyConsent = formData.get('privacyConsent') === 'on';
    payload.whatsappConsent = formData.get('whatsappConsent') === 'on';
    if (selectedService() === 'Onderhoud') {
      payload.logistics = getValue('logistics');
      if (maintenanceSelection) payload.maintenanceSelection = JSON.stringify(maintenanceSelection);
      else if(singleSelection())payload.maintenanceSelection=JSON.stringify(singleSelection());
      delete payload.premiumFiling;
      payload.notes = [selectionNotes(),String(payload.notes || '').trim()].filter(Boolean).join('\n');
    }
    payload.turnstileToken = turnstileToken;
    if (selectedService() === 'Onderhoud' && !usesPickup()) payload.pickupDate = 'In overleg';
    const submittedSummary = buildSummary();
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    submitting = true; submitButton.disabled = true; submitButton.textContent = 'Aanvraag versturen…';
    try {
      const response = await fetch(endpoint, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload), signal:controller.signal});
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.message || 'De aanvraag kon niet worden verstuurd.');
      if (!result.ok || !/^LS-\d{4}-[A-Z2-9]{6}$/.test(result.reference || '')) throw new Error('We kunnen de ontvangst nog niet bevestigen. Neem contact met ons op voordat je opnieuw verstuurt.');
      document.querySelector('#confirmationReference').textContent = result.reference;
      document.querySelector('#confirmationSummary').textContent = submittedSummary;
      document.querySelector('#confirmationDelivery').textContent = !payload.email ? 'We nemen contact op via je telefoonnummer om de planning af te spreken. Bewaar je aanvraagcode.' : result.confirmationSent === true ? 'We hebben je ook een bevestiging per e-mail gestuurd. Nog niet zichtbaar? Kijk ook in je spammap.' : result.confirmationSent === false ? 'Je aanvraag is opgeslagen, maar de bevestigingsmail kon niet worden verstuurd. Bewaar de aanvraagcode hierboven.' : 'Bewaar je aanvraagcode voor vragen over de planning.';
      document.querySelector('#confirmationTracking').textContent = payload.whatsappConsent ? 'We houden je via WhatsApp op de hoogte.' : 'Bij vragen kun je ons bellen of appen. Vermeld daarbij je aanvraagcode.';
      document.body.classList.add('has-confirmation');
      form.hidden = true; confirmation.hidden = false; confirmation.focus({preventScroll:true});
      confirmation.scrollIntoView?.({block:'start', behavior:'instant'});
      resetRequest();
      window.dispatchEvent(new CustomEvent('lattenspecialist:booking-submitted', {detail:{reference:result.reference}}));
    } catch (error) {
      showStatus(error.name === 'AbortError' ? 'De ontvangst kon niet op tijd worden bevestigd. Neem contact op voordat je opnieuw verstuurt, om een dubbele aanvraag te voorkomen.' : error.message, 'error');
    } finally {
      window.clearTimeout(timeout); submitting = false;
      submitButton.disabled = false; submitButton.textContent = 'Reserveer onderhoud';
      if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
    }
  });
  document.querySelector('#newRequest')?.addEventListener('click', () => {
    confirmation.hidden = true; form.hidden = false; document.body.classList.remove('has-confirmation');
    ['confirmationReference','confirmationSummary','confirmationDelivery','confirmationTracking'].forEach(id => { document.getElementById(id).textContent = ''; });
    showStep(1, false);
    (selectedService() === 'Onderhoud' ? form.elements.package : form.elements.rentaltype).focus();
  });
  updateForm(); showStep(1, false); loadAvailability(); loadTurnstile(); submitButton.disabled = false;
  if (params.has('keuze') && !requestedSelection) showStatus('Je keuze kon niet worden overgenomen. Kies je pakketten opnieuw via de website of vul hieronder je aanvraag in.', 'error');
})();
