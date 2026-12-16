import assert from 'node:assert/strict';
import worker, {STATUS_STEPS, createReference, createServiceCode, escapeHtml, getSite, normalizeServiceCode, readAndValidateLattenspecialist, readAndValidateStuiterbaas, saveLattenspecialistReservation} from './src/index.js';

const stuiterOrigin = 'https://stuiterbaas.nl';
const lattenOrigin = 'https://lattenspecialist.nl';
const baseEnv = {
  STUITERBAAS_ORIGIN: stuiterOrigin,
  STUITERBAAS_TO_EMAIL: 'verhuur@stuiterbaas.nl',
  STUITERBAAS_FROM_EMAIL: 'Stuiterbaas Reserveringen <reserveringen@stuiterbaas.nl>',
  LATTENSPECIALIST_ORIGINS: `${lattenOrigin},https://www.lattenspecialist.nl`,
  LATTENSPECIALIST_TO_EMAIL: 'info@lattenspecialist.nl',
  LATTENSPECIALIST_FROM_EMAIL: 'De Lattenspecialist via Stuiterbaas <reserveringen@stuiterbaas.nl>',
  TURNSTILE_SECRET_KEY: 'stuiter-secret',
  LATTENSPECIALIST_TURNSTILE_SECRET_KEY: 'latten-secret',
  LATTENSPECIALIST_ADMIN_TOKEN: 'admin-secret-test',
  RESEND_API_KEY: 'resend-secret'
};
const lattenPayload = {service: 'Onderhoud', material: 'Ski', amount: '1', package: 'Goud', logistics: 'Zelf brengen en zelf ophalen', pickupDate: '2099-11-28', urgent: 'Nee', destination: 'Sölden', skidate: '2099-12-01', conditions: 'Koud', name: 'Peter', phone: '06 12 34 56 78', email: 'peter@example.nl', postcode: '6659 BB', houseNumber: '13', address: 'Hollenhof 13, 6659 BB Wamel', addressCity: 'Wamel', notes: 'Lichte kras', privacyConsent: true, whatsappConsent: true, website: '', turnstileToken: 'verified-token'};
const stuiterPayload = {name: 'Peter', phone: '06 12 34 56 78', email: 'peter@example.nl', date: '2099-06-12', location: 'Wamel', startTime: '10:00', endTime: '18:00', notes: 'Graag bellen.', website: '', turnstileToken: 'verified-token'};

assert.equal(getSite(lattenOrigin, baseEnv), 'lattenspecialist');
assert.equal(getSite('capacitor://localhost', baseEnv), 'lattenspecialist');
assert.equal(getSite('https://localhost', baseEnv), 'lattenspecialist');
assert.equal(getSite(stuiterOrigin, baseEnv), 'stuiterbaas');
assert.equal(getSite('https://example.com', baseEnv), null);
assert.equal(readAndValidateLattenspecialist(lattenPayload).data.package, 'Goud');
assert.equal(readAndValidateLattenspecialist({...lattenPayload,email:''}).data.email,'');
assert.throws(()=>readAndValidateLattenspecialist({...lattenPayload,email:'',name:''}),/naam en telefoonnummer/);
assert.equal(readAndValidateLattenspecialist({...lattenPayload,quickReservation:true,email:'',termsConsent:true}).data.quickReservation,true);
assert.throws(() => readAndValidateLattenspecialist({...lattenPayload,quickReservation:true,email:'',termsConsent:true,whatsappConsent:false}), /WhatsApp/);
assert.equal(readAndValidateStuiterbaas(stuiterPayload).data.name, 'Peter');
assert.equal(escapeHtml('<script>&"\''), '&lt;script&gt;&amp;&quot;&#039;');
assert.match(createReference(), /^LS-\d{4}-[A-Z2-9]{6}$/);
assert.match(createServiceCode(), /^LS-[A-Z2-9]{6}$/);
assert.equal(normalizeServiceCode(' ls-ab2cde '), 'LS-AB2CDE');
assert.equal(STATUS_STEPS.length, 8);
assert.throws(() => readAndValidateLattenspecialist({...lattenPayload, email: 'fout'}), /e-mailadres/);
assert.throws(() => readAndValidateLattenspecialist({...lattenPayload, logistics:'Gratis ophalen & terugbrengen (servicegebied)'}), /niet meer aangeboden/);
assert.throws(() => readAndValidateLattenspecialist({...lattenPayload, privacyConsent: false}), /toestemming/);
// All villages in both municipalities qualify for free pickup.
for (const addressCity of ['Alphen','Altforst','Appeltern','Beneden-Leeuwen','Boven-Leeuwen','Dreumel','Maasbommel','Wamel','Afferden','Deest','Druten','Horssen','Puiflijk']) {
  assert.equal(readAndValidateLattenspecialist({...lattenPayload,addressCity}).data.addressCity,addressCity);
}


// Requests no longer need checkbox confirmations. Legacy clients still default to one day.
const rentalData = readAndValidateStuiterbaas(stuiterPayload).data;
assert.equal(rentalData.rentalDays,1);
assert.equal(rentalData.rentalPrice,95);
assert.equal(rentalData.total,145);
assert.equal(rentalData.endDate,stuiterPayload.date);
for (const key of ['privateSite','powerAvailable','adultHelper','privacyConsent']) assert.equal(readAndValidateStuiterbaas({...stuiterPayload,[key]:false}).data[key],undefined);
assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,turnstileToken:''}),/beveiligingscontrole/);
assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,name:''}),/verplichte/);
for (const rentalDays of ['0','3','2abc',-1]) assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,rentalDays}),/huurdagen/);
assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,date:'2099-02-30'}),/datum/);
assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,endTime:'09:00'}),/eindtijd/);
assert.throws(()=>readAndValidateStuiterbaas({...stuiterPayload,endTime:'25:00'}),/tijden/);
assert.equal(readAndValidateStuiterbaas({...stuiterPayload,date:'2100-02-28',rentalDays:2}).data.endDate,'2100-03-01');
assert.equal(readAndValidateStuiterbaas({...stuiterPayload,date:'2104-02-28',rentalDays:2}).data.endDate,'2104-02-29');
assert.equal(readAndValidateStuiterbaas({...stuiterPayload,date:'2099-03-29',rentalDays:2}).data.endDate,'2099-03-30');

// Longer rentals are requests for a quote, never a fixed or client-supplied price.
const longerPayload = {...stuiterPayload, date:'2099-12-31', rentalDays:'longer', endDate:'2100-01-03', rentalPrice:1, total:1};
const longerData = readAndValidateStuiterbaas(longerPayload).data;
assert.equal(longerData.rentalDays,4);
assert.equal(longerData.endDate,'2100-01-03');
assert.equal(longerData.rentalPrice,null);
assert.equal(longerData.total,null);
assert.equal(longerData.deposit,50);
for(const endDate of ['', '2100-02-30', '<invalid>']) assert.throws(()=>readAndValidateStuiterbaas({...longerPayload,endDate}),/einddatum/);
for(const endDate of ['2099-12-30','2099-12-31','2100-01-01']) assert.throws(()=>readAndValidateStuiterbaas({...longerPayload,endDate}),/minimaal drie dagen/);
assert.equal(readAndValidateStuiterbaas({...longerPayload,endDate:'2100-01-02'}).data.rentalDays,3);
assert.equal(readAndValidateStuiterbaas({...stuiterPayload,endDate:'2100-01-03'}).data.endDate,stuiterPayload.date);

const blocked = await worker.fetch(new Request('https://worker.example', {method: 'POST', headers: {Origin: 'https://example.com', 'Content-Type': 'application/json'}, body: JSON.stringify(lattenPayload)}), baseEnv);
assert.equal(blocked.status, 403);
for (const origin of [stuiterOrigin, lattenOrigin]) {
  const preflight = await worker.fetch(new Request('https://worker.example', {method: 'OPTIONS', headers: {Origin: origin}}), baseEnv);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
}

const requests = [];
class MemoryKV {
  constructor() { this.values = new Map(); }
  async put(key, value) { this.values.set(key, String(value)); }
  async get(key, type) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === 'json' ? JSON.parse(value) : value;
  }
  async list({prefix = ''} = {}) {
    return {keys: [...this.values.keys()].filter(key => key.startsWith(prefix)).map(name => ({name})), list_complete: true};
  }
}
const store = new MemoryKV();
let euRecord;
const euDb = {async batch(statements) { return Promise.all(statements.map(statement=>statement.run())); }, prepare(sql) { return {async run() { return {success:true}; }, bind(...values) { return {
  async run() { if (sql.startsWith('INSERT OR IGNORE INTO records')) euRecord={reference:values[0],payload:values[1],revision:0,assigned_to:null}; return {success:true}; },
  async first() { return sql.startsWith('SELECT * FROM records') ? euRecord : null; }
}; }}; }};
const unusedKv = new MemoryKV();
await saveLattenspecialistReservation(lattenPayload, 'LS-2609-EUONLY', {LATTENSPECIALIST_TEAM_DB:euDb,LATTENSPECIALIST_RESERVATIONS_KV:unusedKv});
assert.equal(JSON.parse(euRecord.payload).email,lattenPayload.email);
assert.equal((await unusedKv.list({prefix:'reservation:'})).keys.length,0);
let lookupCity = 'Wamel';
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  requests.push({url: String(url), options});
  if (String(url).includes('siteverify')) return new Response(JSON.stringify({success: true}), {status: 200, headers: {'Content-Type': 'application/json'}});
  if (String(url).includes('api.pdok.nl')) return new Response(JSON.stringify({response: {docs: [{postcode: '6659BB', huisnummer: 13, huis_nlt: '13', straatnaam: 'Hollenhof', woonplaatsnaam: lookupCity}]}}), {status: 200, headers: {'Content-Type': 'application/json'}});
  return new Response(JSON.stringify({id: 'email-test'}), {status: 200, headers: {'Content-Type': 'application/json'}});
};
try {
  const testEnv = {...baseEnv, LATTENSPECIALIST_RESERVATIONS_KV: store};
  const adminHeaders = {Origin: lattenOrigin, Authorization: 'Bearer admin-secret-test', 'Content-Type': 'application/json'};
  const saveDates = await worker.fetch(new Request('https://worker.example/api/admin/availability', {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({dates: ['2099-11-28', '2099-12-05']})}), testEnv);
  assert.equal(saveDates.status, 200);
  const publicDates = await worker.fetch(new Request('https://worker.example/api/availability', {method: 'GET', headers: {Origin: lattenOrigin}}), testEnv);
  assert.deepEqual((await publicDates.json()).dates, ['2099-11-28', '2099-12-05']);
  const addressResponse = await worker.fetch(new Request('https://worker.example/api/address?postcode=6659BB&houseNumber=13', {headers: {Origin: lattenOrigin}}), testEnv);
  const addressResult = await addressResponse.json();
  assert.equal(addressResponse.status, 200);
  assert.equal(addressResult.address.address, 'Hollenhof 13, 6659 BB Wamel');
  assert.equal(addressResult.address.freePickup, true);
  for (const [city,expected] of [['Deest',true],['Puiflijk',true],['Winssen',false]]) {
    lookupCity=city;
    const checked=await worker.fetch(new Request('https://worker.example/api/address?postcode=6659BB&houseNumber=13', {headers:{Origin:lattenOrigin}}),testEnv);
    assert.equal((await checked.json()).address.freePickup,expected,city);
  }
  lookupCity='Wamel';
  requests.length = 0;
  const lattenResponse = await worker.fetch(new Request('https://worker.example', {method: 'POST', headers: {Origin: lattenOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify(lattenPayload)}), testEnv);
  const lattenResult = await lattenResponse.json();
  assert.equal(lattenResponse.status, 202);
  assert.match(lattenResult.reference, /^LS-/);
  const lattenMessage = JSON.parse(requests[1].options.body);
  assert.deepEqual(lattenMessage.to, ['info@lattenspecialist.nl']);
  assert.match(lattenMessage.subject, /^\[Lattenspecialist aanvraag\].*Onderhoud/);
  assert.match(lattenMessage.text, /Bestemming: Sölden/);
  assert.match(lattenMessage.text, /WhatsApp-statusupdates: Ja, toestemming gegeven/);
  assert.match(lattenMessage.text, /Gewenste brengdatum: 2099-11-28/);
  assert.deepEqual(JSON.parse(requests[2].options.body).to, ['peter@example.nl']);
  assert.equal((await store.list({prefix: 'reservation:'})).keys.length, 1);

  const unauthorized = await worker.fetch(new Request('https://worker.example/api/admin/reservations', {method: 'GET', headers: {Origin: lattenOrigin}}), testEnv);
  assert.equal(unauthorized.status, 401);

  const manualPayload = {service:'Onderhoud',sourceChannel:'Telefoon',name:'Telefonische klant',phone:'0612345678',email:'',material:'Snowboard',amount:'1',package:'Zilver',logistics:'Zelf brengen en zelf ophalen',pickupDate:'In overleg',urgent:'Nee',notes:'Voorkeursmoment: zaterdagmiddag',whatsappConsent:false};
  const manualResponse = await worker.fetch(new Request('https://worker.example/api/admin/reservations', {method:'POST',headers:adminHeaders,body:JSON.stringify(manualPayload)}),testEnv);
  const manualResult = await manualResponse.json();
  assert.equal(manualResponse.status,201);
  assert.match(manualResult.record.reference,/^LS-/);
  assert.equal(manualResult.record.sourceChannel,'Telefoon');
  assert.equal(manualResult.record.email,'');

  const adminList = await worker.fetch(new Request('https://worker.example/api/admin/reservations', {method: 'GET', headers: adminHeaders}), testEnv);
  const adminResult = await adminList.json();
  assert.equal(adminList.status, 200);
  assert.equal(adminResult.records.length, 2);
  const publicEntry=adminResult.records.find(record=>record.email===lattenPayload.email);
  assert.equal(publicEntry.whatsappConsent, true);

  const updateResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${lattenResult.reference}`, {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({generateServiceCode: true, currentStep: 4, status: STATUS_STEPS[3], expectedReady: '2099-12-03', note: 'Kanten gecontroleerd.', whatsappConsent: false, waxType: 'Premium koudweerwax', paymentAmount: '44.95', paymentUrl: 'https://example.test/betalen'})}), testEnv);
  const updateResult = await updateResponse.json();
  assert.equal(updateResponse.status, 200);
  assert.match(updateResult.record.serviceCode, /^LS-[A-Z2-9]{6}$/);
  assert.equal(updateResult.record.currentStep, 4);
  assert.equal(updateResult.record.whatsappConsent, false);
  assert.equal(updateResult.record.waxType, 'Premium koudweerwax');
  assert.equal(updateResult.record.paymentAmount, '44.95');

  const consentResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${lattenResult.reference}`, {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({currentStep: 4, whatsappConsent: true, sendStatusEmail: true, sendWhatsApp: true})}), testEnv);
  const consentResult = await consentResponse.json();
  assert.equal(consentResponse.status, 200);
  assert.equal(consentResult.record.whatsappConsent, true);
  assert.equal(consentResult.notifications.email.sent, true);
  assert.equal(consentResult.notifications.whatsapp.reason, 'not_configured');

  const paymentResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${lattenResult.reference}`, {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({sendPaymentEmail: true})}), testEnv);
  const paymentResult = await paymentResponse.json();
  assert.equal(paymentResult.notifications.paymentEmail.sent, true);

  const emptyPaymentReference = 'LS-2609-EMPTY2';
  await store.put(`reservation:${emptyPaymentReference}`, JSON.stringify({...publicEntry, reference:emptyPaymentReference, paymentAmount:'', paymentUrl:''}));
  requests.length = 0;
  const emptyPaymentResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${emptyPaymentReference}`, {method:'PATCH',headers:adminHeaders,body:JSON.stringify({sendPaymentEmail:true,sendWhatsApp:true,notificationType:'payment'})}),testEnv);
  assert.equal(emptyPaymentResponse.status,400);
  assert.match((await emptyPaymentResponse.json()).message,/bedrag en geldige betaallink/);
  assert.equal(requests.some(request => request.url.includes('api.resend.com') || request.url.includes('graph.facebook.com')),false);

  const closeResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${lattenResult.reference}`, {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({closed: true})}), testEnv);
  assert.ok((await closeResponse.json()).record.closedAt);

  const statusResponse = await worker.fetch(new Request(`https://worker.example/api/status/${updateResult.record.serviceCode}`, {method: 'GET', headers: {Origin: lattenOrigin}}), testEnv);
  const statusResult = await statusResponse.json();
  assert.equal(statusResponse.status, 200);
  assert.equal(statusResult.record.status, 'Materiaal ontvangen');
  assert.equal(statusResult.record.email, undefined);
  assert.equal(statusResult.record.phone, undefined);
  assert.equal(statusResult.record.waxType, 'Premium koudweerwax');

  const whatsappEnv = {...testEnv, WHATSAPP_ACCESS_TOKEN: 'meta-test', WHATSAPP_PHONE_NUMBER_ID: '123456', LATTENSPECIALIST_WHATSAPP_STATUS_TEMPLATE: 'status_update'};
  const autoWhatsappResponse = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${lattenResult.reference}`, {method: 'PATCH', headers: adminHeaders, body: JSON.stringify({currentStep: 5, status: STATUS_STEPS[4], whatsappConsent: true, sendWhatsApp: true})}), whatsappEnv);
  const autoWhatsappResult = await autoWhatsappResponse.json();
  assert.equal(autoWhatsappResult.notifications.whatsapp.sent, true);
  assert.ok(requests.some(request => request.url.includes('graph.facebook.com/v23.0/123456/messages')));
  const statusMessage = JSON.parse(requests.findLast(request => request.url.includes('graph.facebook.com')).options.body);
  assert.equal(statusMessage.template.components[0].parameters[3].text, `https://lattenspecialist.nl/app.html#status=${updateResult.record.serviceCode}`);

  // First status notification must already contain a working personal link.
  const newReference = 'LS-2609-NEW234';
  await store.put(`reservation:${newReference}`, JSON.stringify({...publicEntry, reference:newReference, serviceCode:null}));
  const firstNotify = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${newReference}`, {method:'PATCH',headers:adminHeaders,body:JSON.stringify({sendWhatsApp:true,sendStatusEmail:true})}),whatsappEnv);
  const firstResult = await firstNotify.json();
  assert.equal(firstNotify.status,200);
  const personalCode = firstResult.record.serviceCode;
  assert.match(personalCode,/^LS-[A-Z2-9]{6}$/);
  assert.equal(await store.get(`service:${personalCode}`),newReference);
  const personalUrl = `https://lattenspecialist.nl/app.html#status=${personalCode}`;
  const firstEmail = JSON.parse(requests.findLast(request => request.url.includes('api.resend.com')).options.body);
  assert.ok(firstEmail.text.includes(personalUrl));
  assert.ok(firstEmail.html.includes(`href="${personalUrl}"`));
  const firstWhatsApp = JSON.parse(requests.findLast(request => request.url.includes('graph.facebook.com')).options.body);
  assert.equal(firstWhatsApp.template.components[0].parameters[3].text,personalUrl);
  const followup = await worker.fetch(new Request(`https://worker.example/api/admin/reservations/${newReference}`, {method:'PATCH',headers:adminHeaders,body:JSON.stringify({sendWhatsApp:true})}),whatsappEnv);
  assert.equal((await followup.json()).record.serviceCode,personalCode);
  const directStatus = await worker.fetch(new Request(`https://worker.example/api/status/${personalCode}`,{headers:{Origin:lattenOrigin}}),testEnv);
  const directRecord = (await directStatus.json()).record;
  assert.equal(directRecord.code,personalCode);
  for (const field of ['name','email','phone','address','postcode','paymentUrl']) assert.equal(directRecord[field],undefined);

  requests.length = 0;
  const stuiterResponse = await worker.fetch(new Request('https://worker.example', {method: 'POST', headers: {Origin: stuiterOrigin, 'Content-Type': 'application/json'}, body: JSON.stringify(stuiterPayload)}), baseEnv);
  assert.equal(stuiterResponse.status, 202);
  const stuiterMessage = JSON.parse(requests[1].options.body);
  assert.deepEqual(stuiterMessage.to, ['verhuur@stuiterbaas.nl']);
  assert.match(stuiterMessage.subject, /Reserveringsaanvraag/);
  assert.doesNotMatch(stuiterMessage.text + stuiterMessage.html, /aanvrager bevestigde/);
  assert.match(stuiterMessage.text, /Huur: €95/);
  assert.match(stuiterMessage.text, /Borg bovenop de huur: €50/);
  assert.match(stuiterMessage.text, /Totaal inclusief borg: €145/);
  requests.length = 0;
  const twoDays = await worker.fetch(new Request('https://worker.example', {method:'POST',headers:{Origin:stuiterOrigin,'Content-Type':'application/json'},body:JSON.stringify({...stuiterPayload,date:'2099-12-31',rentalDays:'2',startTime:'18:00',endTime:'10:00',rentalPrice:1,deposit:0,total:1})}),baseEnv);
  assert.equal(twoDays.status,202);
  const twoDayMessage = JSON.parse(requests[1].options.body);
  for (const value of ['Huurperiode: 2 dagen','Van: 2099-12-31 om 18:00','Tot: 2100-01-01 om 10:00','Huur: €150','Borg bovenop de huur: €50','Totaal inclusief borg: €200']) assert.ok(twoDayMessage.text.includes(value),value);
  assert.doesNotMatch(twoDayMessage.text + twoDayMessage.html, /aanvrager bevestigde/);

  requests.length = 0;
  const longerResponse = await worker.fetch(new Request('https://worker.example', {method:'POST',headers:{Origin:stuiterOrigin,'Content-Type':'application/json'},body:JSON.stringify(longerPayload)}),baseEnv);
  assert.equal(longerResponse.status,202);
  const longerMessage = JSON.parse(requests[1].options.body);
  for(const text of ['Huurperiode: 4 dagen','Huur: In overleg','Borg bovenop de huur: €50','Totaal inclusief borg: Nog af te spreken','Tot: 2100-01-03']) assert.ok(longerMessage.text.includes(text),text);
  assert.match(longerMessage.html,/In overleg/);
  assert.doesNotMatch(longerMessage.text + longerMessage.html,/€null|€undefined|€150|€95|€200|€145/);
} finally {
  globalThis.fetch = nativeFetch;
}
console.log('Combined worker, reservation management and public status tests passed.');
