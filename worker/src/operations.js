import {customerDossiers} from './customer-dossiers.js';
import {centralHrm,centralHrmEnabled} from './hrm-bridge.js';
import {ensureWorkflow,getWorkflow,materialPlans,definitionFor} from './inventory.js';
const now = () => new Date().toISOString();
const bearer = request => (request.headers.get('Authorization') || '').replace(/^Bearer /, '');
const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
const randomHex = size => hex(crypto.getRandomValues(new Uint8Array(size)));
const hash = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));
const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);

class OperationsError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

async function body(request) {
  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 20000) throw new OperationsError('Te veel gegevens.', 413);
  try {
    const value = await request.json();
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch { throw new OperationsError('Ongeldige gegevens.'); }
}

async function memberIdentity(request, db) {
  const token = bearer(request);
  if (!/^[a-f0-9]{64}$/.test(token)) throw new OperationsError('Log opnieuw in.', 401);
  const tokenHash = await hash(token);
  const member = await db.prepare(`SELECT m.id,m.name,m.login,s.expires_at FROM members m JOIN sessions s ON s.member_id=m.id
    WHERE s.token_hash=? AND s.expires_at>? AND m.active=1`).bind(tokenHash, Date.now()).first();
  if (!member) throw new OperationsError('Je toegang is verlopen. Log opnieuw in.', 401);
  return {...member, tokenHash};
}

const recordFromRow = row => row ? {...JSON.parse(row.payload), revision: row.revision, assignedTo: row.assigned_to || ''} : null;

async function pinValue(pin) {
  const value = clean(pin, 20);
  if (!/^\d{4,12}$/.test(value)) throw new OperationsError('Gebruik een pincode van 4 tot 12 cijfers.');
  return value;
}

async function pinSigningKey(env) {
  const encoded = String(env.HRM_DATA_KEY || '');
  if (!encoded) throw new OperationsError('HRM-versleuteling is nog niet geactiveerd.', 503);
  const raw = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  if (raw.length !== 32) throw new OperationsError('HRM-versleuteling is verkeerd ingesteld.', 503);
  return crypto.subtle.importKey('raw', raw, {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
}

async function createPinHash(pin, env) {
  const salt = randomHex(16);
  const message = new TextEncoder().encode(`lattenspecialist-hrm-pin:${salt}:${await pinValue(pin)}`);
  const signature = await crypto.subtle.sign('HMAC', await pinSigningKey(env), message);
  return `hmac1:${salt}:${hex(new Uint8Array(signature))}`;
}

async function verifyPin(pin, stored, env) {
  const [version,salt,expected] = String(stored || '').split(':');
  if (version !== 'hmac1' || !/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{64}$/.test(expected || '')) return false;
  const message = new TextEncoder().encode(`lattenspecialist-hrm-pin:${salt}:${clean(pin,20)}`);
  const signature = await crypto.subtle.sign('HMAC', await pinSigningKey(env), message);
  const actual = hex(new Uint8Array(signature));
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let i=0;i<actual.length;i+=1) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

export async function createAdminAccessHash(code, env) {
  const value=clean(code,128);
  if(value.length<8)throw new OperationsError('Gebruik een beheercode van minimaal 8 tekens.');
  const message=new TextEncoder().encode(`lattenspecialist-admin-access:${value}`);
  const signature=await crypto.subtle.sign('HMAC',await pinSigningKey(env),message);
  return `hmac1:${hex(new Uint8Array(signature))}`;
}

export async function verifyAdminAccessCode(code,stored,env) {
  const [version,expected]=String(stored||'').split(':');
  if(version!=='hmac1'||!/^[a-f0-9]{64}$/.test(expected||''))return false;
  const value=clean(code,128);if(!value)return false;
  const actual=(await createAdminAccessHash(value,env)).slice(6);
  let difference=0;for(let index=0;index<actual.length;index+=1)difference|=actual.charCodeAt(index)^expected.charCodeAt(index);
  return difference===0;
}

async function encryptionKey(env) {
  const encoded = String(env.HRM_DATA_KEY || '');
  if (!encoded) throw new OperationsError('HRM-versleuteling is nog niet geactiveerd.', 503);
  const raw = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  if (raw.length !== 32) throw new OperationsError('HRM-versleuteling is verkeerd ingesteld.', 503);
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
}

async function seal(value, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv}, await encryptionKey(env), new TextEncoder().encode(JSON.stringify(value)));
  const bytes = new Uint8Array(iv.length + encrypted.byteLength); bytes.set(iv); bytes.set(new Uint8Array(encrypted),iv.length);
  return btoa(String.fromCharCode(...bytes));
}

async function open(ciphertext, env, fallback = {}) {
  if (!ciphertext) return fallback;
  try {
    const bytes = Uint8Array.from(atob(ciphertext), character => character.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)}, await encryptionKey(env), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { throw new OperationsError('De beveiligde HRM-gegevens konden niet worden geopend.', 503); }
}

const materialPublicStatus = action => ({
  pickup_depart:'Onderweg om op te halen', receive:'Materiaal ontvangen',
  work_complete:'Klaar om opgehaald te worden', ready:'Klaar om opgehaald te worden',
  delivery_depart:'Onderweg terugbrengen', delivered:'Afgeleverd/afgerond'
}[action] || null);

const internalStatus = action => ({
  pickup_depart:'pickup_underway',receive:'received',work_start:'maintenance',work_pause:'paused',
  work_complete:'ready',ready:'ready',delivery_depart:'delivery_underway',delivered:'delivered'
}[action]);

async function syncRecordCustomerStatus(db, reference, status, timestamp) {
  if (!status) return;
  const step = status === 'Onderweg om op te halen' ? 2 : status === 'Materiaal ontvangen' ? 3 : status.startsWith('Klaar') ? 8 : status === 'Onderweg terugbrengen' ? 8 : status === 'Afgeleverd/afgerond' ? 8 : 1;
  await db.prepare(`UPDATE records SET payload=json_set(payload,'$.customerStatus',?1,'$.status',?1,'$.currentStep',?2,'$.updatedAt',?3),actor='operations',updated_at=?3 WHERE reference=?4`)
    .bind(status,step,timestamp,reference).run();
}

const whatsAppPhone=value=>{let digits=String(value||'').replace(/\D/g,'');if(digits.startsWith('00'))digits=digits.slice(2);if(digits.startsWith('0'))digits=`31${digits.slice(1)}`;return /^\d{8,15}$/.test(digits)?digits:'';};
async function notifyCustomer(record,status,env){
  const token=env.WHATSAPP_ACCESS_TOKEN,phoneId=env.WHATSAPP_PHONE_NUMBER_ID,template=env.LATTENSPECIALIST_WHATSAPP_STATUS_TEMPLATE,destination=whatsAppPhone(record?.phone);
  if(!status||!record?.whatsappConsent||!token||!phoneId||!template||!destination)return {sent:false};
  const firstName=String(record.name||'').split(/\s+/)[0],code=record.serviceCode||record.reference,url=record.serviceCode?`https://lattenspecialist.nl/app.html#status=${encodeURIComponent(record.serviceCode)}`:'https://lattenspecialist.nl/app.html#onderhoud';
  try{const response=await fetch(`https://graph.facebook.com/${clean(env.WHATSAPP_GRAPH_VERSION||'v23.0',12)}/${phoneId}/messages`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({messaging_product:'whatsapp',to:destination,type:'template',template:{name:template,language:{code:'nl'},components:[{type:'body',parameters:[firstName,status,code,url].map(text=>({type:'text',text:String(text)}))}]}})});return {sent:response.ok};}catch{return {sent:false};}
}

const materialView = row => ({
  id:row.id, token:row.scan_token, displayCode:row.display_code, reference:row.reference, itemNumber:row.item_number,
  kind:row.kind, package:row.package_name || '', waxType:row.wax_type || '', assignedTo:row.assigned_to || '',
  internalStatus:row.internal_status, customerStatus:row.customer_status, createdAt:row.created_at,
  updatedAt:row.updated_at, receivedAt:row.received_at, readyAt:row.ready_at, deliveredAt:row.delivered_at,
  isTraining:Boolean(row.is_training), packageCode:row.package_code || '',
  qrValue:`https://lattenspecialist.nl/medewerkers.html#scan=${encodeURIComponent(row.scan_token)}`
});

const setPackages = {'Tussen seizoen door opfrissen':'gold','Complete seizoensbeurt':'gold','Complete waxbeurt':'wax_only','Tussentijds bijwaxen':'wax_only','Na het seizoen':'wax_only','Tussen seizoen door bijvullen':'wax_only','Tussen seizoen door compleet':'wax_only','Seizoensklaar':'gold','Opslagwax':'wax_only','Basis waxen':'wax_only','Basis waxen & slijpen':'wax_file','Standaard waxen':'wax_only','Standaard waxen & slijpen':'gold',Koper:'wax_only',Brons:'file_only',Zilver:'wax_file',Goud:'gold',Platinum:'platinum'};
async function editIssuedSet(db,id,raw,remove){
  const material=await db.prepare('SELECT * FROM materials WHERE id=?').bind(id).first();
  if(!material||material.is_training||material.internal_status==='material_removed')throw new OperationsError('Set niet gevonden.',404);
  const record=await db.prepare('SELECT revision,payload FROM records WHERE reference=?').bind(material.reference).first();
  if(!record||JSON.parse(record.payload).deletedAt)throw new OperationsError('Aanvraag niet gevonden.',404);
  const packageName=clean(raw.package,30);
  if(!remove&&!Object.hasOwn(setPackages,packageName))throw new OperationsError('Kies een geldig onderhoudspakket.');
  if(!remove&&packageName===material.package_name)return {material:materialView(material)};
  const options=JSON.parse(material.selected_options||'{}');
  if(!remove){
    const purchasedPremium=options.premiumFiling&&!options.premiumIncluded;
    options.storageWax=['Opslagwax','Na het seizoen'].includes(packageName);
    options.serviceTier=(packageName.startsWith('Basis ')||['Tussen seizoen door bijvullen','Tussen seizoen door opfrissen'].includes(packageName))?'basis':(packageName.startsWith('Standaard ')||['Tussen seizoen door compleet','Seizoensklaar','Tussen seizoen door opfrissen'].includes(packageName))?'standaard':'legacy';
    if(options.serviceTier!=='legacy')options.extraCleaning=options.serviceTier==='standaard';
    options.premiumIncluded=['Goud','Platinum','Standaard waxen & slijpen','Seizoensklaar','Tussen seizoen door opfrissen'].includes(packageName);
    options.premiumFiling=options.premiumIncluded||(packageName!=='Koper'&&Boolean(purchasedPremium));
    if(packageName!=='Brons'&&!options.waxSku)options.waxSku='24057';
    if(options.storageWax){options.extraCleaning=false;options.premiumFiling=false;options.premiumIncluded=false;options.waxSku='24057';}
  }
  const next={...material,package_name:packageName,package_code:setPackages[packageName],selected_options:JSON.stringify(options),wax_type:options.storageWax?'BetaMix Red':material.wax_type||'BetaMix Red'};
  const operation=crypto.randomUUID(),stamp=now();
  const gate="EXISTS(SELECT 1 FROM material_events WHERE material_id=? AND json_extract(detail,'$.operation')=?)";
  const statements=[
    db.prepare(`UPDATE materials SET internal_status=?,package_name=?,package_code=?,selected_options=?,wax_type=?,updated_at=?
      WHERE id=? AND is_training=0 AND internal_status<>'material_removed' AND updated_at=?
        AND EXISTS(SELECT 1 FROM records WHERE reference=? AND revision=? AND json_extract(payload,'$.deletedAt') IS NULL)
        AND NOT EXISTS(SELECT 1 FROM maintenance_step_sessions WHERE material_id=? AND ended_at IS NULL)
        AND NOT EXISTS(SELECT 1 FROM work_sessions WHERE material_id=? AND ended_at IS NULL)
      RETURNING *`).bind(remove?'material_removed':(['ready','delivered'].includes(material.internal_status)?'paused':material.internal_status),
       remove?material.package_name:next.package_name,remove?material.package_code:next.package_code,
       remove?material.selected_options:next.selected_options,remove?material.wax_type:next.wax_type,stamp,
       id,material.updated_at,material.reference,record.revision,id,id),
    db.prepare(`INSERT INTO material_events(material_id,actor,event_type,detail,created_at)
      SELECT ?,'owner',?,?,? WHERE changes()>0`).bind(id,remove?'material_removed':'material_package_changed',
       JSON.stringify({operation,previousPackage:material.package_name,package:remove?null:packageName}),stamp)
  ];
  if(!remove){
    statements.push(db.prepare(`DELETE FROM maintenance_steps WHERE material_id=? AND status='pending'
      AND started_at IS NULL AND NOT EXISTS(SELECT 1 FROM maintenance_step_sessions WHERE step_id=maintenance_steps.id)
      AND NOT EXISTS(SELECT 1 FROM maintenance_measurements WHERE step_id=maintenance_steps.id)
      AND ${gate}`).bind(id,id,operation));
    for(const step of definitionFor(next)){
      statements.push(db.prepare(`INSERT INTO maintenance_steps(id,material_id,step_order,step_code,title,instruction,procedure,required_items,created_at)
        SELECT ?,?,coalesce((SELECT max(step_order) FROM maintenance_steps WHERE material_id=?),0)+1,?,?,?,?,?,?
        WHERE ${gate} AND NOT EXISTS(SELECT 1 FROM maintenance_steps WHERE material_id=? AND step_code=?)`)
        .bind(crypto.randomUUID(),id,id,step.code,step.title,step.instruction,step.procedure,JSON.stringify(step.requiredItems),stamp,id,operation,id,step.code));
    }
  }
  statements.push(db.prepare(`UPDATE records SET revision=revision+1,updated_at=?,actor='owner',
    payload=json_remove(json_set(payload,
      '$.materialSourceAmount',coalesce(json_extract(payload,'$.materialSourceAmount'),json_extract(payload,'$.amount'),1),
      '$.amount',CAST((SELECT count(*) FROM materials WHERE reference=records.reference AND internal_status<>'material_removed') AS TEXT),
      '$.package',coalesce((SELECT CASE WHEN count(DISTINCT package_name)>1 THEN 'Meerdere pakketten'
        ELSE max(package_name) END FROM materials WHERE reference=records.reference AND internal_status<>'material_removed'),'Geen actieve sets'),
      '$.updatedAt',?), '$.priceQuote')
    WHERE reference=? AND ${gate} RETURNING *`).bind(stamp,stamp,material.reference,id,operation));
  const results=await db.batch(statements);
  if(!results[0].results.length)throw new OperationsError('De set is gewijzigd of heeft een actieve werkstap. Pauzeer de werkstap en vernieuw de aanvraag.',409);
  return {material:remove?null:materialView(results[0].results[0]),record:recordFromRow(results.at(-1).results[0])};
}

async function addSkiPair(db,raw){
  const reference=clean(raw.reference,30);
  const row=await db.prepare('SELECT * FROM records WHERE reference=?').bind(reference).first();
  const record=recordFromRow(row);
  if(!record||record.deletedAt||record.purgedAt||record.service!=='Onderhoud')throw new OperationsError('Onderhoudsaanvraag niet gevonden.',404);
  if(!Number.isInteger(raw.revision)||row.revision!==raw.revision)throw new OperationsError('De aanvraag is gewijzigd. Vernieuw en probeer opnieuw.',409);
  const packageName=clean(raw.package,30);
  if(!Object.hasOwn(setPackages,packageName))throw new OperationsError('Kies een geldig pakket.');
  const active=await createMaterials(db,reference,false);
  const skis=active.filter(item=>item.kind==='Ski');
  const target=raw.targetCount??skis.length+1;
  if(!Number.isInteger(target)||target<0||target>20)throw new OperationsError('Vul een aantal van 0 tot 20 paren in.');
  const delta=target-skis.length;
  if(!delta)return {record,materials:active};
  if(active.length+delta>20)throw new OperationsError('Een aanvraag kan maximaal 20 sets bevatten.');
  const stamp=now();
  const wax=packageName==='Brons'?'':'BetaMix Red';
  const premium=['Goud','Platinum','Standaard waxen & slijpen','Seizoensklaar','Tussen seizoen door opfrissen'].includes(packageName);
  const options=JSON.stringify({storageWax:['Opslagwax','Na het seizoen'].includes(packageName),serviceTier:(packageName.startsWith('Basis ')||['Tussen seizoen door bijvullen','Tussen seizoen door opfrissen'].includes(packageName))?'basis':(packageName.startsWith('Standaard ')||['Tussen seizoen door compleet','Seizoensklaar','Tussen seizoen door opfrissen'].includes(packageName))?'standaard':'legacy',extraCleaning:(packageName.startsWith('Standaard ')||['Tussen seizoen door compleet','Seizoensklaar'].includes(packageName)),waxSku:wax?'24057':'',premiumIncluded:premium,premiumFiling:premium});
  const newSets=Array.from({length:Math.max(delta,0)},()=>({id:crypto.randomUUID(),token:randomHex(24),code:'LSM-'+randomHex(3).toUpperCase()}));
  const remove=skis.slice(target).map(item=>item.id);
  const mutation=delta>0
    ? db.prepare(`INSERT INTO materials(id,scan_token,display_code,reference,item_number,kind,package_name,wax_type,assigned_to,created_at,updated_at,package_code,selected_options)
      SELECT json_extract(j.value,'$.id'),json_extract(j.value,'$.token'),json_extract(j.value,'$.code'),r.reference,
        coalesce((SELECT max(item_number) FROM materials WHERE reference=r.reference),0)+CAST(j.key AS INTEGER)+1,
        'Ski',?,?,r.assigned_to,?,?,?,? FROM records r CROSS JOIN json_each(?) j
      WHERE r.reference=? AND r.revision=? AND json_extract(r.payload,'$.deletedAt') IS NULL RETURNING *`)
      .bind(packageName,wax,stamp,stamp,setPackages[packageName],options,JSON.stringify(newSets),reference,raw.revision)
    : null;
  const removedIds=JSON.stringify(remove);
  const archive=delta<0?db.prepare(`UPDATE materials SET internal_status='material_removed',updated_at=?1
    WHERE id IN (SELECT value FROM json_each(?2))
      AND EXISTS(SELECT 1 FROM records WHERE reference=?3 AND revision=?4 AND json_extract(payload,'$.deletedAt') IS NULL)
      AND NOT EXISTS(SELECT 1 FROM maintenance_step_sessions WHERE ended_at IS NULL AND material_id IN (SELECT value FROM json_each(?2)))
      AND NOT EXISTS(SELECT 1 FROM work_sessions WHERE ended_at IS NULL AND material_id IN (SELECT value FROM json_each(?2)))
    RETURNING *`).bind(stamp,removedIds,reference,raw.revision):null;
  const [changed,updated]=await db.batch([archive??mutation,
    db.prepare(`UPDATE records SET revision=revision+1,updated_at=?,actor='owner',payload=json_remove(json_set(payload,
      '$.materialSourceAmount',coalesce(json_extract(payload,'$.materialSourceAmount'),json_extract(payload,'$.amount'),1),
      '$.amount',CAST((SELECT count(*) FROM materials WHERE reference=records.reference AND internal_status<>'material_removed') AS TEXT),
      '$.material',(SELECT CASE WHEN count(*)=0 THEN json_extract(records.payload,'$.material') WHEN count(DISTINCT kind)=1 THEN max(kind) ELSE 'Meerdere / combinatie' END FROM materials WHERE reference=records.reference AND internal_status<>'material_removed'),
      '$.package',(SELECT CASE WHEN count(DISTINCT package_name)=1 THEN max(package_name) ELSE 'Meerdere pakketten' END FROM materials WHERE reference=records.reference AND internal_status<>'material_removed'),
      '$.plannedMinutes',max(0,min(2400,coalesce(json_extract(payload,'$.plannedMinutes'),60)+?*60)),
      '$.updatedAt',?), '$.priceQuote') WHERE reference=? AND revision=? AND changes()=? RETURNING *`)
      .bind(stamp,delta,stamp,reference,raw.revision,Math.abs(delta)),
    db.prepare(`INSERT INTO material_events(material_id,actor,event_type,created_at)
      SELECT value,'owner',?,? FROM json_each(?) WHERE changes()>0`)
      .bind(delta>0?'label_created':'material_removed',stamp,JSON.stringify(delta>0?newSets.map(item=>item.id):remove))
  ]);
  if(!updated.results.length)throw new OperationsError('De aanvraag is gewijzigd of op een te verwijderen set loopt nog werk. Vernieuw de aanvraag.',409);
  return {record:recordFromRow(updated.results[0]),material:delta>0?materialView(changed.results[0]):null};
}

async function createMaterials(db, reference, confirmAppointment=true) {
  const row = await db.prepare('SELECT * FROM records WHERE reference=?').bind(reference).first();
  if (!row) throw new OperationsError('Aanvraag niet gevonden.',404);
  const record = recordFromRow(row), plans=materialPlans({...record,amount:record.materialSourceAmount??record.amount});
  const existing = await db.prepare('SELECT * FROM materials WHERE reference=? ORDER BY item_number').bind(reference).all();
  if(confirmAppointment&&!existing.results.length&&Number(record.currentStep||1)<=1)await syncRecordCustomerStatus(db,reference,'Afspraak bevestigd',now());
  const issued = new Set(existing.results.map(item => item.item_number));
  for (let number=1;number<=plans.length;number+=1) {
    if (issued.has(number)) continue;
    const plan=plans[number-1],selectedOptions={...plan.options,waxSku:plan.waxSku};
    const created=now(),id=crypto.randomUUID(),token=randomHex(24),display=`LSM-${randomHex(3).toUpperCase()}`;
    await db.batch([
      db.prepare(`INSERT INTO materials(id,scan_token,display_code,reference,item_number,kind,package_name,wax_type,assigned_to,created_at,updated_at,package_code,selected_options)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM materials WHERE reference=? AND item_number=?)`).bind(id,token,display,reference,number,clean(plan.kind,80),clean(plan.packageName,100),clean(plan.waxType || record.waxType || 'Nog te bepalen',100),record.assignedTo || null,created,created,plan.packageCode,JSON.stringify(selectedOptions),reference,number),
      db.prepare('INSERT INTO material_events(material_id,actor,event_type,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM materials WHERE id=?)').bind(id,'owner','label_created',created,id)
    ]);
  }
  const materials=(await db.prepare("SELECT * FROM materials WHERE reference=? AND internal_status<>'material_removed' ORDER BY item_number").bind(reference).all()).results;
  for(const material of materials)await ensureWorkflow(db,material);
  return materials.map(materialView);
}

function intakeCode(raw){
  const value=clean(raw,500);
  const pattern=/^(?:LS-\d{4}-[A-Z0-9]{2,12}|LSM-[A-F0-9]{6}|[A-F0-9]{48})$/i;
  if(pattern.test(value))return value.toUpperCase();
  try{
    const url=new URL(value);
    if(!['lattenspecialist.nl','www.lattenspecialist.nl'].includes(url.hostname)||url.protocol!=='https:')return '';
    const hash=new URLSearchParams(url.hash.slice(1));
    const candidates=[...hash.values(),...url.searchParams.values(),...url.pathname.split('/')];
    return (candidates.find(part=>pattern.test(part))||'').toUpperCase();
  }catch{return '';}
}

async function receiveLabel(db,raw){
  const reference=clean(raw.reference,30),id=clean(raw.materialId,36),code=intakeCode(raw.label);
  if(!code)throw new OperationsError('QR-code niet herkend. Vul de onderhoudscode op de sticker in.');
  const material=await db.prepare(`SELECT m.* FROM materials m JOIN records r ON r.reference=m.reference
    WHERE m.id=? AND m.reference=? AND m.is_training=0 AND m.internal_status<>'material_removed'
      AND json_extract(r.payload,'$.deletedAt') IS NULL AND json_extract(r.payload,'$.closedAt') IS NULL`).bind(id,reference).first();
  if(!material)throw new OperationsError('Deze set hoort niet bij een open aanvraag.',404);
  const displayCode=code===material.scan_token.toUpperCase()?material.display_code:code;
  if(displayCode.length===48)throw new OperationsError('Deze QR-sticker hoort niet bij deze set.',409);
  if(!['label_created','pickup_underway'].includes(material.internal_status)){
    if(!material.received_at||displayCode!==material.display_code)throw new OperationsError('Deze set is al verwerkt.',409);
  }else{
    const stamp=now();
    const [updated]=await db.batch([
      db.prepare(`UPDATE materials SET display_code=?1,internal_status='received',customer_status='Materiaal ontvangen',received_at=?2,updated_at=?2
        WHERE id=?3 AND reference=?4 AND internal_status IN ('label_created','pickup_underway')
          AND EXISTS(SELECT 1 FROM records WHERE reference=?4 AND json_extract(payload,'$.deletedAt') IS NULL AND json_extract(payload,'$.closedAt') IS NULL)
          AND NOT EXISTS(SELECT 1 FROM materials WHERE display_code=?1 AND id<>?3)
          AND NOT EXISTS(SELECT 1 FROM records WHERE reference=?1 OR json_extract(payload,'$.serviceCode')=?1)
        RETURNING id`).bind(displayCode,stamp,id,reference),
      db.prepare(`INSERT INTO material_events(material_id,actor,event_type,detail,created_at)
        SELECT ?,'owner','receive',json_object('label',?),? WHERE changes()=1`).bind(id,displayCode,stamp),
      db.prepare(`UPDATE records SET revision=revision+1,actor='operations',updated_at=?1,
        payload=CASE WHEN NOT EXISTS(SELECT 1 FROM materials WHERE reference=?2 AND internal_status IN ('label_created','pickup_underway'))
          AND coalesce(json_extract(payload,'$.currentStep'),1)<3
        THEN json_set(payload,'$.status','Materiaal ontvangen','$.customerStatus','Materiaal ontvangen','$.currentStep',3,'$.updatedAt',?1)
        ELSE json_set(payload,'$.updatedAt',?1) END
        WHERE reference=?2 AND changes()=1`).bind(stamp,reference)
    ]);
    if(!updated.results.length)throw new OperationsError('Deze sticker is al gekoppeld of de set is gewijzigd.',409);
  }
  const items=await db.prepare(`SELECT * FROM materials WHERE reference=? AND internal_status<>'material_removed' ORDER BY item_number`).bind(reference).all();
  return {materials:items.results.map(materialView),record:recordFromRow(await db.prepare('SELECT * FROM records WHERE reference=?').bind(reference).first())};
}

async function workAction(db, material, action, actor) {
  const timestamp=now(),status=internalStatus(action),customer=materialPublicStatus(action);
  if (!status) throw new OperationsError('Onbekende scanactie.');
  if (action==='work_start') {
    const openSession=await db.prepare("SELECT id FROM work_sessions WHERE material_id=? AND member_id=? AND activity='maintenance' AND ended_at IS NULL").bind(material.id,actor.id).first();
    if (!openSession) await db.prepare('INSERT INTO work_sessions(id,material_id,member_id,activity,started_at) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),material.id,actor.id,'maintenance',timestamp).run();
  }
  if (['work_pause','work_complete'].includes(action)) {
    await db.prepare("UPDATE work_sessions SET ended_at=?1,duration_seconds=MAX(1,CAST((julianday(?1)-julianday(started_at))*86400 AS INTEGER)) WHERE material_id=?2 AND member_id=?3 AND activity='maintenance' AND ended_at IS NULL").bind(timestamp,material.id,actor.id).run();
  }
  const received=action==='receive'?timestamp:material.received_at,ready=['ready','work_complete'].includes(action)?timestamp:material.ready_at,delivered=action==='delivered'?timestamp:material.delivered_at;
  const assignee=actor.id==='owner'?null:actor.id;
  await db.batch([
    db.prepare(`UPDATE materials SET assigned_to=COALESCE(assigned_to,?1),internal_status=?2,customer_status=COALESCE(?3,customer_status),updated_at=?4,received_at=?5,ready_at=?6,delivered_at=?7 WHERE id=?8`)
      .bind(assignee,status,customer,timestamp,received,ready,delivered,material.id),
    db.prepare('INSERT INTO material_events(material_id,actor,event_type,created_at) VALUES(?,?,?,?)').bind(material.id,actor.id,action,timestamp)
  ]);
  await syncRecordCustomerStatus(db,material.reference,customer,timestamp);
  if(customer){const record=recordFromRow(await db.prepare('SELECT * FROM records WHERE reference=?').bind(material.reference).first());await notifyCustomer(record,customer,actor.env||{});}
  return materialView(await db.prepare('SELECT * FROM materials WHERE id=?').bind(material.id).first());
}

async function geocode(record) {
  const postcode=clean(record.postcode,12).replace(/\s/g,''),number=clean(record.houseNumber,20);
  if (!postcode || !number) return null;
  try {
    const url=new URL('https://api.pdok.nl/bzk/locatieserver/search/v3_1/free');
    url.searchParams.set('q',`${postcode} ${number}`);url.searchParams.append('fq','type:adres');url.searchParams.set('rows','1');url.searchParams.set('fl','centroide_ll');
    const response=await fetch(url); if(!response.ok)return null; const result=await response.json();
    const point=String(result.response?.docs?.[0]?.centroide_ll || '').match(/POINT\(([-\d.]+) ([-\d.]+)\)/);
    return point?{lng:Number(point[1]),lat:Number(point[2])}:null;
  } catch { return null; }
}

const distance=(a,b)=>Math.hypot((a.lat-b.lat)*111,(a.lng-b.lng)*70);
function optimiseStops(stops) {
  const ordered=[],remaining=[...stops];let current={lat:51.880,lng:5.470};
  while(remaining.length){let best=0;for(let i=1;i<remaining.length;i+=1)if(distance(current,remaining[i])<distance(current,remaining[best]))best=i;const next=remaining.splice(best,1)[0];ordered.push(next);if(Number.isFinite(next.lat))current=next;}
  return ordered;
}

function mapsUrl(stops) {
  if(!stops.length)return '';
  const destination=stops.at(-1).address,waypoints=stops.slice(0,-1).map(stop=>stop.address).join('|');
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent('Wamel')}&destination=${encodeURIComponent(destination)}${waypoints?`&waypoints=${encodeURIComponent(waypoints)}`:''}&travelmode=driving`;
}

async function createRoute(db, raw) {
  const references=[...new Set((Array.isArray(raw.references)?raw.references:[]).map(value=>clean(value,30)))].slice(0,20);
  if(!references.length)throw new OperationsError('Selecteer minimaal één ophaaladres.');
  const member=clean(raw.assignedTo,40),date=clean(raw.date,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new OperationsError('Kies een routedatum.');
  const stops=[];
  for(const reference of references){const row=await db.prepare('SELECT * FROM records WHERE reference=?').bind(reference).first();if(!row)continue;const record=recordFromRow(row),coords=await geocode(record);stops.push({reference,customerName:clean(record.name,100),address:clean(record.address,240),itemCount:Math.max(1,Number(record.amount)||1),lat:coords?.lat,lng:coords?.lng});}
  const ordered=optimiseStops(stops),id=crypto.randomUUID(),created=now(),url=mapsUrl(ordered);
  await db.prepare('INSERT INTO routes(id,route_date,assigned_to,maps_url,created_at) VALUES(?,?,?,?,?)').bind(id,date,member||null,url,created).run();
  for(let i=0;i<ordered.length;i+=1){const stop=ordered[i];await db.prepare('INSERT INTO route_stops(id,route_id,reference,stop_order,customer_name,address,latitude,longitude,item_count) VALUES(?,?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,stop.reference,i+1,stop.customerName,stop.address,stop.lat??null,stop.lng??null,stop.itemCount).run();}
  return routeDetails(db,id);
}

async function routeDetails(db,id){const route=await db.prepare('SELECT * FROM routes WHERE id=?').bind(id).first();if(!route)return null;return {...route,stops:(await db.prepare('SELECT * FROM route_stops WHERE route_id=? ORDER BY stop_order').bind(id).all()).results};}

async function dashboard(db) {
  const [materials,times,feedback,members,routes,recentSessions,delivery,receivedDaily,completedDaily,turnaroundDaily,production,queue,turnaroundComparison,planning,activeWork]=await Promise.all([
    db.prepare(`SELECT COUNT(*) total,SUM(internal_status='ready') ready,SUM(internal_status='delivered') delivered,SUM(internal_status NOT IN ('ready','delivered','label_created')) active FROM materials WHERE is_training=0`).first(),
    db.prepare(`SELECT COUNT(*) sessions,COALESCE(AVG(duration_seconds),0) average_seconds,COALESCE(SUM(duration_seconds),0) total_seconds FROM (SELECT ws.duration_seconds FROM work_sessions ws JOIN materials ma ON ma.id=ws.material_id WHERE ws.activity='maintenance' AND ws.ended_at IS NOT NULL AND ma.is_training=0 UNION ALL SELECT duration_seconds FROM maintenance_step_sessions WHERE ended_at IS NOT NULL AND is_training=0)`).first(),
    db.prepare(`SELECT COUNT(*) responses,COALESCE(AVG(overall),0) overall,COALESCE(AVG(quality),0) quality,COALESCE(AVG(communication),0) communication,COALESCE(AVG(speed),0) speed FROM customer_feedback`).first(),
    db.prepare(`SELECT m.id,m.name,(SELECT COUNT(DISTINCT ma.id) FROM materials ma WHERE ma.assigned_to=m.id AND ma.is_training=0) items,COALESCE((SELECT SUM(ws.duration_seconds) FROM work_sessions ws JOIN materials wm ON wm.id=ws.material_id WHERE ws.member_id=m.id AND ws.ended_at IS NOT NULL AND ws.activity='maintenance' AND wm.is_training=0),0)+COALESCE((SELECT SUM(ss.duration_seconds) FROM maintenance_step_sessions ss WHERE ss.member_id=m.id AND ss.ended_at IS NOT NULL AND ss.is_training=0),0) seconds FROM members m WHERE m.active=1 ORDER BY m.name`).all(),
    db.prepare(`SELECT COUNT(*) completed,COALESCE(AVG((julianday(ended_at)-julianday(started_at))*86400),0) average_seconds,COALESCE(SUM((SELECT SUM(item_count) FROM route_stops s WHERE s.route_id=routes.id)),0) items FROM routes WHERE ended_at IS NOT NULL`).first(),
    db.prepare("SELECT duration_seconds,started_at FROM (SELECT ws.duration_seconds,ws.started_at FROM work_sessions ws JOIN materials ma ON ma.id=ws.material_id WHERE ws.activity='maintenance' AND ws.ended_at IS NOT NULL AND ws.started_at>=datetime('now','-60 days') AND ma.is_training=0 UNION ALL SELECT duration_seconds,started_at FROM maintenance_step_sessions WHERE ended_at IS NOT NULL AND started_at>=datetime('now','-60 days') AND is_training=0)").all(),
    db.prepare(`SELECT COUNT(*) ready_count,SUM(CASE WHEN m.ready_at IS NOT NULL AND json_extract(r.payload,'$.expectedReady') IS NOT NULL AND date(m.ready_at)<=date(json_extract(r.payload,'$.expectedReady')) THEN 1 ELSE 0 END) on_time FROM materials m JOIN records r ON r.reference=m.reference WHERE m.ready_at IS NOT NULL AND m.is_training=0`).first(),
    db.prepare(`SELECT date(received_at) day,COUNT(*) count FROM materials WHERE is_training=0 AND received_at IS NOT NULL AND received_at>=datetime('now','-90 days') GROUP BY date(received_at) ORDER BY day`).all(),
    db.prepare(`SELECT date(ready_at) day,COUNT(*) count FROM materials WHERE is_training=0 AND ready_at IS NOT NULL AND ready_at>=datetime('now','-90 days') GROUP BY date(ready_at) ORDER BY day`).all(),
    db.prepare(`SELECT date(ready_at) day,AVG((julianday(ready_at)-julianday(received_at))*86400) seconds FROM materials WHERE is_training=0 AND received_at IS NOT NULL AND ready_at IS NOT NULL AND ready_at>=received_at AND ready_at>=datetime('now','-90 days') GROUP BY date(ready_at) ORDER BY day`).all(),
    db.prepare(`SELECT COUNT(*) completed,COUNT(DISTINCT date(ready_at)) production_days FROM materials WHERE is_training=0 AND ready_at IS NOT NULL AND ready_at>=datetime('now','-30 days')`).first(),
    db.prepare(`SELECT COUNT(*) backlog FROM materials WHERE is_training=0 AND internal_status IN ('received','maintenance','paused')`).first(),
    db.prepare(`SELECT AVG(CASE WHEN ready_at>=datetime('now','-30 days') THEN (julianday(ready_at)-julianday(received_at))*86400 END) current_seconds,AVG(CASE WHEN ready_at<datetime('now','-30 days') AND ready_at>=datetime('now','-60 days') THEN (julianday(ready_at)-julianday(received_at))*86400 END) previous_seconds FROM materials WHERE is_training=0 AND received_at IS NOT NULL AND ready_at IS NOT NULL AND ready_at>=received_at`).first(),
    db.prepare(`SELECT COUNT(*) requests,COALESCE(SUM(COALESCE(CAST(json_extract(payload,'$.plannedMinutes') AS INTEGER),CASE WHEN json_extract(payload,'$.service')='Onderhoud' THEN MAX(1,CAST(COALESCE(json_extract(payload,'$.amount'),1) AS INTEGER))*60 ELSE 0 END)),0) reserved_minutes FROM records WHERE json_extract(payload,'$.closedAt') IS NULL AND COALESCE(CAST(json_extract(payload,'$.currentStep') AS INTEGER),1)<8`).first(),
    db.prepare(`SELECT * FROM (
      SELECT m.id,m.display_code,m.reference,m.item_number,m.kind,m.package_name,mem.name member_name,ws.started_at,
       COALESCE((SELECT SUM(done.duration_seconds) FROM work_sessions done WHERE done.material_id=m.id AND done.activity='maintenance' AND done.ended_at IS NOT NULL),0)+COALESCE((SELECT SUM(done.duration_seconds) FROM maintenance_step_sessions done WHERE done.material_id=m.id AND done.ended_at IS NOT NULL),0) completed_seconds,
       CAST(ROUND(COALESCE(CAST(json_extract(r.payload,'$.plannedMinutes') AS INTEGER),MAX(1,CAST(COALESCE(json_extract(r.payload,'$.amount'),1) AS INTEGER))*60)*60.0/MAX(1,CAST(COALESCE(json_extract(r.payload,'$.amount'),1) AS INTEGER))) AS INTEGER) planned_seconds
       FROM work_sessions ws JOIN materials m ON m.id=ws.material_id JOIN records r ON r.reference=m.reference LEFT JOIN members mem ON mem.id=ws.member_id
       WHERE ws.activity='maintenance' AND ws.ended_at IS NULL AND m.is_training=0
      UNION ALL
      SELECT m.id,m.display_code,m.reference,m.item_number,m.kind,m.package_name,mem.name member_name,ss.started_at,
       COALESCE((SELECT SUM(done.duration_seconds) FROM maintenance_step_sessions done WHERE done.material_id=m.id AND done.ended_at IS NOT NULL),0) completed_seconds,
       CAST(ROUND(COALESCE(CAST(json_extract(r.payload,'$.plannedMinutes') AS INTEGER),MAX(1,CAST(COALESCE(json_extract(r.payload,'$.amount'),1) AS INTEGER))*60)*60.0/MAX(1,CAST(COALESCE(json_extract(r.payload,'$.amount'),1) AS INTEGER))) AS INTEGER) planned_seconds
       FROM maintenance_step_sessions ss JOIN materials m ON m.id=ss.material_id JOIN records r ON r.reference=m.reference LEFT JOIN members mem ON mem.id=ss.member_id
       WHERE ss.ended_at IS NULL AND ss.is_training=0
     ) ORDER BY started_at`).all()
  ]);
  const cutoff=Date.now()-30*86400000,current=[],previous=[];for(const item of recentSessions.results){(new Date(item.started_at).getTime()>=cutoff?current:previous).push(Number(item.duration_seconds)||0);}
  const average=list=>list.length?list.reduce((sum,value)=>sum+value,0)/list.length:0,median=list=>{if(!list.length)return 0;const sorted=[...list].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;};
  const currentAverage=average(current),baseline=average(previous),delta=baseline?((currentAverage-baseline)/baseline)*100:0;
  const trend={average_seconds:currentAverage,median_seconds:median(current),baseline_seconds:baseline,delta_percent:Number(delta.toFixed(1)),label:!baseline?'Nog geen vergelijkingsperiode':delta<-5?'Sneller dan normaal':delta>5?'Langzamer dan normaal':'Volgens normaal tempo'};
  const dailyRate=production.production_days?production.completed/production.production_days:0;
  const estimatedDays=dailyRate&&queue.backlog?Math.ceil(queue.backlog/dailyRate):0;
  const currentTurnaround=Number(turnaroundComparison.current_seconds)||0,previousTurnaround=Number(turnaroundComparison.previous_seconds)||0;
  const turnaroundDelta=previousTurnaround?((currentTurnaround-previousTurnaround)/previousTurnaround)*100:0;
  return {materials,times,feedback,routes,trend,onTime:{ready:delivery.ready_count||0,percentage:delivery.ready_count?Math.round((delivery.on_time||0)/delivery.ready_count*100):0},members:members.results,activeWork:activeWork.results,
    flow:{received:receivedDaily.results,completed:completedDaily.results,turnaround:turnaroundDaily.results},
    forecast:{backlog:queue.backlog||0,openRequests:planning.requests||0,reservedMinutes:planning.reserved_minutes||0,dailyRate:Number(dailyRate.toFixed(1)),estimatedProductionDays:estimatedDays,currentTurnaroundSeconds:currentTurnaround,previousTurnaroundSeconds:previousTurnaround,turnaroundDeltaPercent:Number(turnaroundDelta.toFixed(1)),label:!previousTurnaround?'Nog geen vergelijkingsperiode':turnaroundDelta<-5?'Sneller dan de vorige periode':turnaroundDelta>5?'Langzamer dan de vorige periode':'Ongeveer even snel als normaal'}};
}

export async function legacyHrmMembers(env,db,memberId=null){
    const base = 'SELECT m.id,m.name,m.login,m.active,h.profile_ciphertext,h.terms_ciphertext,h.updated_at FROM members m LEFT JOIN member_hrm h ON h.member_id=m.id';
    const query = memberId ? db.prepare(base+' WHERE m.id=?').bind(memberId) : db.prepare(base+' ORDER BY m.name');
    const rows = (await query.all()).results;
    const result=[];for(const row of rows){const terms=await open(row.terms_ciphertext,env,{}),totals=await db.prepare("SELECT COUNT(DISTINCT material_id) items,COALESCE(SUM(duration_seconds),0) seconds,COUNT(DISTINCT CASE WHEN started_at>=date('now','start of month') THEN material_id END) month_items,COALESCE(SUM(CASE WHEN started_at>=date('now','start of month') THEN duration_seconds ELSE 0 END),0) month_seconds FROM (SELECT ws.material_id,ws.duration_seconds,ws.started_at FROM work_sessions ws JOIN materials ma ON ma.id=ws.material_id WHERE ws.member_id=? AND ws.activity='maintenance' AND ws.ended_at IS NOT NULL AND ma.is_training=0 UNION ALL SELECT ss.material_id,ss.duration_seconds,ss.started_at FROM maintenance_step_sessions ss WHERE ss.member_id=? AND ss.ended_at IS NOT NULL AND ss.is_training=0)").bind(row.id,row.id).first(),hourly=Number(terms.hourlyRate)||0,itemRate=Number(terms.itemRate)||0,earnings=terms.payType==='item'?totals.items*itemRate:(totals.seconds/3600)*hourly,monthEarnings=terms.payType==='item'?totals.month_items*itemRate:(totals.month_seconds/3600)*hourly;result.push({id:row.id,name:row.name,login:row.login,availability:(await db.prepare('SELECT work_date,preference,start_time,end_time FROM member_availability WHERE member_id=? AND work_date>=date(\'now\') ORDER BY work_date LIMIT 1000').bind(row.id).all()).results,active:Boolean(row.active),profile:await open(row.profile_ciphertext,env,{}),terms,totals:{...totals,earnings:Number(earnings.toFixed(2)),monthEarnings:Number(monthEarnings.toFixed(2))},updatedAt:row.updated_at});}return {members:result};
}
function sourceMember(member){const {items,seconds,month_items,month_seconds}=member.totals;return {...member,totals:{items,seconds,month_items,month_seconds}};}

async function adminHrm(request,env,db,path) {
  const raw=request.method==='GET'?{}:await body(request),pin=request.headers.get('X-HRM-PIN') || raw.pin || '';
  let setting=await db.prepare("SELECT setting_value FROM hrm_settings WHERE setting_key='admin_pin'").first();
  if(path==='/api/admin/hrm/status'&&request.method==='GET')return {configured:Boolean(setting)};
  if(path==='/api/admin/hrm/setup'&&request.method==='POST'){
    if(setting)throw new OperationsError('De HRM-pincode is al ingesteld.',409);const pinHash=await createPinHash(raw.pin,env);
    await db.prepare("INSERT INTO hrm_settings(setting_key,setting_value,updated_at) VALUES('admin_pin',?,?)").bind(pinHash,now()).run();
    return {ok:true};
  }
  if(env.LATTENSPECIALIST_ADMIN_SECURITY_ENABLED!=='false'){
  if(!setting)throw new OperationsError('Stel eerst een aparte HRM-pincode in.',428);
  if(!await verifyPin(pin,setting.setting_value,env))throw new OperationsError('HRM-pincode onjuist.',403);
  }
  if(path==='/api/admin/hrm/change-pin'&&request.method==='POST'){
    const pinHash=await createPinHash(raw.newPin,env);
    await db.prepare("UPDATE hrm_settings SET setting_value=?,updated_at=? WHERE setting_key='admin_pin'").bind(pinHash,now()).run();
    await db.prepare('INSERT INTO hrm_audit(member_id,actor,action,created_at) VALUES(?,?,?,?)').bind(null,'owner','admin_pin_changed',now()).run();
    return {ok:true};
  }
  if(path==='/api/admin/hrm/members'&&request.method==='GET'){
    const legacy=await legacyHrmMembers(env,db);if(!centralHrmEnabled(env))return legacy;await centralHrm(env,{operation:'bootstrap',members:legacy.members.map(sourceMember)});const central=await centralHrm(env,{operation:'list'});return{members:central.members.map(m=>({...m,id:m.sourceId,login:legacy.members.find(l=>l.id===m.sourceId)?.login||''}))};
  }
  const match=path.match(/^\/api\/admin\/hrm\/members\/([a-f0-9-]{36})$/);
  if(match&&request.method==='PATCH'){
    if(centralHrmEnabled(env)){const legacy=await legacyHrmMembers(env,db),member=legacy.members.find(m=>m.id===match[1]);if(!member)throw new OperationsError('Medewerker niet gevonden.',404);await centralHrm(env,{operation:'bootstrap',members:[sourceMember(member)]});await centralHrm(env,{operation:'admin',memberId:member.id,...(Object.hasOwn(raw,'profile')?{profile:raw.profile}:{}),...(Object.hasOwn(raw,'terms')?{terms:raw.terms}:{})});return{ok:true};}
    const current=await db.prepare('SELECT * FROM member_hrm WHERE member_id=?').bind(match[1]).first();
    const profile=Object.hasOwn(raw,'profile')?raw.profile:await open(current?.profile_ciphertext,env,{}),terms=Object.hasOwn(raw,'terms')?raw.terms:await open(current?.terms_ciphertext,env,{});
    await db.prepare(`INSERT INTO member_hrm(member_id,profile_ciphertext,terms_ciphertext,updated_at) VALUES(?,?,?,?) ON CONFLICT(member_id) DO UPDATE SET profile_ciphertext=excluded.profile_ciphertext,terms_ciphertext=excluded.terms_ciphertext,updated_at=excluded.updated_at`).bind(match[1],await seal(profile,env),await seal(terms,env),now()).run();
    await db.prepare('INSERT INTO hrm_audit(member_id,actor,action,created_at) VALUES(?,?,?,?)').bind(match[1],'owner','hrm_updated',now()).run();return {ok:true};
  }
  throw new OperationsError('Niet gevonden.',404);
}

async function staffHrm(request,env,db,path,member) {
  const raw=request.method==='GET'?{}:await body(request),current=await db.prepare('SELECT * FROM member_hrm WHERE member_id=?').bind(member.id).first();
  if(path==='/api/team/hrm/setup'&&request.method==='POST'){
    if(current?.pin_hash)throw new OperationsError('Je HRM-pincode is al ingesteld.',409);const pinHash=await createPinHash(raw.pin,env);
    await db.prepare(`INSERT INTO member_hrm(member_id,pin_hash,updated_at) VALUES(?,?,?) ON CONFLICT(member_id) DO UPDATE SET pin_hash=excluded.pin_hash,updated_at=excluded.updated_at`).bind(member.id,pinHash,now()).run();return {ok:true};
  }
  const pin=request.headers.get('X-HRM-PIN')||raw.pin||'';if(!current?.pin_hash)throw new OperationsError('Stel eerst je persoonlijke HRM-pincode in.',428);if(!await verifyPin(pin,current.pin_hash,env))throw new OperationsError('HRM-pincode onjuist.',403);
  if(centralHrmEnabled(env)&&path==='/api/team/hrm'&&['GET','PATCH'].includes(request.method)){const legacy=await legacyHrmMembers(env,db),source=legacy.members.find(m=>m.id===member.id);if(!source)throw new OperationsError('Medewerker niet gevonden.',404);await centralHrm(env,{operation:'bootstrap',members:[sourceMember(source)]});const central=await centralHrm(env,{operation:'read',memberId:member.id});if(request.method==='GET')return {profile:central.profile,terms:central.terms,totals:central.totals};const value={...central.profile,...(raw.profile||{})},profile={phone:clean(value.phone,40),email:clean(value.email,160),address:clean(value.address,240),iban:clean(value.iban,40).toUpperCase()};await centralHrm(env,{operation:'profile',memberId:member.id,profile});return{ok:true};}
  if(path==='/api/team/hrm'&&request.method==='GET'){
    const profile=await open(current.profile_ciphertext,env,{}),terms=await open(current.terms_ciphertext,env,{});
    const totals=await db.prepare("SELECT COUNT(DISTINCT material_id) items,COALESCE(SUM(duration_seconds),0) seconds,COUNT(DISTINCT CASE WHEN started_at>=date('now','start of month') THEN material_id END) month_items,COALESCE(SUM(CASE WHEN started_at>=date('now','start of month') THEN duration_seconds ELSE 0 END),0) month_seconds FROM (SELECT ws.material_id,ws.duration_seconds,ws.started_at FROM work_sessions ws JOIN materials ma ON ma.id=ws.material_id WHERE ws.member_id=? AND ws.activity='maintenance' AND ws.ended_at IS NOT NULL AND ma.is_training=0 UNION ALL SELECT ss.material_id,ss.duration_seconds,ss.started_at FROM maintenance_step_sessions ss WHERE ss.member_id=? AND ss.ended_at IS NOT NULL AND ss.is_training=0)").bind(member.id,member.id).first();
    const hourly=Number(terms.hourlyRate)||0,itemRate=Number(terms.itemRate)||0,earnings=terms.payType==='item'?totals.items*itemRate:(totals.seconds/3600)*hourly,monthEarnings=terms.payType==='item'?totals.month_items*itemRate:(totals.month_seconds/3600)*hourly;
    return {profile,terms,totals:{...totals,earnings:Number(earnings.toFixed(2)),monthEarnings:Number(monthEarnings.toFixed(2))}};
  }
  if(path==='/api/team/hrm'&&request.method==='PATCH'){
    const profile={...(await open(current.profile_ciphertext,env,{})),...(raw.profile||{})};
    const allowed={phone:clean(profile.phone,40),email:clean(profile.email,160),address:clean(profile.address,240),iban:clean(profile.iban,40).toUpperCase()};
    await db.prepare('UPDATE member_hrm SET profile_ciphertext=?,updated_at=? WHERE member_id=?').bind(await seal(allowed,env),now(),member.id).run();
    await db.prepare('INSERT INTO hrm_audit(member_id,actor,action,created_at) VALUES(?,?,?,?)').bind(member.id,member.id,'own_profile_updated',now()).run();return {ok:true};
  }
  throw new OperationsError('Niet gevonden.',404);
}

async function saveAvailability(db,member,raw,env){
  if(!Array.isArray(raw.dates)||raw.dates.length>180)throw new OperationsError('Geef maximaal 180 dagen door.');
  const valid=[],seen=new Set(),today=new Date().toISOString().slice(0,10),stamp=now();
  for(const item of raw.dates){
    if(!item||!/^\d{4}-\d{2}-\d{2}$/.test(item.date)||!Number.isFinite(Date.parse(item.date+'T12:00:00Z'))||new Date(item.date+'T12:00:00Z').toISOString().slice(0,10)!==item.date||!['available','preferred','unavailable'].includes(item.preference)||seen.has(item.date))throw new OperationsError('Controleer de dagen en beschikbaarheid.');
    seen.add(item.date);if(item.date<today)continue;
    let start=clean(item.startTime,5),end=clean(item.endTime,5);
    if(item.preference!=='unavailable'&&!start&&!end){start='09:00';end='17:00';}
    if(item.preference!=='unavailable'&&(!/^([01]\d|2[0-3]):[0-5]\d$/.test(start)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(end)||end<=start))throw new OperationsError(`Controleer de beschikbaarheidstijden voor ${item.date}.`);
    valid.push({...item,start:item.preference==='unavailable'?'':start,end:item.preference==='unavailable'?'':end});
  }
  await db.batch([db.prepare("DELETE FROM member_availability WHERE member_id=? AND work_date>=date('now')").bind(member.id),...valid.map(item=>db.prepare('INSERT INTO member_availability(member_id,work_date,preference,start_time,end_time,note,updated_at) VALUES(?,?,?,?,?,?,?)').bind(member.id,item.date,item.preference,item.start||null,item.end||null,clean(item.note,200),stamp))]);
  let centralSynced=true;
  if(centralHrmEnabled(env)){try{const source=(await legacyHrmMembers(env,db)).members.find(m=>m.id===member.id);if(source)await centralHrm(env,{operation:'bootstrap',members:[sourceMember(source)]});}catch{centralSynced=false;}}
  return {ok:true,centralSynced,...(!centralSynced?{message:'Beschikbaarheid opgeslagen. Synchronisatie met Pierfinity wordt bij de volgende synchronisatie opnieuw geprobeerd.'}:{})};
}

export async function handleOperations(request,env,{owner,json,origin}) {
  const path=new URL(request.url).pathname,db=env.LATTENSPECIALIST_TEAM_DB;
  try {
    if(!db)throw new OperationsError('Bedrijfsdatabase niet beschikbaar.',503);
    if(path==='/api/admin/operations/workplace/workorders'&&request.method==='GET'){
      if(!owner)throw new OperationsError('Log in met de beheercode.',401);
      const memberId=new URL(request.url).searchParams.get('memberId')||'';
      const result=await db.prepare(`
        SELECT m.display_code AS code,m.kind AS material,m.package_name AS package,
          m.customer_status AS status,json_extract(r.payload,'$.expectedReady') AS expectedReady,
          COALESCE(json_extract(r.payload,'$.plannedMinutes') * 1.0 /
            NULLIF((SELECT COUNT(*) FROM materials s WHERE s.reference=m.reference AND s.internal_status<>'material_removed' AND s.is_training=0),0),60) AS plannedMinutes
        FROM materials m JOIN records r ON r.reference=m.reference
        WHERE m.is_training=0 AND m.received_at IS NOT NULL
          AND m.internal_status NOT IN ('ready','delivered','material_removed')
          AND json_extract(r.payload,'$.deletedAt') IS NULL
          AND json_extract(r.payload,'$.closedAt') IS NULL
          AND COALESCE(json_extract(r.payload,'$.currentStep'),1)<8
          AND (?1='' OR COALESCE(m.assigned_to,r.assigned_to)=?1)
        ORDER BY m.received_at,m.reference,m.item_number
      `).bind(memberId).all();
      return json({workorders:result.results},200,origin);
    }
    if(['/api/admin/operations/workplace/availability','/api/admin/operations/workplace/planning'].includes(path)){
      if(!owner)throw new OperationsError('Log in met de beheercode.',401);
      if(!['GET','PATCH'].includes(request.method))throw new OperationsError('Niet toegestaan.',405);
      const raw=request.method==='PATCH'?await body(request):{},memberId=request.method==='GET'?new URL(request.url).searchParams.get('memberId'):raw.executionMemberId;
      if(path.endsWith('/availability')&&request.method==='GET'&&!memberId){const rows=await db.prepare("SELECT a.member_id,m.name,a.work_date,a.preference,a.start_time,a.end_time FROM member_availability a JOIN members m ON m.id=a.member_id WHERE a.work_date>=date('now') AND m.active=1 ORDER BY a.work_date,m.name LIMIT 2000").all();return json({availability:rows.results},200,origin);}
      const member=await db.prepare('SELECT id,name,login FROM members WHERE id=? AND active=1').bind(String(memberId||'')).first();
      if(!member)throw new OperationsError('Kies een actieve medewerker.');
      if(path.endsWith('/planning')){
        if(!centralHrmEnabled(env))throw new OperationsError('De centrale planning is nog niet gekoppeld.',503);
        const result=await centralHrm(env,{operation:request.method==='PATCH'?'planningStatus':'planning',memberId:member.id,...(request.method==='PATCH'?{id:raw.id,status:raw.status,version:raw.version}:{})});
        return json(request.method==='GET'?{items:(result.items||[]).map(item=>Object.fromEntries(['id','title','startDate','endDate','status','version','canChangeStatus'].filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]])))}:{ok:true},200,origin);
      }
      if(request.method==='GET'){const rows=await db.prepare("SELECT work_date,preference,start_time,end_time FROM member_availability WHERE member_id=? AND work_date>=date('now') ORDER BY work_date LIMIT 180").bind(member.id).all();return json({dates:rows.results},200,origin);}
      // Private notes are preserved; the shared workshop does not receive or edit them.
      const notes=(await db.prepare('SELECT work_date,note FROM member_availability WHERE member_id=?').bind(member.id).all()).results;
      if(Array.isArray(raw.dates))raw.dates=raw.dates.map(item=>({...item,note:notes.find(row=>row.work_date===item?.date)?.note||''}));
      const saved=await saveAvailability(db,member,raw,env);
      await db.prepare('INSERT INTO hrm_audit(member_id,actor,action,created_at) VALUES(?,?,?,?)').bind(member.id,'owner-workplace','availability_updated',now()).run();return json(saved,200,origin);
    }
    if(path.startsWith('/api/admin/operations')||path.startsWith('/api/admin/hrm')||path.startsWith('/api/admin/settings')){
      if(!owner)throw new OperationsError('Geen toegang tot beheer.',401);
      if(path.startsWith('/api/admin/operations/customers')||/^\/api\/admin\/operations\/materials\/[a-f0-9-]{36}\/dossier$/.test(path))return await customerDossiers(request,db,{json,origin,ErrorType:OperationsError});
      if(path==='/api/admin/settings/access-code'&&request.method==='POST'){
        const raw=await body(request),stored=await db.prepare("SELECT setting_value FROM hrm_settings WHERE setting_key='admin_access_hash'").first();
        const currentValid=stored?await verifyAdminAccessCode(raw.currentCode,stored.setting_value,env):clean(raw.currentCode,128)===String(env.LATTENSPECIALIST_ADMIN_TOKEN||'');
        if(!currentValid)throw new OperationsError('De huidige beheercode is niet juist.',403);
        const nextHash=await createAdminAccessHash(raw.newCode,env);
        await db.prepare("INSERT INTO hrm_settings(setting_key,setting_value,updated_at) VALUES('admin_access_hash',?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at").bind(nextHash,now()).run();
        await db.prepare('INSERT INTO hrm_audit(member_id,actor,action,created_at) VALUES(?,?,?,?)').bind(null,'owner','admin_access_changed',now()).run();
        return json({ok:true},200,origin);
      }
      if(path.startsWith('/api/admin/hrm'))return json(await adminHrm(request,env,db,path),200,origin);
      if(path==='/api/admin/operations/dashboard'&&request.method==='GET')return json(await dashboard(db),200,origin);
      if(path==='/api/admin/operations/materials'&&request.method==='POST'){const raw=await body(request);return json({materials:await createMaterials(db,clean(raw.reference,30))},201,origin);}
      if(path==='/api/admin/operations/materials'&&request.method==='GET'){const reference=clean(new URL(request.url).searchParams.get('reference'),30);const rows=await db.prepare("SELECT * FROM materials WHERE reference=? AND internal_status<>'material_removed' ORDER BY item_number").bind(reference).all();return json({materials:rows.results.map(materialView)},200,origin);}
      if(path==='/api/admin/operations/materials/add-ski-pair'&&request.method==='POST'){
        return json(await addSkiPair(db,await body(request)),201,origin);
      }
      if(path==='/api/admin/operations/materials/intake'&&request.method==='POST'){
        const raw=await body(request);
        if(raw.materialId)return json(await receiveLabel(db,raw),200,origin);
        const reference=clean(raw.reference,30);
        const record=recordFromRow(await db.prepare('SELECT * FROM records WHERE reference=?').bind(reference).first());
        if(!record||record.service!=='Onderhoud'||record.closedAt||record.deletedAt)throw new OperationsError('Open onderhoudsaanvraag niet gevonden.',404);
        return json({materials:await createMaterials(db,reference,false)},200,origin);
      }
      const setRoute = path.match(/^\/api\/admin\/operations\/materials\/([a-f0-9-]{36})\/set$/);
      if (setRoute && ['PATCH','POST'].includes(request.method)) {
        const raw = await body(request);
        return json(await editIssuedSet(db,setRoute[1],raw,request.method==='POST'),200,origin);
      }
      const materialCode = path.match(/^\/api\/admin\/operations\/materials\/([a-f0-9-]{36})\/code$/);
      if (materialCode && request.method==='PATCH') {
        const raw = await body(request);
        const code = clean(raw.code,24).toUpperCase();
        const previous = clean(raw.previousCode,24).toUpperCase();
        if (!/^LSM-[A-F0-9]{6}$/.test(code)) throw new OperationsError('Gebruik LSM- met zes tekens: 0–9 of A–F.');
        const id = materialCode[1];
        const result = await db.batch([
          db.prepare(`UPDATE materials SET display_code=?1,updated_at=?2
            WHERE id=?3 AND display_code=?4 AND is_training=0 AND internal_status<>'material_removed'
              AND NOT EXISTS(SELECT 1 FROM materials WHERE display_code=?1 AND id<>?3)
            RETURNING *`).bind(code,now(),id,previous),
          db.prepare(`INSERT INTO material_events(material_id,actor,event_type,detail,created_at)
            SELECT ?,'owner','material_code_changed',?,? WHERE changes()>0 AND ?<>?`)
            .bind(id,JSON.stringify({previousCode:previous,code}),now(),previous,code)
        ]);
        const updated = result[0].results[0];
        if (!updated) throw new OperationsError('Deze code is al in gebruik of het materiaal is gewijzigd. Vernieuw de aanvraag.',409);
        return json({material:materialView(updated)},200,origin);
      }
      const adminScan=path.match(/^\/api\/admin\/operations\/scan\/([a-f0-9]{48}|LSM-[A-F0-9]{6}|LS-\d{4}-[A-Z0-9]{2,12})$/i);
      if(adminScan&&request.method==='GET'){const key=adminScan[1],material=await db.prepare("SELECT * FROM materials WHERE (scan_token=? OR display_code=?) AND internal_status<>'material_removed'").bind(key.toLowerCase(),key.toUpperCase()).first();if(!material)throw new OperationsError('QR-code niet herkend.',404);const record=recordFromRow(await db.prepare('SELECT * FROM records WHERE reference=?').bind(material.reference).first());return json({material:materialView(material),record,workflow:await getWorkflow(db,material)},200,origin);}
      const adminAction=path.match(/^\/api\/admin\/operations\/materials\/([a-f0-9-]{36})\/action$/);
      if(adminAction&&request.method==='POST'){
        const material=await db.prepare('SELECT * FROM materials WHERE id=?').bind(adminAction[1]).first();if(!material||material.internal_status==='material_removed')throw new OperationsError('Materiaal niet gevonden.',404);const raw=await body(request),action=clean(raw.action,40);if(!['pickup_depart','receive','ready','delivery_depart','delivered'].includes(action))throw new OperationsError('Gebruik voor onderhoud het stappenplan.');
        if(action==='ready'&&raw.overrideWorkflow!==true){await ensureWorkflow(db,material);const pending=await db.prepare("SELECT COUNT(*) amount FROM maintenance_steps WHERE material_id=? AND status NOT IN ('completed','skipped')").bind(material.id).first();if(Number(pending?.amount)>0)throw new OperationsError('Rond eerst alle werkstappen af. Gebruik alleen bij een bewuste beheer-correctie de override.',409);}
        return json({material:await workAction(db,material,action,{id:'owner',env})},200,origin);
      }
      if(path==='/api/admin/operations/routes'&&request.method==='POST')return json({route:await createRoute(db,await body(request))},201,origin);
      if(path==='/api/admin/operations/routes'&&request.method==='GET'){const rows=(await db.prepare('SELECT * FROM routes ORDER BY route_date DESC,created_at DESC LIMIT 50').all()).results;const routes=[];for(const route of rows)routes.push(await routeDetails(db,route.id));return json({routes},200,origin);}
      if(path==='/api/admin/operations/availability'&&request.method==='GET'){const rows=await db.prepare(`SELECT a.member_id,m.name,a.work_date,a.preference,a.start_time,a.end_time,a.note FROM member_availability a JOIN members m ON m.id=a.member_id WHERE a.work_date>=date('now') AND m.active=1 ORDER BY a.work_date,m.name`).all();return json({availability:rows.results},200,origin);}
      throw new OperationsError('Niet gevonden.',404);
    }
    if(path.startsWith('/api/team/operations')||path.startsWith('/api/team/hrm')){
      const member=await memberIdentity(request,db);
      if(path.startsWith('/api/team/hrm'))return json(await staffHrm(request,env,db,path,member),200,origin);
      if(path==='/api/team/operations/central-planning'&&['GET','PATCH'].includes(request.method)){if(!centralHrmEnabled(env))throw new OperationsError('De centrale planning is nog niet gekoppeld.',503);const raw=request.method==='PATCH'?await body(request):{};return json(await centralHrm(env,{operation:request.method==='PATCH'?'planningStatus':'planning',memberId:member.id,...(request.method==='PATCH'?{id:raw.id,status:raw.status,version:raw.version}:{})}),200,origin);}
      if(path==='/api/team/operations/availability'&&request.method==='GET'){const rows=await db.prepare('SELECT work_date,preference,start_time,end_time,note FROM member_availability WHERE member_id=? AND work_date>=date(\'now\') ORDER BY work_date LIMIT 180').bind(member.id).all();return json({dates:rows.results},200,origin);}
      if(path==='/api/team/operations/availability'&&request.method==='PATCH')return json(await saveAvailability(db,member,await body(request),env),200,origin);
      if(path==='/api/team/operations/routes'&&request.method==='GET'){const rows=(await db.prepare('SELECT id FROM routes WHERE assigned_to=? ORDER BY route_date DESC LIMIT 20').bind(member.id).all()).results,routes=[];for(const row of rows)routes.push(await routeDetails(db,row.id));return json({routes},200,origin);}
      const routeAction=path.match(/^\/api\/team\/operations\/routes\/([a-f0-9-]{36})\/action$/);
      if(routeAction&&request.method==='POST'){
        const route=await db.prepare('SELECT * FROM routes WHERE id=? AND assigned_to=?').bind(routeAction[1],member.id).first();if(!route)throw new OperationsError('Route niet gevonden.',404);const raw=await body(request),action=clean(raw.action,30),timestamp=now();
        if(action==='start'){await db.batch([db.prepare("UPDATE routes SET status='active',started_at=COALESCE(started_at,?) WHERE id=?").bind(timestamp,route.id),db.prepare("INSERT INTO work_sessions(id,member_id,activity,started_at) SELECT ?,?,'pickup',? WHERE NOT EXISTS(SELECT 1 FROM work_sessions WHERE member_id=? AND activity='pickup' AND ended_at IS NULL)").bind(crypto.randomUUID(),member.id,timestamp,member.id)]);}
        else if(action==='finish'){await db.batch([db.prepare("UPDATE routes SET status='completed',ended_at=? WHERE id=?").bind(timestamp,route.id),db.prepare("UPDATE work_sessions SET ended_at=?1,duration_seconds=MAX(1,CAST((julianday(?1)-julianday(started_at))*86400 AS INTEGER)) WHERE member_id=?2 AND activity='pickup' AND ended_at IS NULL").bind(timestamp,member.id)]);}
        else if(['arrive','depart'].includes(action)){const stopId=clean(raw.stopId,40),column=action==='arrive'?'arrived_at':'departed_at',status=action==='arrive'?'arrived':'collected';await db.prepare(`UPDATE route_stops SET ${column}=?,status=? WHERE id=? AND route_id=?`).bind(timestamp,status,stopId,route.id).run();}
        else throw new OperationsError('Onbekende routeactie.');return json({route:await routeDetails(db,route.id)},200,origin);
      }
      if(path==='/api/team/operations/materials'&&request.method==='GET'){
        const reference=clean(new URL(request.url).searchParams.get('reference'),30),record=await db.prepare('SELECT assigned_to,payload FROM records WHERE reference=? AND assigned_to=?').bind(reference,member.id).first();
        if(!record||JSON.parse(record.payload).closedAt)throw new OperationsError('Werkopdracht niet gevonden.',404);
        const rows=await db.prepare("SELECT * FROM materials WHERE reference=? AND (assigned_to=? OR assigned_to IS NULL) AND is_training=0 AND internal_status<>'material_removed' ORDER BY item_number").bind(reference,member.id).all();
        return json({materials:rows.results.map(materialView)},200,origin);
      }
      const scan=path.match(/^\/api\/team\/operations\/scan\/([a-f0-9]{48}|LSM-[A-F0-9]{6}|LS-\d{4}-[A-Z0-9]{2,12})$/i);
      if(scan&&request.method==='GET'){const key=scan[1],material=await db.prepare("SELECT * FROM materials WHERE (scan_token=? OR display_code=?) AND internal_status<>'material_removed'").bind(key.toLowerCase(),key.toUpperCase()).first();if(!material)throw new OperationsError('QR-code niet herkend.',404);if(material.assigned_to&&material.assigned_to!==member.id)throw new OperationsError('Deze opdracht is aan een andere medewerker toegewezen.',403);const record=recordFromRow(await db.prepare('SELECT * FROM records WHERE reference=?').bind(material.reference).first());return json({material:materialView(material),work:{customerName:material.is_training?'Oefenklant':clean(record?.name,100),address:clean(record?.address,240),conditions:clean(record?.conditions,100),notes:clean(record?.notes,500),package:clean(material.package_name||record?.package,100),waxType:clean(material.wax_type||record?.waxType||'',100)},workflow:await getWorkflow(db,material)},200,origin);}
      const action=path.match(/^\/api\/team\/operations\/materials\/([a-f0-9-]{36})\/action$/);
      if(action&&request.method==='POST'){
        const material=await db.prepare('SELECT * FROM materials WHERE id=?').bind(action[1]).first();if(!material||material.internal_status==='material_removed')throw new OperationsError('Materiaal niet gevonden.',404);if(material.assigned_to&&material.assigned_to!==member.id)throw new OperationsError('Deze opdracht is aan een andere medewerker toegewezen.',403);const raw=await body(request),requested=clean(raw.action,40);if(!['pickup_depart','receive','delivery_depart','delivered'].includes(requested))throw new OperationsError('Onderhoud en gereedmelden lopen uitsluitend via het stappenplan.',403);return json({material:await workAction(db,material,requested,{...member,env})},200,origin);
      }
      throw new OperationsError('Niet gevonden.',404);
    }
    const feedback=path.match(/^\/api\/feedback\/(LS-(?:\d{2}(?:0[1-9]|1[0-2])-[A-Z0-9]{6}|[A-Z2-9]{6}))$/);
    if(feedback&&request.method==='POST'){const record=await db.prepare("SELECT reference,payload FROM records WHERE json_extract(payload,'$.serviceCode')=?").bind(feedback[1]).first();if(!record)throw new OperationsError('Onderhoudscode niet gevonden.',404);const raw=await body(request),score=name=>raw[name]==null||raw[name]===''?null:Math.max(1,Math.min(5,Number(raw[name])));if(!Number.isInteger(score('overall')))throw new OperationsError('Geef een beoordeling van 1 tot 5.');await db.prepare(`INSERT INTO customer_feedback(reference,overall,quality,communication,pickup,speed,comment,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(reference) DO UPDATE SET overall=excluded.overall,quality=excluded.quality,communication=excluded.communication,pickup=excluded.pickup,speed=excluded.speed,comment=excluded.comment,created_at=excluded.created_at`).bind(record.reference,score('overall'),score('quality'),score('communication'),score('pickup'),score('speed'),clean(raw.comment,1000),now()).run();return json({ok:true},201,origin);}
    throw new OperationsError('Niet gevonden.',404);
  } catch(error){return json({message:error instanceof OperationsError?error.message:'Deze functie is tijdelijk niet beschikbaar.'},error instanceof OperationsError?error.status:503,origin);}
}
