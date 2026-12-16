import {securityEnabled,adminSession,handleAdminSecurity,workspaceAllowed,workspaceResponse} from './admin-security.js';
import {maintenancePriceQuote} from './maintenance-pricing.js';
import {readInvoiceTransfer,invoiceTransferToken} from './invoice-transfer.js';
import {centralHrm,centralHrmEnabled,verifyHrmExport} from './hrm-bridge.js';
import {legacyHrmMembers} from './operations.js';
import {completeStuiterbaasBooking, stuiterbaasPhone} from './stuiterbaas-whatsapp.js';
import {handleMetrics} from './metrics.js';
import {handleTeam, TeamError, teamRecord, teamStatusRecord, mergeTeamRecords, ensureTeamRecord, saveOwnerRecord, purgeOwnerTrash} from './team.js';
import {handleOperations, verifyAdminAccessCode} from './operations.js';
import {handleInventory, validMaintenanceSelection, materialPlans} from './inventory.js';
import {handleAccounting} from './accounting.js';
import {handleAdminRecovery} from './admin-recovery.js';
import {handleAdminPush,queueReservationPush,deliverPushOutbox} from './admin-push.js';

const JSON_HEADERS = {'Content-Type': 'application/json; charset=utf-8'};
class ValidationError extends Error {}

const STATUS_STEPS = [
  'Aanvraag ontvangen',
  'Ophalen of brengen gepland',
  'Materiaal ontvangen',
  'Inspectie uitgevoerd',
  'Onderhoud gestart',
  'Wax koelt af',
  'Finish en eindcontrole',
  'Klaar voor ophalen of terugbrengen'
];

const WAX_OPTIONS = [
  'Nog te bepalen',
  'Premium warmweerwax',
  'Premium universele wax',
  'Premium koudweerwax',
  'Premium wax voor harde sneeuw en kunstsneeuw'
];

const FREE_PICKUP_CITIES = [
  'Afferden', 'Alphen', 'Altforst', 'Appeltern', 'Beneden-Leeuwen', 'Boven-Leeuwen',
  'Deest', 'Dreumel', 'Druten', 'Horssen', 'Maasbommel', 'Puiflijk', 'Wamel'
];

const clean = (value, maxLength) => String(value || '')
  .replace(/[\u0000-\u001f\u007f]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, maxLength);

const csv = value => String(value || '').split(',').map(item => item.trim()).filter(Boolean);
const escapeHtml = value => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const json = (body, status, origin) => new Response(JSON.stringify(body), {
  status,
  headers: {
    ...JSON_HEADERS,
    ...(origin ? {'Access-Control-Allow-Origin': origin} : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
    'Cache-Control': 'no-store'
  }
});

const getSite = (origin, env) => {
  if (origin === (env.STUITERBAAS_ORIGIN || 'https://stuiterbaas.nl')) return 'stuiterbaas';
  const websiteOrigins = csv(env.LATTENSPECIALIST_ORIGINS || 'https://lattenspecialist.nl,https://www.lattenspecialist.nl');
  const nativeAppOrigins = csv(env.LATTENSPECIALIST_APP_ORIGINS || 'capacitor://localhost,https://localhost,http://localhost');
  if ([...websiteOrigins, ...nativeAppOrigins].includes(origin)) return 'lattenspecialist';
  return null;
};

const verifyTurnstile = async (token, secret, remoteIp) => {
  const body = new FormData();
  body.append('secret', secret);
  body.append('response', token);
  if (remoteIp) body.append('remoteip', remoteIp);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {method: 'POST', body});
  const result = await response.json();
  return result.success === true;
};

const stuiterbaasRentalDetails = (raw) => {
  const rentalDays = String(raw.rentalDays ?? '1');
  if (!['1', '2', 'longer'].includes(rentalDays)) throw new ValidationError('Kies één of twee huurdagen, of langer huren in overleg.');
  const date = clean(raw.date, 10);
  const start = new Date(date + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== date) throw new ValidationError('Controleer de datum.');
  if (rentalDays === 'longer') {
    const endDate = clean(raw.endDate, 10);
    const end = new Date(endDate + 'T12:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || Number.isNaN(end.getTime()) || end.toISOString().slice(0, 10) !== endDate) throw new ValidationError('Kies een geldige einddatum voor de langere huurperiode.');
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
    if (days < 3) throw new ValidationError('Kies bij langer huren een periode van minimaal drie dagen.');
    return {rentalDays: days, endDate, rentalPrice: null, deposit: 50, total: null};
  }
  start.setUTCDate(start.getUTCDate() + Number(rentalDays) - 1);
  const rentalPrice = rentalDays === '2' ? 150 : 95;
  return {rentalDays: Number(rentalDays), endDate: start.toISOString().slice(0, 10), rentalPrice, deposit: 50, total: rentalPrice + 50};
};

const readAndValidateStuiterbaas = raw => {
  const data = {
    name: clean(raw.name, 80), phone: clean(raw.phone, 30), email: clean(raw.email, 120),
    date: clean(raw.date, 10), location: clean(raw.location, 140), startTime: clean(raw.startTime, 5),
    endTime: clean(raw.endTime, 5), notes: clean(raw.notes, 600), website: clean(raw.website, 120),
    whatsappConsent: raw.whatsappConsent === true, turnstileToken: clean(raw.turnstileToken, 2048)
  };
  if (data.website) return {data, spam: true};
  if (!data.name || !data.phone || !data.location || !data.date || !data.startTime || !data.endTime) throw new ValidationError('Vul alle verplichte velden in.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date) || !/^\d{2}:\d{2}$/.test(data.startTime) || !/^\d{2}:\d{2}$/.test(data.endTime)) throw new ValidationError('Controleer de datum en tijden.');
  const requestedDate = new Date(`${data.date}T23:59:59Z`);
  if (Number.isNaN(requestedDate.getTime()) || requestedDate < new Date()) throw new ValidationError('Kies een datum vanaf vandaag.');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new ValidationError('Controleer het e-mailadres.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.endTime)) throw new ValidationError('Controleer de tijden.');
  if (data.whatsappConsent && !stuiterbaasPhone(data.phone)) throw new ValidationError('Controleer je WhatsApp-nummer. Gebruik voor een buitenlands nummer ook de landcode.');
  Object.assign(data, stuiterbaasRentalDetails(raw));
  if (data.rentalDays === 1 && data.endTime <= data.startTime) throw new ValidationError('De eindtijd moet na de starttijd liggen.');
  if (!data.turnstileToken) throw new ValidationError('Voltooi de beveiligingscontrole.');
  return {data, spam: false};
};

const readAndValidateLattenspecialist = (raw, trustedAdmin = false) => {
  const data = {
    service: clean(raw.service, 24), material: clean(raw.material, 40), amount: clean(raw.amount, 3),
    package: clean(raw.package, 60), logistics: clean(raw.logistics, 100), pickupDate: clean(raw.pickupDate || raw.pickupday, 30),
    urgent: clean(raw.urgent, 80), destination: clean(raw.destination, 100), skidate: '',
    conditions: clean(raw.conditions, 80), rentaltype: clean(raw.rentaltype, 60), height: clean(raw.height, 3),
    shoesize: clean(raw.shoesize, 20), level: clean(raw.level, 30), rentfrom: clean(raw.rentfrom, 10),
    rentto: clean(raw.rentto, 10), name: clean(raw.name, 80), phone: clean(raw.phone, 30),
    email: clean(raw.email, 120), postcode: clean(raw.postcode, 12), houseNumber: clean(raw.houseNumber, 16), address: clean(raw.address, 180), addressCity: clean(raw.addressCity, 100),
    notes: clean(raw.notes, 800), maintenanceSelection: clean(raw.maintenanceSelection, 5000), performanceWax: clean(raw.performanceWax, 100),
    firstWaxCount: Number(raw.firstWaxCount ?? 0), waxstickCount: Number(raw.waxstickCount ?? 0),
    website: clean(raw.website, 120), turnstileToken: clean(raw.turnstileToken, 2048),
    privacyConsent: raw.privacyConsent === true, termsConsent: raw.termsConsent === true, whatsappConsent: raw.whatsappConsent === true,
    quickReservation: raw.quickReservation === true, sourceChannel: clean(raw.sourceChannel, 30)
  };
  if (data.website) return {data, spam: true};
  if (!['Onderhoud', 'Verhuur'].includes(data.service)) throw new ValidationError('Kies onderhoud of verhuur.');
  if (!data.name || !data.phone || (!trustedAdmin && data.service !== 'Onderhoud' && !data.quickReservation && !data.email)) throw new ValidationError(trustedAdmin || data.quickReservation || data.service==='Onderhoud' ? 'Vul naam en telefoonnummer in.' : 'Vul naam, telefoonnummer en e-mailadres in.');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new ValidationError('Controleer het e-mailadres.');
  if (data.service === 'Onderhoud' && (!data.material || !/^\d{1,2}$/.test(data.amount) || Number(data.amount) < 1 || Number(data.amount) > 20 || !data.package)) throw new ValidationError('Controleer het materiaal, aantal en pakket.');
  if (data.service === 'Onderhoud' && !validMaintenanceSelection(data.maintenanceSelection)) throw new ValidationError('De gekozen onderhoudspakketten of meerwerken zijn ongeldig.');
  if (![data.firstWaxCount,data.waxstickCount].every(value => Number.isInteger(value) && value >= 0 && value <= 20)) throw new ValidationError('Controleer de aantallen voor extra reiniging en waxsticks.');
  if (data.service === 'Onderhoud' && !data.pickupDate) throw new ValidationError('Kies een brengdatum of kies in overleg.');
  if (data.service === 'Onderhoud' && data.pickupDate !== 'In overleg' && !isIsoDate(data.pickupDate)) throw new ValidationError('Controleer de gekozen brengdatum.');
  if (data.service === 'Onderhoud' && /gratis ophalen|terugbrengen|ophaalservice|bezorg/i.test(data.logistics)) throw new ValidationError('Haal- en brengservice wordt niet meer aangeboden. Kies zelf brengen en ophalen in Wamel.');
  if (data.service === 'Verhuur' && !data.rentaltype) throw new ValidationError('Kies wat je wilt huren.');
  for (const dateValue of [data.skidate, data.rentfrom, data.rentto].filter(Boolean)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) throw new ValidationError('Controleer de ingevulde datum.');
  }
  if (data.rentfrom && data.rentto && data.rentto < data.rentfrom) throw new ValidationError('De einddatum ligt vóór de begindatum.');
  if (!trustedAdmin && !data.privacyConsent) throw new ValidationError('Geef toestemming om je aanvraag te verwerken.');
  if (!trustedAdmin && data.quickReservation && !data.termsConsent) throw new ValidationError('Ga akkoord met de servicevoorwaarden voordat je reserveert.');
  if (!trustedAdmin && data.quickReservation && !data.whatsappConsent) throw new ValidationError('Geef toestemming om via WhatsApp contact op te nemen over deze aanvraag.');
  if (!trustedAdmin && !data.turnstileToken) throw new ValidationError('Voltooi de beveiligingscontrole.');
  if(data.service==='Onderhoud'&&data.maintenanceSelection)data.priceQuote=maintenancePriceQuote(data.maintenanceSelection,data);
  return {data, spam: false};
};

const createReference = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('');
  const now = new Date();
  return `LS-${String(now.getUTCFullYear()).slice(-2)}${String(now.getUTCMonth() + 1).padStart(2, '0')}-${suffix}`;
};

const createServiceCode = () => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `LS-${Array.from(bytes, byte => alphabet[byte % alphabet.length]).join('')}`;
};

const serviceCodePattern = /^LS-(?:\d{2}(?:0[1-9]|1[0-2])-[A-Z0-9]{6}|[A-Z2-9]{6})$/;
const serviceMonth = () => {
  const date = new Intl.DateTimeFormat('nl-NL',{timeZone:'Europe/Amsterdam',year:'2-digit',month:'2-digit'}).formatToParts();
  return date.find(part=>part.type==='year').value + date.find(part=>part.type==='month').value;
};
const normalizeServiceCode = value => clean(value, 24).toUpperCase().replace(/\s+/g, '');
const normalizePostcode = value => clean(value, 12).toUpperCase().replace(/\s+/g, '');
const isIsoDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const isHttpsUrl = value => {
  try { return new URL(String(value || '')).protocol === 'https:'; } catch { return false; }
};
const normalizeWhatsAppPhone = value => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `31${digits.slice(1)}`;
  return digits;
};

const constantTimeEqual=(expected,supplied)=>{
  if (!expected || expected.length !== supplied.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected.charCodeAt(index) ^ supplied.charCodeAt(index);
  return difference === 0;
};

const isAdminAuthorized = async (request, env) => {
  const expected = String(env.LATTENSPECIALIST_ADMIN_TOKEN || '');
  const authorization = request.headers.get('Authorization') || '';
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if(env.LATTENSPECIALIST_TEAM_DB){
    try{
      const setting=await env.LATTENSPECIALIST_TEAM_DB.prepare("SELECT setting_value FROM hrm_settings WHERE setting_key='admin_access_hash'").first();
      if(setting)return verifyAdminAccessCode(supplied,setting.setting_value,env);
    }catch{return false;}
  }
  return constantTimeEqual(expected,supplied);
};

const requireReservationStore = env => {
  if (!env.LATTENSPECIALIST_RESERVATIONS_KV) throw new Error('Reservation storage is unavailable.');
  return env.LATTENSPECIALIST_RESERVATIONS_KV;
};

const getAvailability = async env => {
  const stored = await requireReservationStore(env).get('settings:availability', 'json');
  const today = new Date().toISOString().slice(0, 10);
  const dates = Array.isArray(stored?.dates) ? stored.dates.filter(date => isIsoDate(date) && date >= today).sort() : [];
  return {dates: [...new Set(dates)].slice(0, 80), updatedAt: stored?.updatedAt || null};
};

const saveAvailability = async (raw, env) => {
  const today = new Date().toISOString().slice(0, 10);
  const dates = [...new Set((Array.isArray(raw.dates) ? raw.dates : []).map(value => clean(value, 10)).filter(date => isIsoDate(date) && date >= today))].sort().slice(0, 80);
  const stored = {dates, updatedAt: new Date().toISOString()};
  await requireReservationStore(env).put('settings:availability', JSON.stringify(stored));
  return stored;
};

const lookupDutchAddress = async (postcodeInput, houseNumberInput) => {
  const postcode = normalizePostcode(postcodeInput);
  const houseNumber = clean(houseNumberInput, 16);
  if (!/^\d{4}[A-Z]{2}$/.test(postcode) || !/^\d{1,5}[A-Z0-9 -]{0,10}$/i.test(houseNumber)) throw new ValidationError('Vul een geldige postcode en huisnummer in.');
  const url = new URL('https://api.pdok.nl/bzk/locatieserver/search/v3_1/free');
  url.searchParams.set('q', `${postcode} ${houseNumber}`);
  url.searchParams.append('fq', 'type:adres');
  url.searchParams.set('rows', '5');
  url.searchParams.set('fl', 'weergavenaam straatnaam huisnummer huisletter huisnummertoevoeging huis_nlt postcode woonplaatsnaam');
  const response = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!response.ok) throw new Error('PDOK address lookup failed.');
  const result = await response.json();
  const requestedNumber = Number(houseNumber.match(/^\d+/)?.[0]);
  const requestedHouse = houseNumber.toUpperCase().replace(/\s+/g, '');
  const record = (result.response?.docs || []).find(item => {
    const candidate = clean(item.huis_nlt || `${item.huisnummer || ''}${item.huisletter || ''}${item.huisnummertoevoeging || ''}`, 30).toUpperCase().replace(/\s+/g, '');
    return normalizePostcode(item.postcode) === postcode && Number(item.huisnummer) === requestedNumber && (/^\d+$/.test(requestedHouse) || candidate === requestedHouse);
  });
  if (!record) return null;
  const number = clean(record.huis_nlt || `${record.huisnummer || ''}${record.huisletter || ''}${record.huisnummertoevoeging || ''}`, 30);
  const street = clean(record.straatnaam, 100);
  const city = clean(record.woonplaatsnaam, 100);
  return {postcode: `${postcode.slice(0, 4)} ${postcode.slice(4)}`, houseNumber: number, street, city, address: `${street} ${number}, ${postcode.slice(0, 4)} ${postcode.slice(4)} ${city}`, freePickup: FREE_PICKUP_CITIES.includes(city)};
};

const listReservations = async env => {
  const store = requireReservationStore(env);
  const records = [];
  let cursor;
  do {
    const page = await store.list({prefix: 'reservation:', cursor});
    const values = await Promise.all((page.keys || []).map(key => store.get(key.name, 'json')));
    records.push(...values.filter(Boolean));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  records.sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
  return mergeTeamRecords(records, env);
};

const assignUniqueServiceCode = async (store, env) => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = createServiceCode();
    if (!await store.get(`service:${code}`) && !await teamStatusRecord(code, env)) return code;
  }
  throw new Error('Unable to create a unique service code.');
};

const updateReservation = async (reference, raw, env) => {
  const store = requireReservationStore(env);
  const key = `reservation:${reference}`;
  const record = await teamRecord(reference, env) || await store.get(key, 'json');
  if (!record || record.purgedAt) return null;
  if (env.LATTENSPECIALIST_TEAM_DB) await ensureTeamRecord(record, env);
  const trashAction = raw.trashAction;
  if (trashAction === 'remove' || trashAction === 'restore') {
    const restoring = trashAction === 'restore';
    if (Boolean(record.deletedAt) !== restoring) throw new TeamError('De aanvraag is al verplaatst. Vernieuw het overzicht.',409);
    const timestamp = new Date().toISOString();
    const updated = {...record, updatedAt:timestamp};
    if (restoring) {
      updated.closedAt = record.closedBeforeDeletion ?? null;
      delete updated.deletedAt;
      delete updated.closedBeforeDeletion;
    } else {
      updated.closedBeforeDeletion = record.closedAt ?? null;
      updated.deletedAt = timestamp;
      updated.closedAt = record.closedAt || timestamp;
    }
    if (env.LATTENSPECIALIST_TEAM_DB) return saveOwnerRecord(updated, {revision:raw.revision, trashAction}, env);
    await store.put(key, JSON.stringify(updated));
    return updated;
  }
  if (record.deletedAt) throw new TeamError('Zet deze aanvraag eerst terug uit de prullenbak.',409);
  const moveToWorkshop = raw.moveToWorkshop === true;
  if (moveToWorkshop && (record.service !== 'Onderhoud' || record.closedAt || Number(record.currentStep) !== 3)) {
    throw new TeamError('Alle sets moeten in ontvangst zijn genomen voordat je de aanvraag doorzet.',409);
  }
  if (moveToWorkshop && env.LATTENSPECIALIST_TEAM_DB) {
    const outstanding = await env.LATTENSPECIALIST_TEAM_DB.prepare(`
      SELECT 1 FROM materials m
      WHERE m.reference=? AND m.is_training=0 AND m.internal_status<>'material_removed'
        AND (m.received_at IS NULL OR NOT EXISTS (
          SELECT 1 FROM maintenance_steps s
          WHERE s.material_id=m.id AND s.step_code='inspection' AND s.status='completed'
        ))
      LIMIT 1`).bind(record.reference).first();
    if (outstanding) throw new TeamError('Rond bij In ontvangst eerst de inspectie van iedere ontvangen set af.',409);
  }
  const converting = moveToWorkshop || raw.convertToWorkOrder === true;
  if (converting && (record.service !== 'Onderhoud' || record.closedAt)) throw new ValidationError('Alleen een open onderhoudsaanvraag kan een werkorder worden.');
  const currentStep = Math.max(converting ? 2 : 1, Math.min(STATUS_STEPS.length, (moveToWorkshop ? 4 : Number(raw.currentStep)) || Number(record.currentStep) || 1));
  const status = moveToWorkshop ? STATUS_STEPS[3] : clean(Object.prototype.hasOwnProperty.call(raw, 'status') ? raw.status : record.status, 100) || STATUS_STEPS[currentStep - 1];
  const customerStatus = converting && Number(record.currentStep || 1) === 1 ? 'Onderhoud in voorbereiding' : currentStep !== Number(record.currentStep || 1)
    ? (currentStep <= 1 ? 'Aanvraag ontvangen' : currentStep === 2 ? 'Afspraak bevestigd' : currentStep >= 8 ? 'Klaar om opgehaald te worden' : 'Materiaal ontvangen')
    : (record.customerStatus || customerVisibleStatus(record));
  const expectedReady = clean(Object.prototype.hasOwnProperty.call(raw, 'expectedReady') ? raw.expectedReady : record.expectedReady, 40);
  const note = clean(Object.prototype.hasOwnProperty.call(raw, 'note') ? raw.note : record.note, 320);
  const name = clean(Object.hasOwn(raw,'name') ? raw.name : record.name, 120);
  const phone = clean(Object.hasOwn(raw,'phone') ? raw.phone : record.phone, 40);
  const email = clean(Object.hasOwn(raw,'email') ? raw.email : record.email, 160);
  const notes = clean(Object.hasOwn(raw,'notes') ? raw.notes : record.notes, 4000);
  if (Object.hasOwn(raw,'name') && !name) throw new ValidationError('Vul de naam van de klant in.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('Controleer het e-mailadres.');
  const whatsappConsent = Object.prototype.hasOwnProperty.call(raw, 'whatsappConsent') ? raw.whatsappConsent === true : record.whatsappConsent === true;
  const closed = Object.prototype.hasOwnProperty.call(raw, 'closed') ? raw.closed === true : Boolean(record.closedAt);
  const waxType = clean(raw.waxType || record.waxType || 'Nog te bepalen', 100);
  if (!WAX_OPTIONS.includes(waxType)) throw new ValidationError('Kies een geldige waxsoort.');
  const paymentAmount = clean(Object.prototype.hasOwnProperty.call(raw, 'paymentAmount') ? raw.paymentAmount : record.paymentAmount, 20).replace(',', '.');
  if (paymentAmount && (!/^\d{1,4}(\.\d{1,2})?$/.test(paymentAmount) || Number(paymentAmount) <= 0)) throw new ValidationError('Vul een geldig bedrag in.');
  const paymentUrl = clean(Object.prototype.hasOwnProperty.call(raw, 'paymentUrl') ? raw.paymentUrl : record.paymentUrl, 500);
  if (paymentUrl && !isHttpsUrl(paymentUrl)) throw new ValidationError('De betaallink moet met https:// beginnen.');
  const details = {};
  const editable = {address:180,addressCity:100,postcode:12,houseNumber:16,logistics:100,
    pickupDate:30,destination:100,conditions:80,rentaltype:60,rentfrom:10,rentto:10};
  for (const [field, limit] of Object.entries(editable)) {
    if (Object.hasOwn(raw, field)) details[field] = clean(raw[field], limit);
  }
  if (details.pickupDate && details.pickupDate !== 'In overleg' && !isIsoDate(details.pickupDate)) {
    throw new ValidationError('Kies een geldige brengdatum.');
  }
  if (['rentfrom','rentto'].some(field => details[field] && !isIsoDate(details[field]))) {
    throw new ValidationError('Controleer de huurdatums.');
  }
  const rentalStart = details.rentfrom ?? record.rentfrom;
  const rentalEnd = details.rentto ?? record.rentto;
  if (rentalStart && rentalEnd && rentalEnd < rentalStart) throw new ValidationError('De einddatum ligt vóór de begindatum.');
  if (record.service === 'Onderhoud' && Object.hasOwn(raw, 'maintenanceSelection')) {
    const selection = clean(raw.maintenanceSelection, 5000);
    if (!selection || !validMaintenanceSelection(selection)) throw new ValidationError('Kies geldige werkzaamheden.');
    Object.assign(details, {maintenanceSelection:selection, material:clean(raw.material,40), amount:clean(raw.amount,3),
      package:clean(raw.package,60), urgent:clean(raw.urgent,80), waxstickCount:Number(raw.waxstickCount ?? record.waxstickCount ?? 0),
      firstWaxCount:Number(raw.firstWaxCount ?? record.firstWaxCount ?? 0), performanceWax:''});
    if (!details.material || !details.package || !/^(?:[1-9]|1[0-9]|20)$/.test(details.amount) ||
        ![details.waxstickCount,details.firstWaxCount].every(count=>Number.isInteger(count)&&count>=0&&count<=20)) {
      throw new ValidationError('Controleer materiaal, pakket en aantallen.');
    }
    const proposed = {...record,...details,waxType};
    const plans = materialPlans(proposed);
    if (plans.length > 20) throw new ValidationError('Kies maximaal 20 sets per aanvraag.');
    details.amount = String(plans.length);
    const hasSetEdits = Object.hasOwn(record,'materialSourceAmount');
    const db = env.LATTENSPECIALIST_TEAM_DB;
    if (db) {
      const issued = (await db.prepare('SELECT item_number,package_name,internal_status FROM materials WHERE reference=?').bind(reference).all()).results;
      const oldPlans = materialPlans({...record,amount:record.materialSourceAmount??record.amount});
      if (issued.some(({item_number:n}) => JSON.stringify(oldPlans[n-1]) !== JSON.stringify(plans[n-1]))) {
        throw new ValidationError('Er zijn al materiaalcodes uitgegeven voor de bestaande sets. Je kunt sets toevoegen zolang de bestaande sets en hun werkzaamheden op dezelfde positie blijven.');
      }
      if(hasSetEdits){
        const active=issued.filter(item=>item.internal_status!=='material_removed');
        const issuedNumbers=new Set(issued.map(item=>item.item_number));
        const pending=plans.filter((_,index)=>!issuedNumbers.has(index+1));
        const packages=new Set([...active.map(item=>item.package_name),...pending.map(item=>item.packageName)]);
        details.materialSourceAmount=String(plans.length);
        details.amount=String(active.length+pending.length);
        details.package=packages.size>1?'Meerdere pakketten':([...packages][0]||'Geen actieve sets');
      }
    }
    if(!hasSetEdits)details.priceQuote = maintenancePriceQuote(selection, proposed);
  }
  const defaultPlannedMinutes = record.service === 'Onderhoud' ? Math.max(1, Math.min(20, Number(record.amount) || 1)) * 60 : 0;
  const plannedMinutes = Object.prototype.hasOwnProperty.call(raw, 'plannedMinutes') ? Number(raw.plannedMinutes) : Number(record.plannedMinutes ?? defaultPlannedMinutes);
  if (!Number.isInteger(plannedMinutes) || plannedMinutes < 0 || plannedMinutes > 2400 || (plannedMinutes > 0 && plannedMinutes < 15)) throw new ValidationError('Plan tussen 15 minuten en 40 uur voor deze aanvraag.');
  const sendsPaymentRequest = raw.sendPaymentEmail === true || (raw.sendWhatsApp === true && raw.notificationType === 'payment');
  if (sendsPaymentRequest && (!paymentAmount || !paymentUrl)) throw new ValidationError('Vul eerst een bedrag en geldige betaallink in.');
  let serviceCode = normalizeServiceCode(Object.hasOwn(raw,'serviceCode') ? raw.serviceCode : record.serviceCode);
  if (/^[A-Z2-9]{6}$/.test(serviceCode)) serviceCode = `LS-${serviceCode}`;
  if ((converting || raw.generateServiceCode === true || raw.sendStatusEmail === true || raw.sendWhatsApp === true) && !serviceCode) serviceCode = await assignUniqueServiceCode(store, env);
  if (serviceCode && !serviceCodePattern.test(serviceCode)) throw new ValidationError('Gebruik LS- gevolgd door zes letters of cijfers van 2 t/m 9.');
  if (serviceCode) {
    const existing = await teamStatusRecord(serviceCode, env);
    const owner = existing?.reference || await store.get(`service:${serviceCode}`);
    if (owner && owner !== reference) throw new ValidationError('Deze servicecode is al in gebruik.');
  }
  const updated = {
    ...record, ...details, name, phone, email, notes, serviceCode: serviceCode || null, currentStep, status: converting && Number(record.currentStep || 1) === 1 ? 'Werkorder aangemaakt' : status, customerStatus, expectedReady, note, whatsappConsent,
    workOrderNumber: record.workOrderNumber || (converting ? `WO-${reference.slice(3)}` : null),
    workOrderCreatedAt: record.workOrderCreatedAt || (converting ? new Date().toISOString() : null),
    waxType, plannedMinutes, paymentAmount, paymentUrl, closedAt: closed ? (record.closedAt || new Date().toISOString()) : null,
    updatedAt: new Date().toISOString()
  };
  const saved = env.LATTENSPECIALIST_TEAM_DB ? await saveOwnerRecord(updated, raw, env) : updated;
  if (!env.LATTENSPECIALIST_TEAM_DB) await store.put(key, JSON.stringify(saved));
  if (serviceCode && store) await store.put(`service:${serviceCode}`, reference);
  return saved;
};

const customerVisibleStatus = record => record.customerStatus || (Number(record.currentStep || 1) <= 1 ? 'Aanvraag ontvangen' : Number(record.currentStep) === 2 ? 'Afspraak bevestigd' : Number(record.currentStep) >= 8 ? 'Klaar om opgehaald te worden' : 'Materiaal ontvangen');
const publicStatus = record => ({
  code: record.serviceCode,
  material: record.service === 'Verhuur' ? record.rentaltype : `${record.amount || 1}× ${record.material || 'materiaal'}`,
  package: record.package || (record.service === 'Verhuur' ? 'Verhuur' : 'In overleg'),
  currentStep: Number(record.currentStep) || 1,
  status: customerVisibleStatus(record),
  updatedAt: record.updatedAt || record.createdAt,
  expectedReady: record.expectedReady || '',
  note: record.note || '',
  waxType: record.waxType || 'Nog te bepalen',
  closed: Boolean(record.closedAt)
});

const getReservationByServiceCode = async (code, env) => {
  const saved = await teamStatusRecord(code, env);
  if (saved) return saved;
  const store = requireReservationStore(env);
  const reference = await store.get(`service:${code}`);
  if (!reference) return null;
  const record = await teamRecord(reference, env) || await store.get(`reservation:${reference}`, 'json');
  return record?.serviceCode === code ? record : null;
};

const sendResendEmail = async (message, env) => {
  if (!env.RESEND_API_KEY) throw new Error('Email configuration is incomplete.');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json'},
    body: JSON.stringify(message)
  });
  if (!response.ok) {
    console.error('Email provider rejected the booking notification.', response.status);
    throw new Error('Email notification failed.');
  }
};

const lattenspecialistFrom = env => env.LATTENSPECIALIST_FROM_EMAIL || 'De Lattenspecialist via Stuiterbaas <reserveringen@stuiterbaas.nl>';

const sendCustomerConfirmationEmail = async (data, reference, env) => {
  await sendResendEmail({
    from: lattenspecialistFrom(env),
    to: [data.email],
    subject: `We hebben je aanvraag ontvangen – ${reference}`,
    text: [`Hallo ${data.name},`, '', 'We hebben je aanvraag bij De Lattenspecialist ontvangen.', `Aanvraagcode: ${reference}`, '', 'Dit is nog geen definitieve afspraak. We nemen contact met je op om de planning te bevestigen.', '', 'Groet,', 'De Lattenspecialist'].join('\n'),
    html: `<p>Hallo ${escapeHtml(data.name)},</p><p>We hebben je aanvraag bij De Lattenspecialist ontvangen.</p><p><strong>Aanvraagcode: ${escapeHtml(reference)}</strong></p><p>Dit is nog geen definitieve afspraak. We nemen contact met je op om de planning te bevestigen.</p><p>Groet,<br>De Lattenspecialist</p>`
  }, env);
};

const customerStatusUrl = record => record.serviceCode ? `https://lattenspecialist.nl/app.html#status=${encodeURIComponent(record.serviceCode)}` : 'https://lattenspecialist.nl/app.html#onderhoud';

const sendCustomerStatusEmail = async (record, env) => {
  const ready = record.expectedReady ? `\nVerwacht klaar: ${record.expectedReady}` : '';
  const note = record.note ? `\n\n${record.note}` : '';
  await sendResendEmail({
    from: lattenspecialistFrom(env),
    to: [record.email],
    subject: `Status van je onderhoud: ${record.status}`,
    text: [`Hallo ${record.name},`, '', 'De status van je aanvraag is bijgewerkt:', record.status, `${ready}${note}`, '', `Servicecode: ${record.serviceCode || 'wordt nog toegekend'}`, `Bekijk direct je voortgang: ${customerStatusUrl(record)}`, '', 'Groet,', 'De Lattenspecialist'].join('\n'),
    html: `<p>Hallo ${escapeHtml(record.name)},</p><p>De status van je aanvraag is bijgewerkt:</p><p><strong>${escapeHtml(record.status)}</strong></p>${record.expectedReady ? `<p>Verwacht klaar: ${escapeHtml(record.expectedReady)}</p>` : ''}${record.note ? `<p>${escapeHtml(record.note)}</p>` : ''}<p>Servicecode: <strong>${escapeHtml(record.serviceCode || 'wordt nog toegekend')}</strong><br><a href="${escapeHtml(customerStatusUrl(record))}">Bekijk direct je voortgang</a></p><p>Groet,<br>De Lattenspecialist</p>`
  }, env);
};

const sendPaymentEmail = async (record, env) => {
  if (!record.paymentAmount || !record.paymentUrl) throw new ValidationError('Vul eerst een bedrag en geldige betaallink in.');
  const amount = Number(record.paymentAmount).toLocaleString('nl-NL', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  await sendResendEmail({
    from: lattenspecialistFrom(env),
    to: [record.email],
    subject: `Betaalverzoek De Lattenspecialist – € ${amount}`,
    text: [`Hallo ${record.name},`, '', `Je materiaal is behandeld. Via deze link kun je € ${amount} betalen:`, record.paymentUrl, '', `Aanvraagcode: ${record.reference}`, '', 'Groet,', 'De Lattenspecialist'].join('\n'),
    html: `<p>Hallo ${escapeHtml(record.name)},</p><p>Je materiaal is gereed. Via onderstaande knop kun je <strong>€ ${escapeHtml(amount)}</strong> betalen.</p><p><a href="${escapeHtml(record.paymentUrl)}" style="display:inline-block;padding:12px 20px;border-radius:999px;background:#c99a2e;color:#111;text-decoration:none;font-weight:bold">Betaal € ${escapeHtml(amount)}</a></p><p>Na betaling kan het materiaal worden opgehaald of teruggebracht.</p><p>Aanvraagcode: ${escapeHtml(record.reference)}</p><p>Groet,<br>De Lattenspecialist</p>`
  }, env);
};

const sendWhatsAppTemplate = async (record, type, env) => {
  const token = env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  const template = type === 'payment' ? env.LATTENSPECIALIST_WHATSAPP_PAYMENT_TEMPLATE : env.LATTENSPECIALIST_WHATSAPP_STATUS_TEMPLATE;
  if (!token || !phoneNumberId || !template) return {sent: false, reason: 'not_configured'};
  if (!record.whatsappConsent) return {sent: false, reason: 'no_consent'};
  const destination = normalizeWhatsAppPhone(record.phone);
  if (!destination) return {sent: false, reason: 'invalid_phone'};
  const values = type === 'payment'
    ? [String(record.name || '').split(/\s+/)[0], `€ ${Number(record.paymentAmount || 0).toLocaleString('nl-NL', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`, record.paymentUrl || '', record.reference]
    : [String(record.name || '').split(/\s+/)[0], record.status || STATUS_STEPS[0], record.serviceCode || record.reference, customerStatusUrl(record)];
  const response = await fetch(`https://graph.facebook.com/${clean(env.WHATSAPP_GRAPH_VERSION || 'v23.0', 12)}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({messaging_product: 'whatsapp', to: destination, type: 'template', template: {name: template, language: {code: 'nl'}, components: [{type: 'body', parameters: values.map(text => ({type: 'text', text}))}]}})
  });
  if (!response.ok) return {sent: false, reason: 'provider_error'};
  return {sent: true};
};

const lattenspecialistFields = data => {
  const common = [['Dienst', data.service], ['Naam', data.name], ['Telefoon', data.phone], ['WhatsApp-statusupdates', data.whatsappConsent ? 'Ja, toestemming gegeven' : 'Nee'], ['E-mail', data.email], ['Contactadres', data.address || 'Niet ingevuld']];
  const specific = data.service === 'Onderhoud' ? [
    ['Materiaal', data.material], ['Aantal', data.amount], ['Pakket', data.package], ['Logistiek', data.logistics], [data.logistics.toLowerCase().includes('zelf brengen') ? 'Gewenste brengdatum' : 'Ophaalweekend', data.pickupDate], ['Spoed', data.urgent], ['Bestemming', data.destination || 'Niet ingevuld'], ['Omstandigheden', data.conditions || 'Niet ingevuld']
  ] : [
    ['Verhuur', data.rentaltype], ['Lengte persoon', data.height ? `${data.height} cm` : 'Niet ingevuld'], ['Schoenmaat', data.shoesize || 'Niet ingevuld'], ['Niveau', data.level || 'Niet ingevuld'], ['Van', data.rentfrom || 'Niet ingevuld'], ['Tot en met', data.rentto || 'Niet ingevuld']
  ];
  return [...common, ...specific, ['Opmerking', data.notes || 'Geen opmerkingen']];
};

const sendLattenspecialistEmail = async (data, reference, env) => {
  const fields = lattenspecialistFields(data);
  const rows = fields.map(([label, value]) => `<tr><th align="left" style="padding:6px 14px 6px 0;vertical-align:top">${escapeHtml(label)}</th><td style="padding:6px 0">${escapeHtml(value)}</td></tr>`).join('');
  const message = {
    from: env.LATTENSPECIALIST_FROM_EMAIL || 'De Lattenspecialist via Stuiterbaas <reserveringen@stuiterbaas.nl>',
    to: [env.LATTENSPECIALIST_TO_EMAIL || 'info@lattenspecialist.nl'],
    subject: `[Lattenspecialist aanvraag] ${data.service} ${reference} – ${data.name}`,
    text: [data.paymentAmount ? 'Nieuwe betaalde aanvraag via lattenspecialist.nl' : 'Nieuwe onderhoudsaanvraag via lattenspecialist.nl', `Aanvraagcode: ${reference}`, data.paymentAmount ? `Betaald: € ${data.paymentAmount}` : '', '', ...fields.map(([label, value]) => `${label}: ${value}`), '', 'Bevestig de onderhoudswerkzaamheden en wanneer de klant het materiaal in Wamel brengt en weer ophaalt.'].filter(Boolean).join('\n'),
    html: `<h1 style="font-size:20px">${data.paymentAmount ? 'Nieuwe betaalde aanvraag' : 'Nieuwe onderhoudsaanvraag'}</h1><p><strong>Aanvraagcode: ${escapeHtml(reference)}</strong>${data.paymentAmount ? `<br>Betaald: € ${escapeHtml(data.paymentAmount)}` : ''}</p><table style="border-collapse:collapse">${rows}</table><p><strong>Bevestig de onderhoudswerkzaamheden en wanneer de klant het materiaal in Wamel brengt en weer ophaalt.</strong></p>`
  };
  if (data.email) message.reply_to = data.email;
  await sendResendEmail(message, env);
};

const saveLattenspecialistReservation = async (data, reference, env, ctx, serviceCode = null) => {
  if (!env.LATTENSPECIALIST_TEAM_DB && !env.LATTENSPECIALIST_RESERVATIONS_KV) return;
  const now = new Date().toISOString();
  const plannedMinutes = data.service === 'Onderhoud' ? Math.max(1, Math.min(20, Number(data.amount) || 1)) * 60 : 0;
  const stored = {...data, reference, createdAt: now, updatedAt: now, status: STATUS_STEPS[0], customerStatus: 'Aanvraag ontvangen', currentStep: 1, expectedReady: '', plannedMinutes, note: '', serviceCode, waxType: 'Nog te bepalen', paymentAmount: '', paymentUrl: '', closedAt: null};
  delete stored.turnstileToken;
  delete stored.website;
  // Personal reservation data belongs in the EU-jurisdiction D1 database. KV is
  // retained only as a compatibility fallback when no D1 binding is configured.
  if (env.LATTENSPECIALIST_TEAM_DB) {
    const saved = await ensureTeamRecord(stored, env);
    if (!saved && serviceCode && await teamStatusRecord(serviceCode, env)) throw new TeamError('Deze servicecode is al in gebruik.', 409);
    if (!saved) throw new Error('Saved reservation missing.');
  }
  else await env.LATTENSPECIALIST_RESERVATIONS_KV.put(`reservation:${reference}`, JSON.stringify(stored));
  if (serviceCode && env.LATTENSPECIALIST_RESERVATIONS_KV) await env.LATTENSPECIALIST_RESERVATIONS_KV.put(`service:${serviceCode}`, reference);
  await queueReservationPush(data,reference,env,ctx);
};

const application = {
 async scheduled(_event,env,ctx){ctx.waitUntil(deliverPushOutbox(env).catch(()=>console.error('Push retry deferred.')));if(!centralHrmEnabled(env)||!env.LATTENSPECIALIST_TEAM_DB)return;ctx.waitUntil((async()=>{const source=await legacyHrmMembers(env,env.LATTENSPECIALIST_TEAM_DB);await centralHrm(env,{operation:'bootstrap',members:source.members.map(member=>{const {items,seconds,month_items,month_seconds}=member.totals;return{...member,totals:{items,seconds,month_items,month_seconds}};})});})().catch(()=>console.error('Centrale HRM-synchronisatie kon niet worden afgerond; bestaande gegevens zijn behouden.')));},
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    // Android HttpURLConnection is not a browser and sends no Origin. Keep this
    // exception to the existing read-only widget/notification endpoint, require
    // its owner credential, and never grant browser CORS access to another site.
    if(!origin && request.method==='GET' && new URL(request.url).pathname==='/api/admin/reservations') {
      try {
        if(!await isAdminAuthorized(request,env))return json({message:'Open de Beheer-app en log opnieuw in.'},401,'');
        const records=(await listReservations(env)).filter(record=>!record.deletedAt).map(record=>({
          reference:String(record.reference||''),service:String(record.service||''),
          currentStep:Math.max(1,Number(record.currentStep)||1),
          // Android's JSONObject.optString(null) yields the literal "null".
          // Existing notification binaries expect an empty string for open work.
          closedAt:record.closedAt?String(record.closedAt):'',
          amount:Math.max(1,Number(record.amount)||1),logistics:String(record.logistics||'')
        }));
        return json({ok:true,records},200,'');
      }catch{return json({message:'Aanvragen konden niet worden opgehaald.'},503,'');}
    }
    if(new URL(request.url).pathname==='/api/internal/invoice-transfer'){
      try{if(request.method!=='POST'||Number(request.headers.get('Content-Length'))>500)return Response.json({message:'Niet toegestaan.'},{status:400});const token=await invoiceTransferToken(request);const snapshot=await readInvoiceTransfer(env.LATTENSPECIALIST_TEAM_DB,token);return Response.json(snapshot||{message:'De overdracht is verlopen. Open de factuur opnieuw vanuit beheer.'},{status:snapshot?200:410,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});}catch{return Response.json({message:'Factuuroverdracht niet beschikbaar.'},{status:503});}
    }
    if(new URL(request.url).pathname==='/api/internal/hrm-export'){try{if(!env.LATTENSPECIALIST_TEAM_DB||!await verifyHrmExport(request,env,env.LATTENSPECIALIST_TEAM_DB))return new Response(null,{status:401});return Response.json(await legacyHrmMembers(env,env.LATTENSPECIALIST_TEAM_DB),{headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});}catch{return Response.json({error:'HRM export niet beschikbaar.'},{status:503,headers:{'Cache-Control':'no-store'}});}}
    const site = getSite(origin, env);
    if (!site) return json({message: 'Niet toegestaan.'}, 403, '');
    if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-HRM-PIN, X-Admin-Unlock', 'Vary': 'Origin', 'Cache-Control': 'no-store'}});
    const url = new URL(request.url);
    if(url.pathname.startsWith('/api/admin/push/')){
      if(site!=='lattenspecialist')return json({message:'Niet toegestaan.'},403,origin);
      return handleAdminPush(request,env,{owner:await isAdminAuthorized(request,env),json,origin});
    }
    if(url.pathname.startsWith('/api/admin/recovery/')) {
      if(site!=='lattenspecialist')return json({message:'Niet toegestaan.'},403,origin);
      return handleAdminRecovery(request,env,origin);
    }
    if (url.pathname.startsWith('/api/admin/accounting')) {
      if (site !== 'lattenspecialist') return json({message: 'Niet toegestaan.'}, 403, origin);
      return handleAccounting(request, env, {owner:await isAdminAuthorized(request,env), json, origin});
    }
    if (/^\/api\/admin\/operations\/steps\/[a-f0-9-]{36}\/(start|pause|finish)$/.test(url.pathname) || /^\/api\/(team|admin)\/operations\/materials\/[a-f0-9-]{36}\/photos(?:\/[a-f0-9-]{36})?$/.test(url.pathname) || /^\/api\/admin\/operations\/materials\/[a-f0-9-]{36}\/workflow$/.test(url.pathname) || url.pathname.startsWith('/api/admin/workplace/') || url.pathname.startsWith('/api/admin/inventory') || url.pathname.startsWith('/api/team/warehouse') || url.pathname === '/api/team/guides' || url.pathname === '/api/team/practice' || /^\/api\/team\/operations\/materials\/[a-f0-9-]{36}\/workflow$/.test(url.pathname) || /^\/api\/team\/operations\/steps\/[a-f0-9-]{36}\/(start|pause|finish)$/.test(url.pathname)) {
      if (site !== 'lattenspecialist') return json({message: 'Niet toegestaan.'}, 403, origin);
      return handleInventory(request, env, {owner:await isAdminAuthorized(request,env), json, origin});
    }
    if (url.pathname.startsWith('/api/team/operations') || url.pathname.startsWith('/api/admin/operations') || url.pathname.startsWith('/api/team/hrm') || url.pathname.startsWith('/api/admin/hrm') || url.pathname.startsWith('/api/admin/settings') || url.pathname.startsWith('/api/feedback/')) {
      if (site !== 'lattenspecialist') return json({message: 'Niet toegestaan.'}, 403, origin);
      return handleOperations(request, env, {owner:await isAdminAuthorized(request,env), json, origin});
    }
    if (url.pathname.startsWith('/api/team/') || url.pathname.startsWith('/api/admin/team/')) {
      if (site !== 'lattenspecialist') return json({message: 'Niet toegestaan.'}, 403, origin);
      return handleTeam(request, env, {owner:await isAdminAuthorized(request,env), json, origin, steps:STATUS_STEPS, waxes:WAX_OPTIONS, clean});
    }
    if (['/api/metrics', '/api/admin/metrics'].includes(url.pathname)) {
      if (site !== 'lattenspecialist') return json({message: 'Niet toegestaan.'}, 403, origin);
      return handleMetrics(request, env, await isAdminAuthorized(request, env));
    }

    if (site === 'lattenspecialist' && request.method === 'GET' && url.pathname === '/api/address') {
      try {
        const address = await lookupDutchAddress(url.searchParams.get('postcode'), url.searchParams.get('houseNumber'));
        return address ? json({ok: true, address}, 200, origin) : json({message: 'Dit adres is niet gevonden. Controleer de postcode en het huisnummer.'}, 404, origin);
      } catch (error) {
        const validation = error instanceof ValidationError;
        return json({message: validation ? error.message : 'Het adres kon niet worden opgezocht.'}, validation ? 400 : 502, origin);
      }
    }

    if (site === 'lattenspecialist' && request.method === 'GET' && url.pathname === '/api/availability') {
      try {
        return json({ok: true, ...(await getAvailability(env))}, 200, origin);
      } catch {
        return json({message: 'De beschikbare ophaaldata konden niet worden geladen.'}, 502, origin);
      }
    }

    if (site === 'lattenspecialist' && url.pathname === '/api/admin/availability' && ['GET', 'PATCH'].includes(request.method)) {
      if (!await isAdminAuthorized(request, env)) return json({message: 'Toegangscode onjuist.'}, 401, origin);
      try {
        const availability = request.method === 'PATCH' ? await saveAvailability(await request.json(), env) : await getAvailability(env);
        return json({ok: true, ...availability}, 200, origin);
      } catch (error) {
        const validation = error instanceof ValidationError;
        return json({message: validation ? error.message : 'De beschikbare ophaaldata konden niet worden opgeslagen.'}, validation ? 400 : 502, origin);
      }
    }

    if (site === 'lattenspecialist' && request.method === 'GET' && url.pathname.startsWith('/api/status/')) {
      const code = normalizeServiceCode(decodeURIComponent(url.pathname.slice('/api/status/'.length)));
      if (!serviceCodePattern.test(code)) return json({message: 'Controleer de servicecode.'}, 400, origin);
      try {
        const record = await getReservationByServiceCode(code, env);
        return record && !record.deletedAt ? json({ok: true, record: publicStatus(record)}, 200, origin) : json({message: 'Servicecode niet gevonden.'}, 404, origin);
      } catch {
        return json({message: 'De status kon niet worden opgehaald.'}, 502, origin);
      }
    }

    if (site === 'lattenspecialist' && url.pathname === '/api/admin/reservations/trash' && request.method === 'POST') {
      if (!await isAdminAuthorized(request, env)) return json({message: 'Toegangscode onjuist.'}, 401, origin);
      try {
        const {entries} = await request.json();
        const references = await purgeOwnerTrash(entries, env);
        const store = requireReservationStore(env);
        await Promise.allSettled(references.map(reference => store.delete(`reservation:${reference}`)));
        return json({ok:true, references},200,origin);
      } catch (error) {
        return json({message:error instanceof TeamError ? error.message : 'De prullenbak kon niet worden geleegd.'},error instanceof TeamError ? error.status : 502,origin);
      }
    }

    if (site === 'lattenspecialist' && url.pathname === '/api/admin/reservations' && request.method === 'GET') {
      if (!await isAdminAuthorized(request, env)) return json({message: 'Toegangscode onjuist.'}, 401, origin);
      try {
        const records = await listReservations(env);
        const includeTrash = url.searchParams.get('includeTrash') === '1';
        return json({ok: true, records: includeTrash ? records : records.filter(record => !record.deletedAt)}, 200, origin);
      } catch {
        return json({message: 'De reserveringen konden niet worden opgehaald.'}, 502, origin);
      }
    }

    if (site === 'lattenspecialist' && url.pathname === '/api/admin/reservations' && request.method === 'POST') {
      if (!await isAdminAuthorized(request, env)) return json({message: 'Toegangscode onjuist.'}, 401, origin);
      try {
        const raw = await request.json();
        const {data} = readAndValidateLattenspecialist({...raw, logistics:'Zelf brengen en zelf ophalen'}, true);
        const suffix = normalizeServiceCode(raw.serviceCodeSuffix);
        if (suffix && !/^[A-Z0-9]{6}$/.test(suffix)) throw new ValidationError('Vul zes letters of cijfers in na het jaar en de maand.');
        const serviceCode = suffix ? `LS-${serviceMonth()}-${suffix}` : null;
        if (serviceCode && (await teamStatusRecord(serviceCode, env) || await env.LATTENSPECIALIST_RESERVATIONS_KV?.get(`service:${serviceCode}`))) {
          throw new TeamError('Deze servicecode is al in gebruik.', 409);
        }
        const reference = createReference();
        await saveLattenspecialistReservation(data, reference, env, ctx, serviceCode);
        const record = env.LATTENSPECIALIST_TEAM_DB ? await teamRecord(reference, env) : await env.LATTENSPECIALIST_RESERVATIONS_KV?.get(`reservation:${reference}`, 'json');
        if (!record) throw new Error('Saved reservation missing.');
        return json({ok: true, record}, 201, origin);
      } catch (error) {
        const validation = error instanceof ValidationError;
        return json({message: validation || error instanceof TeamError ? error.message : 'De aanvraag kon niet worden opgeslagen.'}, error instanceof TeamError ? error.status : validation ? 400 : 502, origin);
      }
    }

    if (site === 'lattenspecialist' && url.pathname.startsWith('/api/admin/reservations/') && request.method === 'PATCH') {
      if (!await isAdminAuthorized(request, env)) return json({message: 'Toegangscode onjuist.'}, 401, origin);
      const reference = clean(decodeURIComponent(url.pathname.slice('/api/admin/reservations/'.length)), 32).toUpperCase();
      if (!/^LS-\d{4}-[A-Z2-9]{6}$/.test(reference)) return json({message: 'Aanvraagcode ongeldig.'}, 400, origin);
      try {
        const raw = await request.json();
        const record = await updateReservation(reference, raw, env);
        if (!record) return json({message: 'Aanvraag niet gevonden.'}, 404, origin);
        if (raw.trashAction === 'remove' || raw.trashAction === 'restore') return json({ok:true,record},200,origin);
        const notifications = {};
        if (raw.sendStatusEmail === true) {
          try { await sendCustomerStatusEmail(record, env); notifications.email = {sent: true}; }
          catch { notifications.email = {sent: false, reason: 'provider_error'}; }
        }
        if (raw.sendPaymentEmail === true) {
          try { await sendPaymentEmail(record, env); notifications.paymentEmail = {sent: true}; }
          catch (error) { notifications.paymentEmail = {sent: false, reason: error instanceof ValidationError ? error.message : 'provider_error'}; }
        }
        if (raw.sendWhatsApp === true) notifications.whatsapp = await sendWhatsAppTemplate(record, raw.notificationType === 'payment' ? 'payment' : 'status', env);
        return json({ok: true, record, notifications}, 200, origin);
      } catch (error) {
        const validation = error instanceof ValidationError;
        return json({message: error instanceof TeamError || validation ? error.message : 'De aanvraag kon niet worden bijgewerkt.'}, error instanceof TeamError ? error.status : validation ? 400 : 502, origin);
      }
    }

    if (request.method !== 'POST') return json({message: 'Alleen POST is toegestaan.'}, 405, origin);

    const turnstileSecret = site === 'stuiterbaas' ? env.TURNSTILE_SECRET_KEY : env.LATTENSPECIALIST_TURNSTILE_SECRET_KEY;
    if (!turnstileSecret) return json({message: 'De reserveringsservice is nog niet geconfigureerd.'}, 503, origin);
    try {
      if (Number(request.headers.get('Content-Length') || 0) > 18000) return json({message: 'De aanvraag is te groot.'}, 413, origin);
      const result = site === 'stuiterbaas' ? readAndValidateStuiterbaas(await request.json()) : readAndValidateLattenspecialist(await request.json());
      if (result.spam) return json({ok: true}, 202, origin);
      const turnstileOk = await verifyTurnstile(result.data.turnstileToken, turnstileSecret, request.headers.get('CF-Connecting-IP'));
      if (!turnstileOk) return json({message: 'De beveiligingscontrole is verlopen. Probeer het opnieuw.'}, 400, origin);

      if (site === 'stuiterbaas') {
        const confirmation = await completeStuiterbaasBooking(result.data, env, sendResendEmail);
        return json(confirmation, 202, origin);
      }
      if (result.data.service === 'Onderhoud' && !result.data.quickReservation && result.data.pickupDate !== 'In overleg') {
        const availability = await getAvailability(env);
        if (!availability.dates.includes(result.data.pickupDate)) throw new ValidationError('Deze ophaaldatum is niet meer beschikbaar. Kies een andere datum.');
      }
      const reference = createReference();
      if (result.data.service === 'Onderhoud' && result.data.quickReservation) {
        await sendLattenspecialistEmail(result.data, reference, env);
        await saveLattenspecialistReservation(result.data, reference, env, ctx);
        return json({ok: true, reference}, 202, origin);
      }
      await sendLattenspecialistEmail(result.data, reference, env);
      await saveLattenspecialistReservation(result.data, reference, env, ctx);
      let confirmationSent = null;
      if(result.data.email){confirmationSent=true;try { await sendCustomerConfirmationEmail(result.data, reference, env); } catch { confirmationSent = false; }}
      return json({ok: true, reference, confirmationSent}, 202, origin);
    } catch (error) {
      const validation = error instanceof ValidationError;
      return json({message: validation ? error.message : 'De aanvraag kon niet worden verstuurd.'}, validation ? 400 : 502, origin);
    }
  }
};

export {STATUS_STEPS, clean, createReference, createServiceCode, escapeHtml, getSite, isAdminAuthorized, normalizeServiceCode, publicStatus, readAndValidateLattenspecialist, readAndValidateStuiterbaas, saveLattenspecialistReservation};

export default {scheduled:application.scheduled,async fetch(request,env,ctx){
 const url=new URL(request.url),origin=request.headers.get('Origin')||'';
 if(url.pathname.startsWith('/api/admin/')&&getSite(origin,env)==='lattenspecialist'&&request.method!=='OPTIONS'&&!url.pathname.startsWith('/api/admin/recovery/')){
  try{const owner=await isAdminAuthorized(request,env);
   if(url.pathname.startsWith('/api/admin/security/'))return handleAdminSecurity(request,env,owner,origin);
   if(securityEnabled(env)){
    if(!owner)return json({message:'Log opnieuw in met de beheercode.'},401,origin);
    const access=await adminSession(request,env);
    if(!access.unlocked){if(!workspaceAllowed(url.pathname,request.method))return json({message:'Ontgrendel beheer voor klantgegevens, financiën of instellingen.',code:'ADMIN_LOCKED'},403,origin);return workspaceResponse(await application.fetch(request,env,ctx),url.pathname);}
   }
  }catch{return json({message:'Beheerbeveiliging is tijdelijk niet beschikbaar.'},503,origin);}
 }
 if(securityEnabled(env)&&(/^\/api\/team\/(?:operations|tasks|practice|guides|warehouse)(?:\/|$)/.test(url.pathname))){
  if(url.pathname.startsWith('/api/team/operations/routes'))return json({message:'Deze klantgegevens zijn alleen via ontgrendeld beheer beschikbaar.'},403,origin);
  return workspaceResponse(await application.fetch(request,env,ctx),url.pathname);
 }
 return application.fetch(request,env,ctx);
}};
