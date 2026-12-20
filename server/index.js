import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import PDFDocument from 'pdfkit';
import nodemailer from 'nodemailer';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import crypto from 'crypto';
import { pool } from './db.js';
import { randomToken, hashToken, generateCode, normalizeEmail, hashPassword, verifyPassword, passwordValid, publicUser, createSession, clearSessionCookie, requireAuth, requirePlatformOwner, sendSecurityEmail } from './auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '6mb' }));
app.use(cookieParser());
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Previše pokušaja. Pokušajte ponovo za 15 minuta.' } });
const strictLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Previše pokušaja. Pokušajte ponovo kasnije.' } });

// ---------- Stvarne obavijesti ----------
const notificationPreference = { job: 'notify_new_job', job_status: 'notify_status_change', payment: 'notify_payment', stock: 'notify_low_stock', maintenance: 'notify_maintenance' };
async function createCompanyNotification(companyId, { type = 'info', title, message = '', targetPage = null, targetId = null, preference = null, excludeUserId = null }) {
  const pref = preference || notificationPreference[type];
  const users = await pool.query(`SELECT u.id FROM app_users u LEFT JOIN company_settings s ON s.company_id=u.company_id WHERE u.company_id=$1 AND u.status='Aktivan' AND ($3::int IS NULL OR u.id<>$3) AND ($2::text IS NULL OR COALESCE(CASE $2 WHEN 'notify_new_job' THEN s.notify_new_job WHEN 'notify_status_change' THEN s.notify_status_change WHEN 'notify_payment' THEN s.notify_payment WHEN 'notify_low_stock' THEN s.notify_low_stock WHEN 'notify_maintenance' THEN s.notify_maintenance ELSE true END,true)=true)`, [companyId, pref || null, excludeUserId || null]);
  for (const u of users.rows) await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,$3,$4,$5,$6,$7)`, [companyId, u.id, type, title, message, targetPage, targetId == null ? null : String(targetId)]);
}
async function ensureDerivedNotifications(user) {
  const cid = user.company_id, uid = user.id;
  const [overdueRaw, low, dueMaintenance] = await Promise.all([
    pool.query(`SELECT i.id,i.no,i.client,i.amount,i.total,COALESCE((SELECT SUM(p.amount) FROM invoice_payments p WHERE p.invoice_id=i.id),0)::numeric paid_total FROM invoices i WHERE i.company_id=$1 AND i.status NOT IN ('Nacrt','Stornirano') AND to_date(nullif(regexp_replace(i.due,'[^0-9.]','','g'),''),'DD.MM.YYYY')<CURRENT_DATE`, [cid]),
    pool.query(`SELECT id,name,stock,min FROM stock WHERE company_id=$1 AND stock<=min`, [cid]),
    pool.query(`SELECT id,client,asset,next FROM maintenance WHERE company_id=$1 AND to_date(nullif(regexp_replace(next,'[^0-9.]','','g'),''),'DD.MM.YYYY') BETWEEN CURRENT_DATE AND CURRENT_DATE+INTERVAL '7 days'`, [cid])
  ]);
  const add = async (type, row, title, message, page) => { const exists = await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND type=$2 AND target_id=$3 LIMIT 1`, [uid, type, String(row.id)]); if (!exists.rows[0]) await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,$3,$4,$5,$6,$7)`, [cid, uid, type, title, message, page, String(row.id)]); };
  const overdue = { rows: overdueRaw.rows.filter(x => Math.max(0, (Number(x.total) || parseMoneyValue(x.amount)) - Number(x.paid_total)) > 0.004) };
  for (const x of overdue.rows) await add('payment', x, `Račun ${x.no || ''} kasni`, `${x.client || 'Klijent'} · ${x.amount || 'Iznos nije unesen'}`, 'Računi');
  for (const x of low.rows) await add('stock', x, 'Niska zaliha materijala', `${x.name} · stanje ${x.stock}, minimum ${x.min}`, 'Materijal');
  for (const x of dueMaintenance.rows) await add('maintenance', x, 'Održavanje uskoro dospijeva', `${x.client} · ${x.asset || 'Oprema'} · ${x.next}`, 'Održavanje');
}
app.get('/api/notifications', requireAuth, async (req, res) => { try { if(req.user.role!=='Radnik na terenu')await ensureDerivedNotifications(req.user);const worker=req.user.role==='Radnik na terenu'; const r = await pool.query(`SELECT n.id,n.type,n.title,n.message AS text,n.target_page AS page,n.target_id,n.read_at,n.created_at,(n.read_at IS NOT NULL) AS read FROM notifications n WHERE n.user_id=$1 ${worker?`AND n.type IN ('job','job_status','schedule','schedule_response') AND (n.target_id IS NULL OR EXISTS(SELECT 1 FROM jobs j WHERE j.id::text=n.target_id AND j.company_id=$2 AND j.worker_id=$1))`:''} ORDER BY n.created_at DESC LIMIT 100`,worker?[req.user.id,req.user.company_id]:[req.user.id]); res.json(r.rows); } catch (e) { console.error(e); res.status(500).json({ error: 'Obavijesti nije moguće učitati.' }); } });
app.patch('/api/notifications/:id/read', requireAuth, async (req, res) => { try { const r = await pool.query(`UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND user_id=$2 RETURNING *`, [req.params.id, req.user.id]); if (!r.rows[0]) return res.status(404).json({ error: 'Obavijest nije pronađena.' }); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Obavijest nije moguće označiti pročitanom.' }); } });
app.post('/api/notifications/read-all', requireAuth, async (req, res) => { try { await pool.query(`UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE user_id=$1`, [req.user.id]); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Obavijesti nije moguće označiti pročitanim.' }); } });
app.delete('/api/notifications/:id', requireAuth, async (req, res) => { try { const r = await pool.query(`DELETE FROM notifications WHERE id=$1 AND user_id=$2 RETURNING id`, [req.params.id, req.user.id]); if (!r.rows[0]) return res.status(404).json({ error: 'Obavijest nije pronađena.' }); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: 'Obavijest nije moguće ukloniti.' }); } });

// ---------- Generic CRUD factory za poslovne tabele ----------
function stripId(obj) {
  const copy = { ...obj };
  delete copy.id;
  delete copy.created_at;
  delete copy.company_id;
  return copy;
}

function crud(table, defaults = {}) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    try {
      const workerOnly=table==='jobs'&&req.user.role==='Radnik na terenu';
      const r = workerOnly?await pool.query(`SELECT * FROM jobs WHERE company_id=$1 AND worker_id=$2 ORDER BY id ASC`,[req.user.company_id,req.user.id]):await pool.query(`SELECT * FROM ${table} WHERE company_id=$1 ORDER BY id ASC`, [req.user.company_id]);
      res.json(r.rows);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: `Ne mogu učitati podatke iz tabele ${table}.` });
    }
  });

  router.post('/', async (req, res) => {
    try {
      if(table==='stock'&&req.user.role!=='Administrator')return res.status(403).json({error:'Samo administrator može kreirati novi artikal.'});
      const data = { ...defaults, ...stripId(req.body), company_id: req.user.company_id };
      const cols = Object.keys(data);
      const vals = Object.values(data);
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
      const r = await pool.query(
        `INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders}) RETURNING *`,
        vals
      );
      const saved = r.rows[0];
      if (table === 'jobs') await createCompanyNotification(req.user.company_id, { type: 'job', title: 'Novi posao je kreiran', message: `${saved.client || 'Klijent'} · ${saved.service || 'Bez opisa'} · ${saved.date || ''} ${saved.time || ''}`.trim(), targetPage: 'Poslovi', targetId: saved.id });
      if (table === 'stock' && Number(saved.stock) <= Number(saved.min)) await createCompanyNotification(req.user.company_id, { type: 'stock', title: 'Niska zaliha materijala', message: `${saved.name} · stanje ${saved.stock}, minimum ${saved.min}`, targetPage: 'Materijal', targetId: saved.id });
      if (table === 'maintenance') await createCompanyNotification(req.user.company_id, { type: 'maintenance', title: 'Novo održavanje je planirano', message: `${saved.client || ''} · ${saved.asset || ''} · ${saved.next || ''}`, targetPage: 'Održavanje', targetId: saved.id });
      res.status(201).json(saved);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: `Ne mogu sačuvati novi zapis u ${table}.` });
    }
  });

  router.put('/:id', async (req, res) => {
    try {
      const data = stripId(req.body);
      if(table==='jobs'&&req.user.role==='Radnik na terenu')return res.status(403).json({error:'Radnik ne može uređivati podatke radnog naloga. Koristite radnje Započni ili Završi posao.'});
      if(table==='jobs'&&data.worker_id!==undefined&&data.worker_id!==null&&data.worker_id!==''){if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Nemate pravo dodijeliti radnika.'});const assigned=await pool.query(`SELECT id,name FROM app_users WHERE id=$1 AND company_id=$2 AND role='Radnik na terenu' AND status='Aktivan'`,[data.worker_id,req.user.company_id]);if(!assigned.rows[0])return res.status(400).json({error:'Odabrani radnik nije aktivan terenski radnik ove firme.'});data.worker=assigned.rows[0].name}else if(table==='jobs'&&data.worker_id===null)data.worker='';
      if(table==='jobs'&&data.client_id!==undefined&&data.client_id!==null&&data.client_id!==''){const ownedClient=await pool.query('SELECT id FROM clients WHERE id=$1 AND company_id=$2',[data.client_id,req.user.company_id]);if(!ownedClient.rows[0])return res.status(400).json({error:'Odabrani klijent ne pripada ovoj firmi.'})}
      const cols = Object.keys(data);
      if (!cols.length) return res.status(400).json({ error: 'Nema polja za izmjenu.' });
      const previousRow=table==='jobs'?(await pool.query('SELECT * FROM jobs WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id])).rows[0]:null;
      const set = cols.map((c, i) => c + '=' + String.fromCharCode(36) + (i + 1)).join(',');
      const idPlaceholder = '$' + (cols.length + 1);
      const companyPlaceholder = '$' + (cols.length + 2);
      const r = await pool.query(
        `UPDATE ${table} SET ${set} WHERE id=${idPlaceholder} AND company_id=${companyPlaceholder} RETURNING *`,
        [...cols.map(c => data[c]), req.params.id, req.user.company_id]
      );
      if (!r.rows[0]) return res.status(404).json({ error: 'Zapis nije pronađen.' });
      const saved = r.rows[0];
      if(table==='jobs'){
        const workerIdChanged=data.worker_id!==undefined&&String(data.worker_id||'')!==String(previousRow?.worker_id||'');
        if(workerIdChanged&&data.worker_id){
          await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'job','Dodijeljen vam je posao',$3,'Poslovi',$4)`,[req.user.company_id,data.worker_id,`${saved.no||''} · ${saved.client||''} · ${saved.service||''} · ${saved.date||''} ${saved.time||''}`.trim(),String(saved.id)]);
        }else if(!workerIdChanged&&saved.worker_id){
          const dateChanged=data.date!==undefined&&String(data.date||'')!==String(previousRow?.date||'');
          const timeChanged=data.time!==undefined&&String(data.time||'')!==String(previousRow?.time||'');
          const addressChanged=data.service_address!==undefined&&String(data.service_address||'')!==String(previousRow?.service_address||'');
          const descriptionChanged=data.description!==undefined&&String(data.description||'')!==String(previousRow?.description||'');
          if(dateChanged||timeChanged||addressChanged){
            await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'schedule','Termin ili adresa posla su promijenjeni',$3,'Poslovi',$4)`,[req.user.company_id,saved.worker_id,`${saved.no||''} · novi termin ${saved.date||''} ${saved.time||''}`.trim(),String(saved.id)]);
          }else if(descriptionChanged){
            await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'schedule','Upute za posao su promijenjene',$3,'Poslovi',$4)`,[req.user.company_id,saved.worker_id,`${saved.no||''} · ${saved.client||''}`.trim(),String(saved.id)]);
          }
        }
      }
      if(table==='jobs'&&data.status!==undefined&&previousRow?.status!==saved.status){await pool.query(`INSERT INTO job_events(company_id,job_id,actor_user_id,event_type,previous_status,new_status) VALUES($1,$2,$3,'status_changed',$4,$5)`,[req.user.company_id,saved.id,req.user.id,previousRow.status,saved.status]);await createCompanyNotification(req.user.company_id,{type:'job_status',title:'Status posla je promijenjen',message:`${saved.no||''} · ${req.user.name} · ${previousRow.status||'—'} → ${saved.status||'—'}`,targetPage:'Poslovi',targetId:saved.id})}
      if (table === 'stock' && Number(saved.stock) <= Number(saved.min)) await createCompanyNotification(req.user.company_id, { type: 'stock', title: 'Niska zaliha materijala', message: `${saved.name} · stanje ${saved.stock}, minimum ${saved.min}`, targetPage: 'Materijal', targetId: saved.id });
      res.json(saved);
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: `Ne mogu izmijeniti zapis u ${table}.` });
    }
  });

  router.delete('/:id', async (req, res) => {
    try {
      if (table === 'clients' && req.user.role === 'Kancelarija') return res.status(403).json({ error: 'Kancelarija ne može trajno brisati klijente.' });
      if (table === 'jobs' && req.user.role === 'Kancelarija') return res.status(403).json({ error: 'Kancelarija ne može trajno brisati poslove. Koristite otkazivanje.' });
      if (table === 'maintenance' && req.user.role === 'Kancelarija') return res.status(403).json({ error: 'Kancelarija ne može trajno brisati servisne planove. Plan možete pauzirati.' });
      await pool.query(`DELETE FROM ${table} WHERE id=$1 AND company_id=$2`, [req.params.id, req.user.company_id]);
      res.json({ ok: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: `Ne mogu obrisati zapis iz ${table}.` });
    }
  });

  return router;
}

app.get('/api/health', (req, res) => res.json({ status: 'ok', name: 'TeloPak Flux API' }));
app.get('/api/public/settings', async (req, res) => {
  try { const r = await pool.query(`SELECT app_name,tagline,support_email,primary_color,logo_data,favicon_data,locale,registrations_enabled,maintenance_mode FROM platform_settings WHERE id=1`); res.json(r.rows[0] || {}); }
  catch (e) { res.json({ app_name: 'TeloPak Flux', primary_color: '#1769d2', registrations_enabled: true, maintenance_mode: false }); }
});

app.get('/api/debug/smtp', async (req, res) => {
  const configured = !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  if (!configured) return res.json({ configured: false, note: 'SMTP_HOST/SMTP_USER/SMTP_PASS nisu postavljeni u env-u ovog kontejnera.' });
  try {
    const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
    await transporter.verify();
    res.json({ configured: true, verified: true, host: process.env.SMTP_HOST, port: process.env.SMTP_PORT, user: process.env.SMTP_USER });
  } catch (err) {
    res.json({ configured: true, verified: false, host: process.env.SMTP_HOST, port: process.env.SMTP_PORT, user: process.env.SMTP_USER, error: err?.message || String(err) });
  }
});

// ---------- Sigurna autentifikacija ----------
function validateRegistrationNumber(country, raw) {
  const registration = String(raw || '').replace(/\s/g, '').toUpperCase();
  if (country === 'France') {
    if (!/^\d{14}$/.test(registration)) return { error: 'SIRET mora sadržavati tačno 14 cifara.' };
    return { value: registration, siren: registration.slice(0, 9) };
  }
  if (country === 'Luxembourg') {
    if (!/^B\d{6,8}$/.test(registration)) return { error: 'Luksemburški RCS broj mora biti u formatu B123456.' };
    return { value: registration, siren: '' };
  }
  if (country === 'Belgium') {
    if (!/^0?\d{9,10}$/.test(registration.replace(/[.-]/g, ''))) return { error: 'Belgijski broj preduzeća mora sadržavati 10 cifara.' };
    return { value: registration, siren: '' };
  }
  return { error: 'Država sjedišta je obavezna.' };
}
app.post('/api/auth/register', strictLimiter, async (req, res) => {
  try {
    const { company, industry, workers, address, postal_code, city, registration_number, siret, tva_number, company_phone, phone_prefix, department_code, department_name, name, password } = req.body || {};
    const email = normalizeEmail(req.body?.email);
    const country = ['France', 'Luxembourg', 'Belgium'].includes(req.body?.country) ? req.body.country : '';
    if (!country) return res.status(400).json({ error: 'Država sjedišta je obavezna.', field: 'country' });
    if (!company || !address || !postal_code || !city || !name || !email || !passwordValid(password)) return res.status(400).json({ error: 'Popunite sva obavezna polja. Lozinka mora imati najmanje 12 znakova, veliko i malo slovo, broj i specijalni znak.' });
    const regCheck = validateRegistrationNumber(country, registration_number || siret);
    if (regCheck.error) return res.status(400).json({ error: regCheck.error, field: 'registration_number' });
    if (country === 'France' && !String(department_code || '').trim()) return res.status(400).json({ error: 'Odaberite francuski departman.', field: 'department_code' });
    const exists = await pool.query('SELECT id FROM app_users WHERE email=$1', [email]);
    if (exists.rows[0]) return res.status(409).json({ error: 'Nalog sa ovom email adresom već postoji.' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const teamSize=Math.max(1,Number(workers)||1);
      const prefix = String(phone_prefix || '').trim();
      const rawPhone = String(company_phone || '').trim();
      const fullPhone = rawPhone.startsWith('+') ? rawPhone : [prefix, rawPhone].filter(Boolean).join(' ').trim();
      const regForFrance = country === 'France' ? regCheck.value : '';
      const depCodeForFrance = country === 'France' ? String(department_code || '') : '';
      const depNameForFrance = country === 'France' ? String(department_name || '') : '';
      const c = await client.query(`INSERT INTO companies(name,industry,field_workers,address,postal_code,city,country,siret,tva_number,company_phone) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [String(company).trim(), String(industry||'').trim(), teamSize, String(address).trim(), String(postal_code).trim(), String(city).trim(), country, regForFrance, String(tva_number||'').trim(), fullPhone]);
      await client.query(`INSERT INTO company_settings(company_id,company_name,address,postal_code,city,country,siret,tva_number,tax_id,phone,email,registration_number,siren,phone_prefix,department_code,department_name,location_verified) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,$9,$10,$11,$12,$13,$14,$15,true) ON CONFLICT(company_id) DO UPDATE SET company_name=EXCLUDED.company_name,address=EXCLUDED.address,postal_code=EXCLUDED.postal_code,city=EXCLUDED.city,country=EXCLUDED.country,siret=EXCLUDED.siret,tva_number=EXCLUDED.tva_number,tax_id=EXCLUDED.tax_id,phone=EXCLUDED.phone,email=EXCLUDED.email,registration_number=EXCLUDED.registration_number,siren=EXCLUDED.siren,phone_prefix=EXCLUDED.phone_prefix,department_code=EXCLUDED.department_code,department_name=EXCLUDED.department_name,location_verified=EXCLUDED.location_verified`, [c.rows[0].id,String(company).trim(),String(address).trim(),String(postal_code).trim(),String(city).trim(),country,regForFrance,String(tva_number||'').trim(),fullPhone,email,regCheck.value,regCheck.siren||'',prefix,depCodeForFrance,depNameForFrance]);
      const passwordHash = await hashPassword(password);
      const u = await client.query(`INSERT INTO app_users(company_id,name,email,password_hash,role,status,email_verified) VALUES($1,$2,$3,$4,'Administrator','Aktivan',false) RETURNING *`, [c.rows[0].id, name, email, passwordHash]);
      const code = generateCode();
      await client.query(`INSERT INTO auth_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'verify_email',$2,now()+interval '15 minutes')`, [u.rows[0].id, hashToken(code)]);
      await client.query('COMMIT');
      const mail = await sendSecurityEmail({ to: email, subject: 'Potvrdite TeloPak Flux nalog', message: `Vaš sigurnosni kod je: ${code}\nKod važi 15 minuta. Ako niste vi pokrenuli registraciju, zanemarite poruku.` });
      res.status(201).json({ ok: true, email, delivered: mail.delivered, deliveryNote: mail.delivered ? null : mail.reason });
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  } catch (e) { console.error(e); res.status(500).json({ error: 'Registracija trenutno nije dostupna.' }); }
});
app.post('/api/auth/verify-email', strictLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email), code = String(req.body?.code || '');
    const u = await pool.query('SELECT * FROM app_users WHERE email=$1', [email]);
    if (!u.rows[0]) return res.status(400).json({ error: 'Kod nije ispravan ili je istekao.' });
    const t = await pool.query(`SELECT * FROM auth_tokens WHERE user_id=$1 AND purpose='verify_email' AND token_hash=$2 AND used_at IS NULL AND expires_at>now() AND attempts<5 ORDER BY id DESC LIMIT 1`, [u.rows[0].id, hashToken(code)]);
    if (!t.rows[0]) return res.status(400).json({ error: 'Kod nije ispravan ili je istekao.' });
    await pool.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [t.rows[0].id]);
    await pool.query('UPDATE app_users SET email_verified=true WHERE id=$1', [u.rows[0].id]);
    await createSession(u.rows[0].id, req, res, false);
    res.json({ user: publicUser({ ...u.rows[0], email_verified: true }) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Potvrda nije uspjela.' }); }
});
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email), password = String(req.body?.password || '');
    const r = await pool.query('SELECT * FROM app_users WHERE email=$1', [email]);
    const user = r.rows[0];
    if (!user) { await verifyPassword(password, '$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW'); return res.status(401).json({ error: 'Email ili lozinka nisu ispravni.' }); }
    if (user.locked_until && new Date(user.locked_until) > new Date()) return res.status(423).json({ error: 'Nalog je privremeno zaključan. Pokušajte kasnije.' });
    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      const attempts = (user.failed_attempts || 0) + 1;
      await pool.query(`UPDATE app_users SET failed_attempts=$1, locked_until=CASE WHEN $1>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$2`, [attempts, user.id]);
      return res.status(401).json({ error: 'Email ili lozinka nisu ispravni.' });
    }
    if (user.status !== 'Aktivan') return res.status(403).json({ error: 'Nalog je deaktiviran.' });
    if(user.must_change_password&&(!user.temporary_password_expires_at||new Date(user.temporary_password_expires_at)<=new Date()))return res.status(403).json({error:'Privremena lozinka je istekla. Obratite se administratoru firme da ponovo pošalje pristup.',code:'TEMP_PASSWORD_EXPIRED'});
    if (!user.email_verified) return res.status(403).json({ error: 'Email adresa nije potvrđena.' });
    await pool.query('UPDATE app_users SET failed_attempts=0,locked_until=NULL WHERE id=$1', [user.id]);
    if (user.two_factor_enabled && user.two_factor_secret) { return res.json({ requiresOtp: true, otpMethod: 'totp', email: user.email, delivered: true }); }
    const code = generateCode();
    await pool.query(`UPDATE auth_tokens SET used_at=now() WHERE user_id=$1 AND purpose='login_otp' AND used_at IS NULL`, [user.id]);
    await pool.query(`INSERT INTO auth_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'login_otp',$2,now()+interval '10 minutes')`, [user.id, hashToken(code)]);
    const mail = await sendSecurityEmail({ to: user.email, subject: 'TeloPak Flux sigurnosni kod', message: `Vaš kod za prijavu je: ${code}\nKod važi 10 minuta. Nikome ga ne prosljeđujte.` });
    res.json({ requiresOtp: true, otpMethod: 'email', email: user.email, delivered: mail.delivered, deliveryNote: mail.delivered ? null : mail.reason });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Prijava trenutno nije dostupna.' }); }
});
app.post('/api/auth/login/verify', strictLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email), code = String(req.body?.code || '');
    const u = await pool.query('SELECT * FROM app_users WHERE email=$1 AND status=$2', [email, 'Aktivan']);
    if (!u.rows[0]) return res.status(401).json({ error: 'Kod nije ispravan ili je istekao.' });
    let verified = false;
    if (u.rows[0].two_factor_enabled && u.rows[0].two_factor_secret) {
      verified = authenticator.check(code, u.rows[0].two_factor_secret);
      if (!verified) { const hashes = Array.isArray(u.rows[0].two_factor_backup_hashes) ? u.rows[0].two_factor_backup_hashes : []; const idx = hashes.indexOf(hashToken(code.toUpperCase())); if (idx >= 0) { hashes.splice(idx, 1); await pool.query('UPDATE app_users SET two_factor_backup_hashes=$1 WHERE id=$2', [JSON.stringify(hashes), u.rows[0].id]); verified = true; } }
    } else {
      const t = await pool.query(`SELECT * FROM auth_tokens WHERE user_id=$1 AND purpose='login_otp' AND token_hash=$2 AND used_at IS NULL AND expires_at>now() AND attempts<5 ORDER BY id DESC LIMIT 1`, [u.rows[0].id, hashToken(code)]);
      if (t.rows[0]) { await pool.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [t.rows[0].id]); verified = true; }
    }
    if (!verified) return res.status(401).json({ error: 'Kod nije ispravan ili je istekao.' });
    await createSession(u.rows[0].id, req, res, !!req.body?.remember);
    res.json({ user: publicUser(u.rows[0]) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Potvrda prijave nije uspjela.' }); }
});
app.post('/api/auth/forgot-password', strictLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const u = await pool.query('SELECT * FROM app_users WHERE email=$1', [email]);
    if (u.rows[0]) {
      const code = generateCode();
      await pool.query(`UPDATE auth_tokens SET used_at=now() WHERE user_id=$1 AND purpose='password_reset' AND used_at IS NULL`, [u.rows[0].id]);
      await pool.query(`INSERT INTO auth_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'password_reset',$2,now()+interval '15 minutes')`, [u.rows[0].id, hashToken(code)]);
      await sendSecurityEmail({ to: email, subject: 'Resetovanje TeloPak Flux lozinke', message: `Kod za resetovanje lozinke je: ${code}\nKod važi 15 minuta.` });
    }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.json({ ok: true }); }
});
app.post('/api/auth/reset-password', strictLimiter, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email), code = String(req.body?.code || ''), password = String(req.body?.password || '');
    if (!passwordValid(password)) return res.status(400).json({ error: 'Lozinka mora imati 12 znakova, veliko i malo slovo, broj i specijalni znak.' });
    const u = await pool.query('SELECT * FROM app_users WHERE email=$1', [email]);
    if (!u.rows[0]) return res.status(400).json({ error: 'Kod nije ispravan ili je istekao.' });
    const t = await pool.query(`SELECT * FROM auth_tokens WHERE user_id=$1 AND purpose='password_reset' AND token_hash=$2 AND used_at IS NULL AND expires_at>now() ORDER BY id DESC LIMIT 1`, [u.rows[0].id, hashToken(code)]);
    if (!t.rows[0]) return res.status(400).json({ error: 'Kod nije ispravan ili je istekao.' });
    await pool.query('BEGIN');
    try {
      await pool.query('UPDATE app_users SET password_hash=$1,updated_at=now() WHERE id=$2', [await hashPassword(password), u.rows[0].id]);
      await pool.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [t.rows[0].id]);
      await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.rows[0].id]);
      await pool.query('COMMIT');
    } catch (e) { await pool.query('ROLLBACK'); throw e; }
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Resetovanje nije uspjelo.' }); }
});
app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));
app.post('/api/auth/logout', requireAuth, async (req, res) => { await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE id=$1', [req.sessionId]); clearSessionCookie(res); res.json({ ok: true }); });
app.get('/api/auth/sessions', requireAuth, async (req, res) => { const r = await pool.query('SELECT id,user_agent,ip_address,created_at,expires_at FROM auth_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC', [req.user.id]); res.json(r.rows.map(s => ({ ...s, current: s.id === req.sessionId }))); });
app.delete('/api/auth/sessions/:id', requireAuth, async (req, res) => { await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND id<>$3', [req.params.id, req.user.id, req.sessionId]); res.json({ ok: true }); });
app.post('/api/auth/sessions/revoke-others', requireAuth, async (req, res) => { await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL', [req.user.id, req.sessionId]); res.json({ ok: true }); });

app.put('/api/auth/profile', requireAuth, async (req, res) => {
  try {
    const workerOnly=req.user.role==='Radnik na terenu';
    const officeRole=req.user.role==='Kancelarija';
    const normalizePhone=v=>String(v||'').replace(/[^0-9+]/g,'').replace(/^00/,'+');
    if(officeRole&&req.body?.name!==undefined)return res.status(403).json({error:'Kancelarija ne može promijeniti ime i prezime. Za ispravku kontaktirajte administratora.'});
    if(workerOnly){
      const keys=Object.keys(req.body||{});
      if(keys.some(k=>k!=='phone'))return res.status(403).json({error:'Radnik može izmijeniti samo broj telefona.'});
      const phone=String(req.body?.phone||'').trim(),normalized=normalizePhone(phone),current=normalizePhone(req.user.phone);
      if(!/^\+?[0-9]{7,15}$/.test(normalized))return res.status(400).json({error:'Unesite važeći broj telefona.'});
      if(normalized===current)return res.status(409).json({error:'Broj telefona nije promijenjen.'});
      const client=await pool.connect();try{await client.query('BEGIN');const updated=await client.query('UPDATE app_users SET phone=$1,updated_at=now() WHERE id=$2 AND company_id=$3 RETURNING *',[phone.slice(0,40),req.user.id,req.user.company_id]);const recipients=await client.query(`SELECT id FROM app_users WHERE company_id=$1 AND status='Aktivan' AND role IN ('Administrator','Kancelarija')`,[req.user.company_id]);const message=`${req.user.name} je promijenio/la broj telefona.`;for(const u of recipients.rows)await client.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'profile','Promjena broja telefona',$3,'Korisnici',$4)`,[req.user.company_id,u.id,message,String(req.user.id)]);await client.query('COMMIT');return res.json({user:publicUser(updated.rows[0])})}catch(e){await client.query('ROLLBACK');throw e}finally{client.release()}
    }
    const sets = [], vals = []; let i = 1;
    if (req.body.name !== undefined) {
      if (!String(req.body.name).trim()) return res.status(400).json({ error: 'Ime i prezime su obavezni.' });
      sets.push('name=$' + (i++)); vals.push(String(req.body.name).trim().slice(0, 120));
    }
    if (req.body.phone !== undefined) { sets.push('phone=$' + (i++)); vals.push(String(req.body.phone || '').slice(0, 40)); }
    if (req.body.avatar_data !== undefined) {
      const v = req.body.avatar_data;
      const validAvatar = v == null || v === '' || (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(v) && v.length < 2000000);
      if (!validAvatar) return res.status(400).json({ error: 'Slika nije validna ili je prevelika (maksimalno 1 MB).' });
      sets.push('avatar_data=$' + (i++)); vals.push(v || null);
    }
    if (!sets.length) return res.status(400).json({ error: 'Nema izmjena za sačuvati.' });
    sets.push('updated_at=now()');
    vals.push(req.user.id);
    const r = await pool.query(`UPDATE app_users SET ${sets.join(',')} WHERE id=$${i} RETURNING *`, vals);
    res.json({ user: publicUser(r.rows[0]) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Ažuriranje profila nije uspjelo.' }); }
});
app.post('/api/auth/first-password',requireAuth,strictLimiter,async(req,res)=>{try{if(!req.user.must_change_password)return res.status(409).json({error:'Promjena privremene lozinke nije potrebna.'});if(!req.user.temporary_password_expires_at||new Date(req.user.temporary_password_expires_at)<=new Date())return res.status(403).json({error:'Privremena lozinka je istekla. Zatražite novi pristup od administratora firme.'});const password=String(req.body?.password||'');if(!passwordValid(password))return res.status(400).json({error:'Nova lozinka mora imati najmanje 12 znakova, veliko i malo slovo, broj i specijalni znak.'});await pool.query('UPDATE app_users SET password_hash=$1,must_change_password=false,temporary_password_expires_at=NULL,updated_at=now() WHERE id=$2',[await hashPassword(password),req.user.id]);await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL',[req.user.id,req.sessionId]);res.json({user:publicUser({...req.user,must_change_password:false})})}catch(e){console.error(e);res.status(500).json({error:'Nova lozinka nije sačuvana.'})}});
app.put('/api/auth/password', requireAuth, strictLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Popunite sva polja.' });
    if (!passwordValid(newPassword)) return res.status(400).json({ error: 'Nova lozinka mora imati najmanje 12 znakova, veliko i malo slovo, broj i specijalni znak.' });
    const u = await pool.query('SELECT * FROM app_users WHERE id=$1', [req.user.id]);
    const valid = await verifyPassword(currentPassword, u.rows[0].password_hash);
    if (!valid) return res.status(401).json({ error: 'Trenutna lozinka nije ispravna.' });
    await pool.query('UPDATE app_users SET password_hash=$1,updated_at=now() WHERE id=$2', [await hashPassword(newPassword), req.user.id]);
    await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND id<>$2', [req.user.id, req.sessionId]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Promjena lozinke nije uspjela.' }); }
});

// ---------- Postavke radnog prostora ----------
const workspaceDefaults = { company_name: '', tax_id: '', siret:'', tva_number:'', address: '', postal_code:'', city: '', country:'France', timezone:'Europe/Paris', phone: '', email: '', website: '', logo_data: null, legal_form:'',trade_name:'',registered_name:'',share_capital:'',owner_name:'',registration_number:'',siren:'',industry:'',team_size:'Samo ja',phone_prefix:'+33',department_code:'',department_name:'',location_verified:false, currency: 'EUR', tax_rate: null, invoice_prefix: 'R-', offer_prefix: 'PN-', payment_days: 7, document_note: '', notify_new_job: true, notify_status_change: true, notify_payment: true, notify_low_stock: true, notify_maintenance: true, email_notifications: true, session_timeout_minutes: 10080 };
async function ensureWorkspaceSettings(companyId) {
  const company = await pool.query('SELECT name FROM companies WHERE id=$1', [companyId]);
  await pool.query(`INSERT INTO company_settings(company_id,company_name) VALUES($1,$2) ON CONFLICT(company_id) DO NOTHING`, [companyId, company.rows[0]?.name || '']);
}
function requireWorkspaceAdmin(req,res,next){if(!['Administrator','Platform Owner'].includes(req.user?.role))return res.status(403).json({error:'Samo administrator može mijenjati postavke firme.'});next()}
async function workspaceAudit(req, action, metadata = {}) { await pool.query(`INSERT INTO company_audit_log(company_id,actor_user_id,action,metadata,ip_address) VALUES($1,$2,$3,$4,$5)`, [req.user.company_id, req.user.id, action, JSON.stringify(metadata), req.ip]); }
app.get('/api/settings/workspace', requireAuth, async (req, res) => { try { await ensureWorkspaceSettings(req.user.company_id); const r = await pool.query('SELECT * FROM company_settings WHERE company_id=$1', [req.user.company_id]); res.json({ ...workspaceDefaults, ...r.rows[0] }); } catch (e) { console.error(e); res.status(500).json({ error: 'Postavke nije moguće učitati.' }); } });
app.get('/api/assistant/context',requireAuth,async(req,res)=>{try{await ensureWorkspaceSettings(req.user.company_id);const r=await pool.query('SELECT timezone FROM company_settings WHERE company_id=$1',[req.user.company_id]);res.json({timezone:r.rows[0]?.timezone||'Europe/Paris',can_send_reminders:canSendReminder(req.user)})}catch(e){res.status(500).json({error:'Postavke pomoćnika nije moguće učitati.'})}});
const locationsLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, validate: false, message: { error: 'Previše upita za pretragu. Pokušajte ponovo za trenutak.' } });
const externalFetch=(url,ms=6000)=>fetch(url,{signal:AbortSignal.timeout(ms)});
app.get('/api/locations/departments',locationsLimiter,async(req,res)=>{try{const r=await externalFetch('https://geo.api.gouv.fr/departements?fields=nom,code');if(!r.ok)throw new Error();const rows=await r.json();res.json(rows.map(x=>({code:String(x.code),name:x.nom})).sort((a,b)=>a.code.localeCompare(b.code,undefined,{numeric:true})))}catch(e){console.error('[locations/departments]',e?.message||e);res.status(503).json({error:'Službena lista departmana trenutno nije dostupna.',manual_allowed:true})}});
app.get('/api/locations/search',locationsLimiter,async(req,res)=>{try{const country=String(req.query.country||''),q=String(req.query.q||'').trim(),department=String(req.query.department||'');if(q.length<2)return res.json([]);let rows=[];if(country==='France'){const params=new URLSearchParams({fields:'nom,code,codesPostaux,codeDepartement',format:'json',geometry:'centre'});if(/^\d/.test(q))params.set('codePostal',q);else params.set('nom',q);if(department)params.set('codeDepartement',department);const r=await externalFetch(`https://geo.api.gouv.fr/communes?${params}`);if(!r.ok)throw new Error(`geo.api.gouv.fr HTTP ${r.status}`);const data=await r.json();rows=data.flatMap(x=>(x.codesPostaux||[]).filter(p=>!/^\d/.test(q)||p.startsWith(q)).map(postal=>({city:x.nom,postal_code:String(postal),department_code:String(x.codeDepartement||''),source:'API Découpage administratif / La Poste'})))}else{const code=country==='Belgium'?'be':'lu';const r=await externalFetch(`https://api.zippopotam.us/${code}/${encodeURIComponent(q)}`);if(r.ok){const d=await r.json();rows=(d.places||[]).map(x=>({city:x['place name'],postal_code:String(d['post code']||q),department_code:'',source:country==='Belgium'?'bpost':'CACLR'}))}else if(/^\d/.test(q))rows=[];else throw new Error(`zippopotam HTTP ${r.status}`)}res.json(rows.slice(0,50))}catch(e){console.error('[locations/search]',req.query,e?.message||e);res.status(503).json({error:'Službena pretraga mjesta trenutno nije dostupna. Podatke možete unijeti ručno.',manual_allowed:true})}});
app.put('/api/settings/company', requireAuth, requireWorkspaceAdmin, async (req, res) => { try {
  await ensureWorkspaceSettings(req.user.company_id); const b = req.body || {}; const logo = b.logo_data;
  if (logo !== undefined && logo !== null && logo !== '' && (!/^data:image\/(png|jpeg|webp);base64,/.test(logo) || logo.length > 2800000)) return res.status(400).json({ error: 'Logo nije validan ili je veći od 2 MB.' });
  const siret=String(b.siret||'').replace(/\s/g,'');if(siret&&!/^\d{14}$/.test(siret))return res.status(400).json({error:'SIRET mora sadržavati tačno 14 cifara.'});
  const country=['France','Luxembourg','Belgium'].includes(b.country)?b.country:'';if(!country)return res.status(400).json({error:'Država sjedišta je obavezna.',field:'country'});let registration=String(b.registration_number||b.siret||'').replace(/\s/g,'').toUpperCase(),siren='';if(country==='France'){if(!/^\d{14}$/.test(registration))return res.status(400).json({error:'SIRET mora sadržavati tačno 14 cifara.',field:'registration_number'});siren=registration.slice(0,9)}else if(country==='Luxembourg'){if(!/^B\d{6,8}$/.test(registration))return res.status(400).json({error:'Luksemburški RCS broj mora biti u formatu B123456.',field:'registration_number'})}else if(!/^0?\d{9,10}$/.test(registration.replace(/[.\-]/g,'')))return res.status(400).json({error:'Belgijski broj preduzeća mora sadržavati 10 cifara.',field:'registration_number'});const legal=String(b.legal_form||'').trim();if(!legal)return res.status(400).json({error:'Pravna forma je obavezna.',field:'legal_form'});const r = await pool.query(`UPDATE company_settings SET company_name=$1,tax_id=$2,siret=$3,tva_number=$4,address=$5,postal_code=$6,city=$7,country=$8,phone=$9,email=$10,website=$11,logo_data=$12,legal_form=$13,trade_name=$14,registered_name=$15,share_capital=$16,owner_name=$17,registration_number=$18,siren=$19,industry=$20,team_size=$21,phone_prefix=$22,department_code=$23,department_name=$24,location_verified=$25,updated_at=now() WHERE company_id=$26 RETURNING *`, [String(b.company_name || '').trim(), String(b.tva_number||'').trim(),country==='France'?registration:'',String(b.tva_number||'').trim(), String(b.address || '').trim(),String(b.postal_code||'').trim(), String(b.city || '').trim(),country,String(b.phone || '').trim(), normalizeEmail(b.email), String(b.website || '').trim(), logo || null,legal,String(b.trade_name||'').trim(),String(b.registered_name||'').trim(),b.share_capital===''||b.share_capital==null?null:Number(b.share_capital),String(b.owner_name||'').trim(),registration,siren,String(b.industry||'').trim(),String(b.team_size||'Samo ja'),String(b.phone_prefix||''),String(b.department_code||''),String(b.department_name||''),!!b.location_verified,req.user.company_id]);
  if (r.rows[0].company_name) await pool.query(`UPDATE companies SET name=$1,address=$2,postal_code=$3,city=$4,country='France',siret=$5,tva_number=$6,company_phone=$7 WHERE id=$8`, [r.rows[0].company_name,r.rows[0].address,r.rows[0].postal_code,r.rows[0].city,r.rows[0].siret,r.rows[0].tva_number,r.rows[0].phone,req.user.company_id]); await workspaceAudit(req, 'company.settings.update', { fields: ['company_name','siret','tva_number','address','postal_code','city','country','phone','email','website','logo_data'] }); res.json(r.rows[0]);
} catch (e) { console.error(e); res.status(500).json({ error: 'Podaci firme nisu sačuvani.' }); } });
app.put('/api/settings/documents', requireAuth, requireWorkspaceAdmin, async (req, res) => { try { await ensureWorkspaceSettings(req.user.company_id); const b = req.body || {}; const r = await pool.query(`UPDATE company_settings SET currency=$1,tax_rate=$2,invoice_prefix=$3,offer_prefix=$4,payment_days=$5,document_note=$6,updated_at=now() WHERE company_id=$7 RETURNING *`, [String(b.currency || 'EUR').slice(0, 5), b.tax_rate==null||b.tax_rate===''?null:Math.max(0,Number(b.tax_rate)), String(b.invoice_prefix || 'R-').slice(0, 15), String(b.offer_prefix || 'PN-').slice(0, 15), Math.max(0, Number(b.payment_days) || 0), String(b.document_note || '').slice(0, 1000), req.user.company_id]); await workspaceAudit(req, 'document.settings.update', b); res.json(r.rows[0]); } catch (e) { console.error(e); res.status(500).json({ error: 'Postavke dokumenata nisu sačuvane.' }); } });
app.put('/api/settings/notifications', requireAuth, requireWorkspaceAdmin, async (req, res) => { try { await ensureWorkspaceSettings(req.user.company_id); const b = req.body || {}; const keys = ['notify_new_job', 'notify_status_change', 'notify_payment', 'notify_low_stock', 'notify_maintenance', 'email_notifications']; const vals = keys.map(k => b[k] !== false); const r = await pool.query(`UPDATE company_settings SET notify_new_job=$1,notify_status_change=$2,notify_payment=$3,notify_low_stock=$4,notify_maintenance=$5,email_notifications=$6,updated_at=now() WHERE company_id=$7 RETURNING *`, [...vals, req.user.company_id]); await workspaceAudit(req, 'notification.settings.update', b); res.json(r.rows[0]); } catch (e) { console.error(e); res.status(500).json({ error: 'Postavke obavijesti nisu sačuvane.' }); } });
app.post('/api/settings/notifications/test', requireAuth, requireWorkspaceAdmin, strictLimiter, async (req, res) => { const result = await sendSecurityEmail({ to: req.user.email, subject: 'Testna TeloPak Flux obavijest', message: 'Ovo je testna obavijest iz postavki vašeg radnog prostora.' }); await workspaceAudit(req, 'notification.test', { delivered: result.delivered }); res.status(result.delivered ? 200 : 503).json(result.delivered ? { ok: true } : { error: result.reason || 'Testni email nije poslan.' }); });
app.put('/api/settings/security', requireAuth, requireWorkspaceAdmin, async (req, res) => { try { await ensureWorkspaceSettings(req.user.company_id); const minutes = Math.min(43200, Math.max(15, Number(req.body?.session_timeout_minutes) || 10080)); const r = await pool.query('UPDATE company_settings SET session_timeout_minutes=$1,updated_at=now() WHERE company_id=$2 RETURNING *', [minutes, req.user.company_id]); await workspaceAudit(req, 'security.settings.update', { session_timeout_minutes: minutes }); res.json(r.rows[0]); } catch (e) { res.status(500).json({ error: 'Sigurnosne postavke nisu sačuvane.' }); } });
app.get('/api/dashboard/home',requireAuth,async(req,res)=>{try{await ensureWorkspaceSettings(req.user.company_id);const cid=req.user.company_id,days=Math.min(30,Math.max(7,Number(req.query.days)||7));const tz=(await pool.query('SELECT timezone FROM company_settings WHERE company_id=$1',[cid])).rows[0]?.timezone||'Europe/Paris';const [payments,previousPayments,periodPayments,jobs,offers,invoices,todayJobs,maintenance]=await Promise.all([
 pool.query(`SELECT p.id,p.invoice_id,p.amount,p.paid_at FROM invoice_payments p WHERE p.company_id=$1 AND p.paid_at >= date_trunc('month',now() AT TIME ZONE $2) AT TIME ZONE $2 ORDER BY p.paid_at`,[cid,tz]),
 pool.query(`SELECT COALESCE(SUM(amount),0)::numeric total FROM invoice_payments WHERE company_id=$1 AND paid_at >= (date_trunc('month',now() AT TIME ZONE $2)-interval '1 month') AT TIME ZONE $2 AND paid_at < date_trunc('month',now() AT TIME ZONE $2) AT TIME ZONE $2`,[cid,tz]),
 pool.query(`SELECT amount,paid_at FROM invoice_payments WHERE company_id=$1 AND paid_at >= (((now() AT TIME ZONE $2)::date - ($3::int - 1)) AT TIME ZONE $2) AND paid_at < (((now() AT TIME ZONE $2)::date + 1) AT TIME ZONE $2)`,[cid,tz,days]),
 pool.query(`SELECT * FROM jobs WHERE company_id=$1 ORDER BY id DESC`,[cid]),pool.query(`SELECT * FROM offers WHERE company_id=$1 ORDER BY id DESC`,[cid]),pool.query(`SELECT * FROM invoices WHERE company_id=$1 ORDER BY id DESC`,[cid]),
 pool.query(`SELECT * FROM jobs WHERE company_id=$1 AND to_date(nullif(regexp_replace(date,'[^0-9.]','','g'),''),'DD.MM.YYYY')=(now() AT TIME ZONE $2)::date ORDER BY nullif(time,'')::time NULLS LAST,id`,[cid,tz]),
 pool.query(`SELECT * FROM maintenance WHERE company_id=$1 ORDER BY id DESC`,[cid])]);
 const money=v=>{const raw=String(v||'').replace(/[^0-9,.-]/g,'');const n=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);return Number.isFinite(n)?n:0};const dateOnly=s=>{const m=String(s||'').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?new Date(Date.UTC(+m[3],+m[2]-1,+m[1])):null};const todayKey=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const today=new Date(`${todayKey}T00:00:00Z`);
 const activeJobs=jobs.rows.filter(j=>j.status!=='Završeno'),waitingOffers=offers.rows.filter(o=>o.status==='Poslata');const enriched=invoices.rows.map(i=>{const total=money(i.total||i.amount),legacyPaid=money(i.paid),ledgerPaid=payments.rows.filter(p=>String(p.invoice_id)===String(i.id)).reduce((s,p)=>s+Number(p.amount),0),paid=Math.max(legacyPaid,ledgerPaid),remaining=Math.max(0,total-paid),due=dateOnly(i.due),overdue=remaining>0&&!['Nacrt','Plaćen'].includes(i.status)&&due&&due<today;return {...i,total_value:total,paid_value:paid,remaining,overdue}});const issued=enriched.filter(i=>i.status!=='Nacrt');const outstanding=issued.reduce((s,i)=>s+i.remaining,0),overdueAmount=issued.filter(i=>i.overdue).reduce((s,i)=>s+i.remaining,0);
 const chart=[];for(let i=days-1;i>=0;i--){const d=new Date(today);d.setUTCDate(d.getUTCDate()-i);const key=d.toISOString().slice(0,10);chart.push({date:key,amount:periodPayments.rows.filter(p=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(p.paid_at))===key).reduce((s,p)=>s+Number(p.amount),0)})}const chartTotal=chart.reduce((s,x)=>s+x.amount,0),monthPaid=payments.rows.reduce((s,x)=>s+Number(x.amount),0),prevPaid=Number(previousPayments.rows[0].total||0);
 const alerts=[];for(const i of enriched.filter(x=>x.overdue))alerts.push({type:'invoice',id:i.id,title:`Račun ${i.no||''} kasni`,sub:`${i.client} · ${i.remaining.toFixed(2)} €`,page:'Računi'});for(const o of waitingOffers){const valid=dateOnly(o.valid);if(valid&&valid<=new Date(today.getTime()+7*86400000))alerts.push({type:'offer',id:o.id,title:'Ponuda uskoro ističe',sub:`${o.client} · ${o.no||''}`,page:'Ponude'})}for(const m of maintenance.rows){const next=dateOnly(m.next);if(next&&next>=today&&next<=new Date(today.getTime()+7*86400000))alerts.push({type:'maintenance',id:m.id,title:'Održavanje uskoro dospijeva',sub:`${m.client} · ${m.asset||''}`,page:'Održavanje'})}
 res.json({timezone:tz,period_days:days,payment_tracking_available:true,cards:{month_paid:monthPaid,previous_month_paid:prevPaid,active_jobs:activeJobs.length,waiting_offers:waitingOffers.length,open_offers:offers.rows.filter(o=>!['Prihvaćena','Odbijena','Istekla'].includes(o.status)).length,outstanding,overdue_amount:overdueAmount},chart,chart_total:chartTotal,today_jobs:todayJobs.rows,alerts,latest_invoices:issued.slice(0,5)})
}catch(e){console.error(e);res.status(500).json({error:'Početni pregled trenutno nije moguće učitati.'})}});
app.get('/api/invoices/:id/payments',requireAuth,async(req,res)=>{try{const r=await pool.query(`SELECT p.* FROM invoice_payments p JOIN invoices i ON i.id=p.invoice_id WHERE p.invoice_id=$1 AND p.company_id=$2 AND i.company_id=$2 ORDER BY paid_at DESC`,[req.params.id,req.user.company_id]);res.json(r.rows)}catch(e){res.status(500).json({error:'Uplate nije moguće učitati.'})}});
app.post('/api/invoices/:id/payments',requireAuth,async(req,res)=>{try{const amount=Number(req.body?.amount),paidAt=req.body?.paid_at?new Date(req.body.paid_at):new Date();if(!(amount>0)||isNaN(paidAt))return res.status(400).json({error:'Unesite ispravan iznos i datum uplate.'});const inv=await pool.query('SELECT id FROM invoices WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!inv.rows[0])return res.status(404).json({error:'Račun nije pronađen.'});const r=await pool.query(`INSERT INTO invoice_payments(company_id,invoice_id,amount,paid_at,note,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[req.user.company_id,req.params.id,amount,paidAt,String(req.body?.note||''),req.user.id]);res.status(201).json(r.rows[0])}catch(e){console.error(e);res.status(500).json({error:'Uplata nije evidentirana.'})}});

function reportDateRange(period,fromRaw,toRaw){const now=new Date(),utc=(y,m,d)=>new Date(Date.UTC(y,m,d)),startMonth=utc(now.getUTCFullYear(),now.getUTCMonth(),1);if(period==='previous_month'){const from=utc(now.getUTCFullYear(),now.getUTCMonth()-1,1),to=utc(now.getUTCFullYear(),now.getUTCMonth(),0);return{from,to}}if(period==='year')return{from:utc(now.getUTCFullYear(),0,1),to:utc(now.getUTCFullYear(),11,31)};if(period==='all')return{from:null,to:null};if(period==='custom'){const parse=v=>{const m=String(v||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?utc(+m[3],+m[2]-1,+m[1]):null},from=parse(fromRaw),to=parse(toRaw);if(!from||!to||from>to)throw new Error('Prilagođeni period nije ispravan. Koristite DD.MM.YYYY.');return{from,to}}return{from:startMonth,to:utc(now.getUTCFullYear(),now.getUTCMonth()+1,0)}}
const reportIso=d=>d?d.toISOString().slice(0,10):null;
function pdfMoney(value){const n=Number(value)||0,sign=n<0?'-':'',abs=Math.abs(n),fixed=abs.toFixed(2),[intPart,decPart]=fixed.split('.'),grouped=intPart.replace(/\B(?=(\d{3})+(?!\d))/g,'.');return `${sign}${grouped},${decPart} €`}
const reportLabel=(period,from,to)=>period==='month'?'Ovaj mjesec':period==='previous_month'?'Prošli mjesec':period==='year'?'Ova godina':period==='all'?'Sve vrijeme':`${from.toLocaleDateString('bs-BA',{timeZone:'UTC'})} – ${to.toLocaleDateString('bs-BA',{timeZone:'UTC'})}`;
async function buildReport(user,query){const cid=user.company_id,period=['month','previous_month','year','all','custom'].includes(query.period)?query.period:'month',worker=String(query.worker||'all'),{from,to}=reportDateRange(period,query.from,query.to),fromIso=reportIso(from),toIso=reportIso(to),params=[cid,fromIso,toIso,worker];const [settings,workers,jobs,payments,offers,openJobs]=await Promise.all([
 pool.query(`SELECT company_name FROM company_settings WHERE company_id=$1`,[cid]),pool.query(`SELECT id,name FROM app_users WHERE company_id=$1 AND status='Aktivan' AND role<>'Platform Owner' ORDER BY name`,[cid]),
 pool.query(`SELECT j.* FROM jobs j WHERE j.company_id=$1 AND j.status='Završeno' AND ($2::date IS NULL OR COALESCE(j.completed_at::date,to_date(nullif(regexp_replace(j.date,'[^0-9.]','','g'),''),'DD.MM.YYYY')) >= $2::date) AND ($3::date IS NULL OR COALESCE(j.completed_at::date,to_date(nullif(regexp_replace(j.date,'[^0-9.]','','g'),''),'DD.MM.YYYY')) <= $3::date) AND ($4='all' OR j.worker=$4) ORDER BY COALESCE(j.completed_at,to_timestamp(nullif(regexp_replace(j.date,'[^0-9.]','','g'),''),'DD.MM.YYYY'))`,params),
 pool.query(`SELECT p.id,p.amount,p.paid_at,i.no,i.client FROM invoice_payments p JOIN invoices i ON i.id=p.invoice_id AND i.company_id=p.company_id WHERE p.company_id=$1 AND ($2::date IS NULL OR p.paid_at::date >= $2::date) AND ($3::date IS NULL OR p.paid_at::date <= $3::date) AND ($4='all' OR EXISTS(SELECT 1 FROM jobs j WHERE j.company_id=p.company_id AND j.client=i.client AND j.worker=$4)) ORDER BY p.paid_at`,params),
 pool.query(`SELECT o.* FROM offers o WHERE o.company_id=$1 AND o.sent_at IS NOT NULL AND ($2::date IS NULL OR o.sent_at::date >= $2::date) AND ($3::date IS NULL OR o.sent_at::date <= $3::date) AND ($4='all' OR EXISTS(SELECT 1 FROM jobs j WHERE j.company_id=o.company_id AND j.client=o.client AND j.worker=$4)) ORDER BY o.sent_at`,params),
 pool.query(`SELECT COUNT(*)::int count FROM jobs WHERE company_id=$1 AND status<>'Završeno' AND ($2='all' OR worker=$2)`,[cid,worker])]);
 const sent=offers.rows.length,accepted=offers.rows.filter(x=>x.status==='Prihvaćena').length,totalPaid=payments.rows.reduce((s,x)=>s+Number(x.amount),0),byWorker=new Map();for(const j of jobs.rows){const key=j.worker||'Nije dodijeljen',x=byWorker.get(key)||{name:key,completed:0};x.completed++;byWorker.set(key,x)}const performance=[...byWorker.values()];
 const serviceMap=new Map();for(const j of jobs.rows){const amt=parseMoneyValue(j.amount);if(!(amt>0))continue;const key=j.service||'Bez naziva',x=serviceMap.get(key)||{name:key,count:0,revenue:0};x.count++;x.revenue+=amt;serviceMap.set(key,x)}const services=[...serviceMap.values()].sort((a,b)=>b.revenue-a.revenue).map(x=>({...x,average:x.revenue/x.count}));
 return{company:settings.rows[0]?.company_name||'Firma',period:{key:period,label:reportLabel(period,from,to),from:fromIso,to:toIso},worker:worker==='all'?{value:'all',label:'Svi radnici'}:{value:worker,label:worker},workers:workers.rows.map(x=>x.name),cards:{total_paid:totalPaid,completed_jobs:jobs.rows.length,current_open_jobs:openJobs.rows[0].count,sent_offers:sent,accepted_offers:accepted,acceptance_rate:sent?Math.round(accepted/sent*100):null},performance,services,jobs:jobs.rows.map(x=>({no:x.no,client:x.client,service:x.service,worker:x.worker,completed_at:x.completed_at||x.date,amount:x.amount})),payments:payments.rows,offers:offers.rows.map(x=>({no:x.no,client:x.client,status:x.status,sent_at:x.sent_at}))}}
app.get('/api/reports',requireAuth,async(req,res)=>{try{res.json(await buildReport(req.user,req.query))}catch(e){console.error(e);res.status(400).json({error:e.message||'Izvještaj nije moguće učitati.'})}});
app.get('/api/reports/pdf',requireAuth,async(req,res)=>{try{const data=await buildReport(req.user,req.query);res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition','attachment; filename="izvjestaj-poslovanja.pdf"');const doc=new PDFDocument({margin:45});doc.pipe(res);brandHeader(doc,'Izvještaj poslovanja');kv(doc,'Firma:',data.company);kv(doc,'Period:',data.period.label);kv(doc,'Radnik:',data.worker.label);doc.moveDown(.5);kv(doc,'Ukupno naplaćeno:',pdfMoney(data.cards.total_paid));kv(doc,'Završeni poslovi:',data.cards.completed_jobs);kv(doc,'Trenutno otvoreni poslovi:',data.cards.current_open_jobs);kv(doc,'Prihvaćene ponude:',data.cards.sent_offers?`${data.cards.accepted_offers} prihvaćene od ${data.cards.sent_offers} poslanih (${data.cards.acceptance_rate}%)`:'Nema poslanih ponuda u ovom periodu');doc.moveDown();doc.font('Helvetica-Bold').fontSize(12).text('Završeni poslovi');doc.moveDown(.4);if(!data.jobs.length)doc.font('Helvetica').fontSize(10).text('Nema poslova za odabrani period i radnika.');else for(const j of data.jobs)doc.font('Helvetica').fontSize(9).text(`${j.no||'—'} | ${j.client||'—'} | ${j.service||'—'} | ${j.worker||'—'} | ${String(j.completed_at||'').slice(0,10)}`);doc.moveDown();doc.font('Helvetica-Bold').fontSize(12).text('Vrijednost završenih poslova po usluzi');doc.moveDown(.4);if(!data.services.length)doc.font('Helvetica').fontSize(10).text('Nema završenih poslova s evidentiranim iznosom za ovaj izbor.');else for(const s of data.services)doc.font('Helvetica').fontSize(9).text(`${s.name} | ${s.count} posla | ${pdfMoney(s.revenue)} | prosjek ${pdfMoney(s.average)}`);doc.moveDown();doc.font('Helvetica-Bold').fontSize(12).text('Evidentirane uplate');doc.moveDown(.4);if(!data.payments.length)doc.font('Helvetica').fontSize(10).text('Nema evidentiranih uplata u periodu.');else for(const p of data.payments)doc.font('Helvetica').fontSize(9).text(`${new Date(p.paid_at).toLocaleDateString('bs-BA')} | ${p.no||'—'} | ${p.client||'—'} | ${pdfMoney(Number(p.amount))}`);doc.end()}catch(e){console.error(e);res.status(400).json({error:e.message||'PDF nije moguće generisati.'})}});

app.get('/api/office/home',requireAuth,async(req,res)=>{try{if(!['Kancelarija','Administrator'].includes(req.user.role))return res.status(403).json({error:'Nemate pristup kancelarijskom pregledu.'});const cid=req.user.company_id,settings=await pool.query(`SELECT company_name,timezone FROM company_settings WHERE company_id=$1`,[cid]),timezone=settings.rows[0]?.timezone||'Europe/Paris',parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value])),today=`${parts.year}-${parts.month}-${parts.day}`,params=[cid,today];const [jobs,unassigned,offers,invoices,maintenance,workers,scheduleRequests,olderActive]=await Promise.all([
 pool.query(`SELECT * FROM jobs WHERE company_id=$1 AND status<>'Otkazano' AND to_date(nullif(regexp_replace(date,'[^0-9.]','','g'),''),'DD.MM.YYYY')=$2::date ORDER BY COALESCE(NULLIF(time,''),'23:59')`,params),
 pool.query(`SELECT COUNT(*)::int count FROM jobs WHERE company_id=$1 AND status NOT IN ('Završeno','Otkazano') AND COALESCE(NULLIF(TRIM(worker),''),'')=''`,[cid]),
 pool.query(`SELECT * FROM offers WHERE company_id=$1 AND status='Poslata' AND sent_at IS NOT NULL AND to_date(nullif(regexp_replace(valid,'[^0-9.]','','g'),''),'DD.MM.YYYY') >= $2::date ORDER BY to_date(nullif(regexp_replace(valid,'[^0-9.]','','g'),''),'DD.MM.YYYY')`,params),
 pool.query(`SELECT i.*,COALESCE((SELECT SUM(p.amount) FROM invoice_payments p WHERE p.invoice_id=i.id),0) paid_total FROM invoices i WHERE i.company_id=$1 AND i.status NOT IN ('Nacrt','Stornirano') AND to_date(nullif(regexp_replace(i.due,'[^0-9.]','','g'),''),'DD.MM.YYYY') < $2::date AND parse_money_value(i.amount)>COALESCE((SELECT SUM(p.amount) FROM invoice_payments p WHERE p.invoice_id=i.id),0) ORDER BY to_date(nullif(regexp_replace(i.due,'[^0-9.]','','g'),''),'DD.MM.YYYY')`,params).catch(async()=>pool.query(`SELECT i.*,COALESCE((SELECT SUM(p.amount) FROM invoice_payments p WHERE p.invoice_id=i.id),0) paid_total FROM invoices i WHERE i.company_id=$1 AND to_date(nullif(regexp_replace(i.due,'[^0-9.]','','g'),''),'DD.MM.YYYY') < $2::date AND i.status<>'Plaćen'`,params)),
 pool.query(`SELECT * FROM maintenance WHERE company_id=$1 AND status NOT IN ('Neaktivan','Otkazan') AND to_date(nullif(regexp_replace(next,'[^0-9.]','','g'),''),'DD.MM.YYYY') < $2::date ORDER BY to_date(nullif(regexp_replace(next,'[^0-9.]','','g'),''),'DD.MM.YYYY')`,params),
 pool.query(`SELECT id,name FROM app_users WHERE company_id=$1 AND status='Aktivan' AND role='Radnik na terenu' ORDER BY name`,[cid]),
 pool.query(`SELECT scr.id,scr.job_id,scr.reason,scr.proposed_date,scr.proposed_time,j.no,j.client FROM schedule_change_requests scr JOIN jobs j ON j.id=scr.job_id AND j.company_id=scr.company_id WHERE scr.company_id=$1 AND scr.status='Otvoren' ORDER BY scr.created_at`,[cid]),
 pool.query(`SELECT * FROM jobs WHERE company_id=$1 AND status='U toku' AND to_date(nullif(regexp_replace(date,'[^0-9.]','','g'),''),'DD.MM.YYYY')<$2::date ORDER BY to_date(nullif(regexp_replace(date,'[^0-9.]','','g'),''),'DD.MM.YYYY'),NULLIF(time,'')::time NULLS LAST`,params)]);
 const todayJobs=jobs.rows.map(j=>({id:j.id,time:j.time,client:j.client,service:j.service,worker:j.worker,location:j.service_address||j.city||'Lokacija nije unesena',status:j.status})),tasks=[];for(const r of scheduleRequests.rows)tasks.push({type:'schedule_request',id:r.id,job_id:r.job_id,client:r.client,title:`${r.no||'Posao'} · zahtjev za promjenu termina`,reason:[r.reason,r.proposed_date||'',r.proposed_time||''].filter(Boolean).join(' · '),action:'Otvori zahtjev',page:'Raspored'});for(const j of olderActive.rows)tasks.push({type:'old_job',id:j.id,client:j.client,title:`${j.no||'Posao'} · ${j.service||''}`,reason:`U toku od ${String(j.date||'').replace(/\.$/,'')} u ${j.time||'—'}`,action:'Otvori posao',page:'Poslovi'});for(const j of todayJobs.filter(x=>!x.worker))tasks.push({type:'job',id:j.id,client:j.client,title:`${j.service||'Posao'} danas u ${j.time||'—'}`,reason:'Nije dodijeljen radnik',action:'Dodijeli radnika',page:'Poslovi'});for(const m of maintenance.rows){const due=toDateValue(m.next),days=due?Math.max(1,Math.floor((new Date(`${today}T12:00:00Z`)-due)/86400000)):1;tasks.push({type:'maintenance',id:m.id,client:m.client,title:m.service||'Servis',reason:`Servis kasni ${days} dana`,action:'Otvori servisni plan',page:'Održavanje'})}for(const o of offers.rows.filter(x=>String(x.valid||'').replace(/\.$/,'')===new Date(`${today}T12:00:00Z`).toLocaleDateString('bs-BA').replace(/\s/g,'')))tasks.push({type:'offer',id:o.id,client:o.client,title:o.no,reason:'Ponuda ističe danas',action:'Otvori ponudu',page:'Ponude'});for(const i of invoices.rows){const due=toDateValue(i.due),days=due?Math.max(1,Math.floor((new Date(`${today}T12:00:00Z`)-due)/86400000)):1;tasks.push({type:'invoice',id:i.id,client:i.client,title:i.no,reason:`Račun kasni ${days} dana`,action:'Otvori račun',page:'Računi'})}res.json({timezone,company:settings.rows[0]?.company_name||'',today,cards:{today_jobs:todayJobs.length,unassigned_jobs:unassigned.rows[0].count,waiting_offers:offers.rows.length,overdue_invoices:invoices.rows.length},today_jobs:todayJobs,tasks,workers:workers.rows})}catch(e){console.error(e);res.status(500).json({error:'Kancelarijski pregled trenutno nije moguće učitati.'})}});

app.get('/api/dashboard', requireAuth, async (req, res) => { try {
  const cid = req.user.company_id;
  const [clients, jobs, offers, invoices, stock, maintenance] = await Promise.all([
    pool.query('SELECT COUNT(*)::int count FROM clients WHERE company_id=$1', [cid]),
    pool.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE status='Završeno')::int completed,COUNT(*) FILTER(WHERE status<>'Završeno')::int active FROM jobs WHERE company_id=$1`, [cid]),
    pool.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE status='Prihvaćena')::int accepted FROM offers WHERE company_id=$1`, [cid]),
    pool.query('SELECT paid FROM invoices WHERE company_id=$1', [cid]),
    pool.query(`SELECT COUNT(*)::int total,COUNT(*) FILTER(WHERE stock<=min)::int low FROM stock WHERE company_id=$1`, [cid]),
    pool.query('SELECT COUNT(*)::int total FROM maintenance WHERE company_id=$1', [cid])
  ]);
  const paid = invoices.rows.reduce((sum, row) => { const raw = String(row.paid || '').replace(/[^0-9,.-]/g, ''); const n = Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw); return sum + (Number.isFinite(n) ? n : 0); }, 0);
  res.json({ clients: clients.rows[0], jobs: jobs.rows[0], offers: offers.rows[0], invoices: { total: invoices.rowCount, paid }, stock: stock.rows[0], maintenance: maintenance.rows[0] });
} catch (e) { console.error(e); res.status(500).json({ error: 'Pregled nije moguće učitati.' }); } });
app.get('/api/settings/audit', requireAuth, async (req, res) => { try { const r = await pool.query(`SELECT a.id,a.action,a.metadata,a.ip_address,a.created_at,u.name actor FROM company_audit_log a LEFT JOIN app_users u ON u.id=a.actor_user_id WHERE a.company_id=$1 ORDER BY a.created_at DESC LIMIT 50`, [req.user.company_id]); res.json(r.rows); } catch (e) { res.status(500).json({ error: 'Dnevnik aktivnosti nije moguće učitati.' }); } });
app.post('/api/auth/2fa/setup', requireAuth, strictLimiter, async (req, res) => { try { const secret = authenticator.generateSecret(); const issuer = 'TeloPak Flux'; const uri = authenticator.keyuri(req.user.email, issuer, secret); const qr = await QRCode.toDataURL(uri); await pool.query(`DELETE FROM auth_tokens WHERE user_id=$1 AND purpose='2fa_setup'`, [req.user.id]); await pool.query(`INSERT INTO auth_tokens(user_id,purpose,token_hash,expires_at) VALUES($1,'2fa_setup',$2,now()+interval '10 minutes')`, [req.user.id, secret]); res.json({ secret, qr }); } catch (e) { console.error(e); res.status(500).json({ error: '2FA postavljanje nije uspjelo.' }); } });
app.post('/api/auth/2fa/enable', requireAuth, strictLimiter, async (req, res) => { try { const code = String(req.body?.code || '').replace(/\s/g, ''); const t = await pool.query(`SELECT * FROM auth_tokens WHERE user_id=$1 AND purpose='2fa_setup' AND used_at IS NULL AND expires_at>now() ORDER BY id DESC LIMIT 1`, [req.user.id]); if (!t.rows[0] || !authenticator.check(code, t.rows[0].token_hash)) return res.status(400).json({ error: 'Kod iz autentikator aplikacije nije ispravan.' }); const backup = Array.from({ length: 8 }, () => crypto.randomBytes(4).toString('hex').toUpperCase()); const hashes = backup.map(hashToken); await pool.query(`UPDATE app_users SET two_factor_enabled=true,two_factor_secret=$1,two_factor_backup_hashes=$2,updated_at=now() WHERE id=$3`, [t.rows[0].token_hash, JSON.stringify(hashes), req.user.id]); await pool.query('UPDATE auth_tokens SET used_at=now() WHERE id=$1', [t.rows[0].id]); await workspaceAudit(req, 'security.2fa.enabled'); res.json({ ok: true, backupCodes: backup }); } catch (e) { console.error(e); res.status(500).json({ error: '2FA nije aktivirana.' }); } });
app.post('/api/auth/2fa/disable', requireAuth, strictLimiter, async (req, res) => { try { const password = String(req.body?.password || ''); const u = await pool.query('SELECT password_hash FROM app_users WHERE id=$1', [req.user.id]); if (!await verifyPassword(password, u.rows[0].password_hash)) return res.status(401).json({ error: 'Lozinka nije ispravna.' }); await pool.query(`UPDATE app_users SET two_factor_enabled=false,two_factor_secret=NULL,two_factor_backup_hashes='[]'::jsonb,updated_at=now() WHERE id=$1`, [req.user.id]); await workspaceAudit(req, 'security.2fa.disabled'); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: '2FA nije isključena.' }); } });

// ---------- Korisnici firme (stvarni PostgreSQL podaci) ----------
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
function appLoginUrl(req){const base=String(process.env.APP_URL||'').replace(/\/$/,'');return base&&base.startsWith('https://')?base:`${req.protocol}://${req.get('host')}`}
function teamInviteMail({user,company,temporaryPassword,expiresAt,loginUrl}){const companyName=company.company_name||company.name||'Vaša firma',contact=company.email||company.phone||'',contactLine=contact?`Za pomoć oko naloga obratite se: ${contact}.`:'Za pomoć se obratite administratoru svoje firme.',logoUrl=`${loginUrl.replace(/\/$/,'')}/telopak-flux-logo.svg`,expiry=new Intl.DateTimeFormat('bs-BA',{timeZone:'Europe/Paris',dateStyle:'long',timeStyle:'short'}).format(expiresAt),text=`Pozdrav, ${user.name}!\n\nFirma ${companyName} kreirala vam je korisnički nalog na platformi TeloPakFlux.\n\nPutem svog naloga možete pristupati funkcijama i podacima dostupnim vašoj ulozi.\n\nVAŠI PODACI ZA PRIJAVU\nFirma: ${companyName}\nUloga: ${user.role}\nE-mail za prijavu: ${user.email}\nPrivremena lozinka: ${temporaryPassword}\n\nPrijavi se: ${loginUrl}\n\nPri prvoj prijavi postavit ćete svoju novu lozinku.\n\nPrivremena lozinka važi do ${expiry}. Ako istekne, obratite se administratoru svoje firme da vam ponovo pošalje pristup.\n\nAko dugme ne radi, otvorite ovaj link u pregledniku:\n${loginUrl}\n\n${contactLine}\n\nAko ne prepoznajete ovu firmu ili poziv nije namijenjen vama, nemojte koristiti pristupne podatke.\n\nSrdačan pozdrav,\n${companyName}\nputem platforme TeloPakFlux`;const e=escapeHtml;const html=`<!doctype html><html><body style="margin:0;background:#f2f6fa;font-family:Arial,sans-serif;color:#26384b"><div style="max-width:620px;margin:auto;padding:24px 12px"><div style="background:#102b4e;padding:22px;border-radius:12px 12px 0 0"><img src="${e(logoUrl)}" width="190" alt="TeloPakFlux" style="display:block;max-width:100%;height:auto"/><div style="display:none;color:white;font-size:22px;font-weight:bold">TeloPakFlux</div></div><div style="background:white;padding:28px;border:1px solid #dae4ed"><h2>Pozdrav, ${e(user.name)}!</h2><p>Firma <strong>${e(companyName)}</strong> kreirala vam je korisnički nalog na platformi <strong>TeloPakFlux</strong>.</p><p>Putem svog naloga možete pristupati funkcijama i podacima dostupnim vašoj ulozi.</p><div style="background:#f5f8fc;border:1px solid #dce6ef;border-radius:10px;padding:18px;margin:22px 0"><h3 style="margin-top:0">Vaši podaci za prijavu</h3><p><strong>Firma:</strong> ${e(companyName)}<br><strong>Uloga:</strong> ${e(user.role)}<br><strong>E-mail za prijavu:</strong> ${e(user.email)}<br><strong>Privremena lozinka:</strong> <code style="font-size:15px">${e(temporaryPassword)}</code></p></div><p style="text-align:center"><a href="${e(loginUrl)}" style="display:inline-block;background:#1769d2;color:white;text-decoration:none;padding:13px 28px;border-radius:8px;font-weight:bold">Prijavi se</a></p><p>Pri prvoj prijavi postavit ćete svoju novu lozinku.</p><p>Privremena lozinka važi do <strong>${e(expiry)}</strong>. Ako istekne, obratite se administratoru svoje firme da vam ponovo pošalje pristup.</p><p style="font-size:13px;color:#627589">Ako dugme ne radi, otvorite ovaj link u pregledniku:<br><a href="${e(loginUrl)}">${e(loginUrl)}</a></p><p>${e(contactLine)}</p><p style="font-size:13px;color:#7b8997">Ako ne prepoznajete ovu firmu ili poziv nije namijenjen vama, nemojte koristiti pristupne podatke.</p><p>Srdačan pozdrav,<br><strong>${e(companyName)}</strong><br>putem platforme TeloPakFlux</p></div></div></body></html>`;return{text,html}}
async function sendTeamAccessEmail(req,user,temporaryPassword,expiresAt){const r=await pool.query(`SELECT c.name,cs.company_name,cs.email,cs.phone FROM companies c LEFT JOIN company_settings cs ON cs.company_id=c.id WHERE c.id=$1`,[user.company_id]);if(!r.rows[0])throw new Error('Firma korisnika nije pronađena.');const mail=teamInviteMail({user,company:r.rows[0],temporaryPassword,expiresAt,loginUrl:appLoginUrl(req)});return sendSecurityEmail({to:user.email,subject:'TeloPakFlux privremena lozinka — promijenite je pri prvoj prijavi',message:mail.text,html:mail.html})}
function requireCompanyAdmin(req, res, next) {
  if (!['Administrator', 'Platform Owner'].includes(req.user?.role)) return res.status(403).json({ error: 'Samo administrator firme može upravljati korisnicima.' });
  next();
}
function requireTeamCreator(req,res,next){
  if(!['Administrator','Kancelarija','Platform Owner'].includes(req.user?.role))return res.status(403).json({error:'Nemate pravo dodavati korisnike.'});
  if(req.user.role==='Kancelarija'&&req.body?.role!==undefined&&req.body.role!=='Radnik na terenu')return res.status(403).json({error:'Kancelarija može dodati samo radnika na terenu.'});
  if(req.user.role==='Kancelarija')req.body={...(req.body||{}),role:'Radnik na terenu'};
  if(req.body?.company_id!==undefined&&Number(req.body.company_id)!==Number(req.user.company_id))return res.status(403).json({error:'Korisnika nije moguće dodati u drugu firmu.'});
  next();
}
const teamUserSelect = `id,name,email,phone,address,postal_code,city,role,status,email_verified,created_at,updated_at`;
app.get('/api/team', requireAuth, async (req, res) => { try { const office=req.user.role==='Kancelarija';const r = await pool.query(`SELECT ${teamUserSelect} FROM app_users WHERE company_id=$1 AND role<>'Platform Owner' AND ($2::boolean=false OR role='Radnik na terenu') ORDER BY created_at DESC`, [req.user.company_id,office]); res.json(r.rows); } catch (e) { console.error(e); res.status(500).json({ error: 'Korisnike firme nije moguće učitati.' }); } });
app.post('/api/team', requireAuth, requireTeamCreator, strictLimiter, async (req, res) => { try {
  const b = req.body || {}, name = String(b.name || '').trim(), email = normalizeEmail(b.email), role = ['Administrator', 'Kancelarija', 'Radnik na terenu'].includes(b.role) ? b.role : 'Radnik na terenu';
  if (!name) return res.status(400).json({ error: 'Ime i prezime su obavezni.' }); if (!email || !email.includes('@')) return res.status(400).json({ error: 'Unesite ispravnu email adresu.' });
  if ((await pool.query('SELECT 1 FROM app_users WHERE email=$1', [email])).rows[0]) return res.status(409).json({ error: 'Korisnik sa ovom email adresom već postoji.' });
  const temporaryPassword = `Tp!${crypto.randomBytes(9).toString('base64url')}7a`;
  const expiresAt=new Date(Date.now()+48*60*60*1000);const r = await pool.query(`INSERT INTO app_users(company_id,name,email,phone,address,postal_code,city,password_hash,role,status,email_verified,must_change_password,temporary_password_expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'Aktivan',true,true,$10) RETURNING ${teamUserSelect},company_id,must_change_password,temporary_password_expires_at`, [req.user.company_id, name, email, String(b.phone || '').slice(0, 40), String(b.address||'').slice(0,200), String(b.postal_code||'').slice(0,20), String(b.city||'').slice(0,120), await hashPassword(temporaryPassword), role,expiresAt]);
  await workspaceAudit(req, 'team.user.create', { user_id: r.rows[0].id, email, role });
  const mail=await sendTeamAccessEmail(req,r.rows[0],temporaryPassword,expiresAt);
  res.status(201).json({ ...r.rows[0], emailDelivered: !!mail.delivered, emailError:mail.delivered?null:mail.reason });
} catch (e) { if (e?.code === '23505') return res.status(409).json({ error: 'Email adresa je već u upotrebi.' }); console.error(e); res.status(500).json({ error: 'Korisnik nije kreiran.' }); } });
app.put('/api/team/:id', requireAuth, requireCompanyAdmin, async (req, res) => { try {
  const current = await pool.query(`SELECT * FROM app_users WHERE id=$1 AND company_id=$2 AND role<>'Platform Owner'`, [req.params.id, req.user.company_id]); if (!current.rows[0]) return res.status(404).json({ error: 'Korisnik nije pronađen.' });
  const b = req.body || {}, name = String(b.name ?? current.rows[0].name).trim(), email = normalizeEmail(b.email ?? current.rows[0].email), role = ['Administrator', 'Kancelarija', 'Radnik na terenu'].includes(b.role) ? b.role : current.rows[0].role, status = ['Aktivan', 'Neaktivan'].includes(b.status) ? b.status : current.rows[0].status;
  if (!name || !email.includes('@')) return res.status(400).json({ error: 'Ime i ispravan email su obavezni.' });
  if (String(req.user.id) === String(req.params.id) && status !== 'Aktivan') return res.status(400).json({ error: 'Ne možete deaktivirati vlastiti nalog.' });
  const r = await pool.query(`UPDATE app_users SET name=$1,email=$2,phone=$3,address=$4,postal_code=$5,city=$6,role=$7,status=$8,updated_at=now() WHERE id=$9 AND company_id=$10 RETURNING ${teamUserSelect}`, [name, email, String((b.phone ?? current.rows[0].phone) || '').slice(0, 40), String((b.address ?? current.rows[0].address) || '').slice(0,200), String((b.postal_code ?? current.rows[0].postal_code) || '').slice(0,20), String((b.city ?? current.rows[0].city) || '').slice(0,120), role, status, req.params.id, req.user.company_id]);
  if (status === 'Neaktivan') await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [req.params.id]); await workspaceAudit(req, 'team.user.update', { user_id: req.params.id, role, status }); res.json(r.rows[0]);
} catch (e) { if (e?.code === '23505') return res.status(409).json({ error: 'Email adresa je već u upotrebi.' }); console.error(e); res.status(500).json({ error: 'Korisnik nije ažuriran.' }); } });
app.post('/api/team/:id/resend', requireAuth, requireCompanyAdmin, strictLimiter, async (req, res) => { try { const u = await pool.query(`SELECT id,name,email FROM app_users WHERE id=$1 AND company_id=$2 AND role<>'Platform Owner'`, [req.params.id, req.user.company_id]); if (!u.rows[0]) return res.status(404).json({ error: 'Korisnik nije pronađen.' }); const password = `Tp!${crypto.randomBytes(9).toString('base64url')}7a`,expiresAt=new Date(Date.now()+48*60*60*1000); const updated=await pool.query('UPDATE app_users SET password_hash=$1,failed_attempts=0,locked_until=NULL,must_change_password=true,temporary_password_expires_at=$2,updated_at=now() WHERE id=$3 RETURNING *', [await hashPassword(password),expiresAt,u.rows[0].id]); await pool.query('UPDATE auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [u.rows[0].id]); const mail = await sendTeamAccessEmail(req,updated.rows[0],password,expiresAt); await workspaceAudit(req, 'team.user.credentials.reset', { user_id: u.rows[0].id }); if (!mail.delivered) return res.status(503).json({ error: mail.reason || 'Email nije poslan.' }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: 'Novi pristupni podaci nisu poslani.' }); } });
app.delete('/api/team/:id', requireAuth, requireCompanyAdmin, async (req, res) => { try { if (String(req.user.id) === String(req.params.id)) return res.status(400).json({ error: 'Ne možete obrisati vlastiti nalog.' }); const r = await pool.query(`DELETE FROM app_users WHERE id=$1 AND company_id=$2 AND role<>'Platform Owner' RETURNING id`, [req.params.id, req.user.company_id]); if (!r.rows[0]) return res.status(404).json({ error: 'Korisnik nije pronađen.' }); await workspaceAudit(req, 'team.user.delete', { user_id: req.params.id }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: 'Korisnik nije obrisan.' }); } });

// ---------- Platform Owner konzola ----------
app.get('/api/owner/overview', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const [companies, users, sessions] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status='Aktivna')::int active, COUNT(*) FILTER (WHERE plan='Trial')::int trials, COALESCE(SUM(monthly_price) FILTER (WHERE status='Aktivna'),0)::numeric mrr FROM companies`),
      pool.query(`SELECT COUNT(*)::int total, COUNT(*) FILTER (WHERE status='Aktivan')::int active FROM app_users WHERE role<>'Platform Owner'`),
      pool.query(`SELECT COUNT(*)::int active FROM auth_sessions WHERE revoked_at IS NULL AND expires_at>now()`)
    ]);
    let emailStatus = 'Not configured'; if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) { try { const transporter = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }); await transporter.verify(); emailStatus = 'Operational'; } catch { emailStatus = 'Degraded'; } }
    res.json({ companies: companies.rows[0], users: users.rows[0], activeSessions: sessions.rows[0].active, system: { api: 'Operational', database: 'Operational', email: emailStatus } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Nije moguće učitati pregled platforme.' }); }
});
app.get('/api/owner/companies', requireAuth, requirePlatformOwner, async (req, res) => {
  try { const r = await pool.query(`SELECT c.*, COUNT(DISTINCT u.id)::int users, COUNT(DISTINCT j.id)::int jobs FROM companies c LEFT JOIN app_users u ON u.company_id=c.id AND u.role<>'Platform Owner' LEFT JOIN jobs j ON j.company_id=c.id GROUP BY c.id ORDER BY c.created_at DESC`); res.json(r.rows); } catch (e) { console.error(e); res.status(500).json({ error: 'Nije moguće učitati firme.' }); }
});
app.put('/api/owner/companies/:id', requireAuth, requirePlatformOwner, async (req, res) => {
  try { const { name, industry, status, plan, monthly_price, trial_ends_at } = req.body || {}; const r = await pool.query(`UPDATE companies SET name=COALESCE($1,name),industry=COALESCE($2,industry),status=COALESCE($3,status),plan=COALESCE($4,plan),monthly_price=COALESCE($5,monthly_price),trial_ends_at=COALESCE($6,trial_ends_at) WHERE id=$7 RETURNING *`, [name || null, industry === undefined ? null : industry, status || null, plan || null, monthly_price === undefined ? null : Number(monthly_price), trial_ends_at || null, req.params.id]); await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'company.update','company',$2,$3,$4)`, [req.user.id, String(req.params.id), JSON.stringify({ name, industry, status, plan, monthly_price, trial_ends_at }), req.ip]); res.json(r.rows[0]); } catch (e) { console.error(e); res.status(500).json({ error: 'Izmjena firme nije uspjela.' }); }
});
app.post('/api/owner/companies', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const { name, industry, plan, monthly_price, status } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Naziv firme je obavezan.' });
    const r = await pool.query(`INSERT INTO companies(name,industry,plan,monthly_price,status) VALUES($1,$2,$3,$4,$5) RETURNING *`, [String(name).trim(), industry || '', plan || 'Trial', Number(monthly_price) || 0, status || 'Aktivna']);
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'company.create','company',$2,$3,$4)`, [req.user.id, String(r.rows[0].id), JSON.stringify({ name }), req.ip]);
    res.status(201).json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Kreiranje firme nije uspjelo.' }); }
});
app.get('/api/owner/companies/:id', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const company = await pool.query('SELECT * FROM companies WHERE id=$1', [req.params.id]);
    if (!company.rows[0]) return res.status(404).json({ error: 'Firma nije pronađena.' });
    const [users, jobs, invoices, clients, offers] = await Promise.all([
      pool.query(`SELECT id,name,email,role,status,email_verified,created_at FROM app_users WHERE company_id=$1 ORDER BY created_at DESC`, [req.params.id]),
      pool.query(`SELECT COUNT(*)::int c FROM jobs WHERE company_id=$1`, [req.params.id]),
      pool.query(`SELECT COUNT(*)::int c FROM invoices WHERE company_id=$1`, [req.params.id]),
      pool.query(`SELECT COUNT(*)::int c FROM clients WHERE company_id=$1`, [req.params.id]),
      pool.query(`SELECT COUNT(*)::int c FROM offers WHERE company_id=$1`, [req.params.id])
    ]);
    res.json({ company: company.rows[0], users: users.rows, stats: { jobs: jobs.rows[0].c, invoices: invoices.rows[0].c, clients: clients.rows[0].c, offers: offers.rows[0].c } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Nije moguće učitati detalje firme.' }); }
});
app.delete('/api/owner/companies/:id', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const r = await pool.query('DELETE FROM companies WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Firma nije pronađena.' });
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'company.delete','company',$2,'{}',$3)`, [req.user.id, String(req.params.id), req.ip]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Brisanje firme nije uspjelo.' }); }
});
app.get('/api/owner/users', requireAuth, requirePlatformOwner, async (req, res) => { try { const r = await pool.query(`SELECT u.id,u.company_id,u.name,u.email,u.phone,u.role,u.status,u.email_verified,u.created_at,c.name company FROM app_users u LEFT JOIN companies c ON c.id=u.company_id ORDER BY u.created_at DESC LIMIT 250`); res.json(r.rows); } catch (e) { res.status(500).json({ error: 'Nije moguće učitati korisnike.' }); } });
app.post('/api/owner/users', requireAuth, requirePlatformOwner, strictLimiter, async (req, res) => {
  try {
    const b = req.body || {}, email = normalizeEmail(b.email), name = String(b.name || '').trim(), password = String(b.password || ''), companyId = Number(b.company_id);
    const allowedRoles = ['Administrator', 'Menadžer', 'Radnik'];
    if (!name) return res.status(400).json({ error: 'Ime i prezime su obavezni.' });
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Unesite ispravnu email adresu.' });
    if (!Number.isInteger(companyId) || companyId < 1) return res.status(400).json({ error: 'Odaberite firmu korisnika.' });
    if (!passwordValid(password)) return res.status(400).json({ error: 'Privremena lozinka mora imati najmanje 12 znakova, veliko i malo slovo, broj i specijalni znak.' });
    const role = allowedRoles.includes(b.role) ? b.role : 'Radnik', status = b.status === 'Neaktivan' ? 'Neaktivan' : 'Aktivan';
    const company = await pool.query('SELECT id,name FROM companies WHERE id=$1', [companyId]);
    if (!company.rows[0]) return res.status(404).json({ error: 'Odabrana firma ne postoji.' });
    const exists = await pool.query('SELECT id FROM app_users WHERE email=$1', [email]);
    if (exists.rows[0]) return res.status(409).json({ error: 'Korisnik sa ovom email adresom već postoji.' });
    const passwordHash = await hashPassword(password);
    const r = await pool.query(`INSERT INTO app_users(company_id,name,email,phone,password_hash,role,status,email_verified) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,company_id,name,email,phone,role,status,email_verified,created_at`, [companyId, name, email, String(b.phone || '').slice(0, 40), passwordHash, role, status, b.email_verified !== false]);
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'user.create','user',$2,$3,$4)`, [req.user.id, String(r.rows[0].id), JSON.stringify({ email, company_id: companyId, role, status }), req.ip]);
    let emailDelivered = false;
    if (b.send_email !== false) { const mail = await sendSecurityEmail({ to: email, subject: 'Vaš TeloPak Flux korisnički nalog', message: `Kreiran vam je nalog za firmu ${company.rows[0].name}.\n\nEmail: ${email}\nPrivremena lozinka: ${password}\n\nNakon prve prijave preporučujemo da odmah promijenite lozinku.` }); emailDelivered = !!mail.delivered; }
    res.status(201).json({ ...r.rows[0], company: company.rows[0].name, emailDelivered });
  } catch (e) { if (e?.code === '23505') return res.status(409).json({ error: 'Email adresa je već u upotrebi.' }); console.error(e); res.status(500).json({ error: 'Kreiranje korisnika nije uspjelo.' }); }
});
app.put('/api/owner/users/:id', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const b = req.body || {};
    const sets = [], vals = []; let i = 1;
    if (b.name !== undefined) {
      if (!String(b.name).trim()) return res.status(400).json({ error: 'Ime je obavezno.' });
      sets.push('name=$' + (i++)); vals.push(String(b.name).trim().slice(0, 120));
    }
    if (b.email !== undefined) {
      const email = normalizeEmail(b.email);
      if (!email || !email.includes('@')) return res.status(400).json({ error: 'Email adresa nije validna.' });
      sets.push('email=$' + (i++)); vals.push(email);
    }
    if (b.phone !== undefined) { sets.push('phone=$' + (i++)); vals.push(String(b.phone || '').slice(0, 40)); }
    if (b.role !== undefined) { sets.push('role=$' + (i++)); vals.push(b.role); }
    if (b.status !== undefined) { sets.push('status=$' + (i++)); vals.push(b.status); }
    if (b.email_verified !== undefined) { sets.push('email_verified=$' + (i++)); vals.push(!!b.email_verified); }
    if (!sets.length) return res.status(400).json({ error: 'Nema izmjena za sačuvati.' });
    sets.push('updated_at=now()');
    const idPlaceholder = '$' + i;
    vals.push(req.params.id);
    const r = await pool.query(`UPDATE app_users SET ${sets.join(',')} WHERE id=${idPlaceholder} RETURNING id,name,email,phone,role,status,email_verified,created_at,company_id`, vals);
    if (!r.rows[0]) return res.status(404).json({ error: 'Korisnik nije pronađen.' });
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'user.update','user',$2,$3,$4)`, [req.user.id, String(req.params.id), JSON.stringify(b), req.ip]);
    res.json(r.rows[0]);
  } catch (e) {
    if (e && e.code === '23505') return res.status(409).json({ error: 'Email adresa je već u upotrebi.' });
    console.error(e); res.status(500).json({ error: 'Izmjena korisnika nije uspjela.' });
  }
});
app.delete('/api/owner/users/:id', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    if (String(req.user.id) === String(req.params.id)) return res.status(400).json({ error: 'Ne možete obrisati sopstveni nalog.' });
    const r = await pool.query('DELETE FROM app_users WHERE id=$1 RETURNING id', [req.params.id]);
    if (!r.rows[0]) return res.status(404).json({ error: 'Korisnik nije pronađen.' });
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'user.delete','user',$2,'{}',$3)`, [req.user.id, String(req.params.id), req.ip]);
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Brisanje korisnika nije uspjelo.' }); }
});
app.get('/api/owner/audit', requireAuth, requirePlatformOwner, async (req, res) => { try { const r = await pool.query(`SELECT a.*,u.email actor FROM platform_audit_log a LEFT JOIN app_users u ON u.id=a.actor_user_id ORDER BY a.created_at DESC LIMIT 100`); res.json(r.rows); } catch (e) { res.status(500).json({ error: 'Nije moguće učitati audit zapis.' }); } });
app.get('/api/owner/settings', requireAuth, requirePlatformOwner, async (req, res) => { try { const r = await pool.query('SELECT * FROM platform_settings WHERE id=1'); res.json(r.rows[0]); } catch (e) { res.status(500).json({ error: 'Nije moguće učitati postavke platforme.' }); } });
app.put('/api/owner/settings', requireAuth, requirePlatformOwner, async (req, res) => {
  try {
    const { app_name, tagline, support_email, primary_color, logo_data, favicon_data, locale, registrations_enabled, maintenance_mode } = req.body || {};
    const validImage = v => v == null || v === '' || (/^data:image\/(png|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/.test(v) && v.length < 1400000);
    if (!validImage(logo_data) || !validImage(favicon_data)) return res.status(400).json({ error: 'Logo ili favicon nisu validni ili su preveliki (maksimalno 1 MB).' });
    const color = /^#[0-9a-fA-F]{6}$/.test(primary_color || '') ? primary_color : '#1769d2';
    const r = await pool.query(`UPDATE platform_settings SET app_name=$1,tagline=$2,support_email=$3,primary_color=$4,logo_data=$5,favicon_data=$6,locale=$7,registrations_enabled=$8,maintenance_mode=$9,updated_at=now() WHERE id=1 RETURNING *`, [String(app_name || 'TeloPak Flux').slice(0, 80), String(tagline || '').slice(0, 160), String(support_email || '').slice(0, 160), color, logo_data || null, favicon_data || null, locale || 'bs-BA', registrations_enabled !== false, !!maintenance_mode]);
    await pool.query(`INSERT INTO platform_audit_log(actor_user_id,action,target_type,target_id,metadata,ip_address) VALUES($1,'platform.settings.update','platform','1',$2,$3)`, [req.user.id, JSON.stringify({ app_name, primary_color, locale, registrations_enabled, maintenance_mode }), req.ip]);
    res.json(r.rows[0]);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Čuvanje postavki nije uspjelo.' }); }
});

app.get('/api/clients/:id/card',requireAuth,async(req,res)=>{try{const cid=req.user.company_id,c=await pool.query('SELECT * FROM clients WHERE id=$1 AND company_id=$2',[req.params.id,cid]);if(!c.rows[0])return res.status(404).json({error:'Klijent nije pronađen.'});const name=c.rows[0].name,[jobs,offers,invoices]=await Promise.all([pool.query('SELECT * FROM jobs WHERE company_id=$1 AND lower(client)=lower($2) ORDER BY id DESC',[cid,name]),pool.query('SELECT * FROM offers WHERE company_id=$1 AND lower(client)=lower($2) ORDER BY id DESC',[cid,name]),pool.query('SELECT * FROM invoices WHERE company_id=$1 AND lower(client)=lower($2) ORDER BY id DESC',[cid,name])]);res.json({client:c.rows[0],jobs:jobs.rows,offers:offers.rows,invoices:invoices.rows})}catch(e){console.error(e);res.status(500).json({error:'Karticu klijenta nije moguće učitati.'})}});
app.get('/api/clients/summary',requireAuth,async(req,res)=>{try{const cid=req.user.company_id;const [clients,jobs,offers,invoices,payments,maintenance,settings]=await Promise.all([pool.query('SELECT * FROM clients WHERE company_id=$1 ORDER BY id ASC',[cid]),pool.query('SELECT id,no,client,status FROM jobs WHERE company_id=$1',[cid]),pool.query('SELECT id,no,client,status FROM offers WHERE company_id=$1',[cid]),pool.query('SELECT id,client,status,paid,total,amount FROM invoices WHERE company_id=$1',[cid]),pool.query(`SELECT i.client,COUNT(p.id)::int payment_count,COALESCE(SUM(p.amount),0)::numeric paid_total,COALESCE(SUM(p.amount) FILTER(WHERE date_trunc('month',p.paid_at AT TIME ZONE COALESCE(s.timezone,'Europe/Paris'))=date_trunc('month',now() AT TIME ZONE COALESCE(s.timezone,'Europe/Paris'))),0)::numeric paid_month FROM invoice_payments p JOIN invoices i ON i.id=p.invoice_id AND i.company_id=p.company_id LEFT JOIN company_settings s ON s.company_id=p.company_id WHERE p.company_id=$1 AND COALESCE(lower(i.status),'') NOT IN ('stornirano','storniran','otkazano') GROUP BY i.client`,[cid]),pool.query(`SELECT id,client,asset,status FROM maintenance WHERE company_id=$1`,[cid]),pool.query(`SELECT COALESCE(timezone,'Europe/Paris') timezone FROM company_settings WHERE company_id=$1`,[cid])]);const timezone=settings.rows[0]?.timezone||'Europe/Paris',monthFmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit'}),currentMonth=monthFmt.format(new Date());const byPayment=new Map(payments.rows.map(x=>[String(x.client||'').toLowerCase(),x])),money=v=>{const raw=String(v||'').replace(/[^0-9,.-]/g,'');const n=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);return Number.isFinite(n)?n:0};const rows=clients.rows.map(c=>{const key=String(c.name||'').toLowerCase(),relatedJobs=jobs.rows.filter(j=>String(j.client||'').toLowerCase()===key),relatedOffers=offers.rows.filter(o=>String(o.client||'').toLowerCase()===key),relatedInvoices=invoices.rows.filter(i=>String(i.client||'').toLowerCase()===key),relatedMaintenance=maintenance.rows.filter(m=>String(m.client||'').toLowerCase()===key),openJob=relatedJobs.find(j=>!['Završeno','Otkazano'].includes(j.status)),activePlan=relatedMaintenance.find(m=>!['Neaktivan','Otkazan'].includes(m.status)),ledger=byPayment.get(key),totalPaid=Number(ledger?.paid_total||0),createdMonth=c.created_at?monthFmt.format(new Date(c.created_at)):null,archive_blocked=openJob?{type:'job',id:openJob.id,label:openJob.no||`#${openJob.id}`,reason:`Arhiviranje nije moguće: otvoren posao ${openJob.no||`#${openJob.id}`}.`}:activePlan?{type:'maintenance',id:activePlan.id,label:activePlan.asset||`#${activePlan.id}`,reason:`Arhiviranje nije moguće: aktivan servisni plan${activePlan.asset?` (${activePlan.asset})`:''}.`}:null,delete_blocked=relatedJobs.length||relatedOffers.length||relatedInvoices.length||Number(ledger?.payment_count||0)||relatedMaintenance.length?{reason:'Klijent ima povezanu poslovnu historiju i ne može se trajno obrisati.',counts:{jobs:relatedJobs.length,offers:relatedOffers.length,invoices:relatedInvoices.length,payments:Number(ledger?.payment_count||0),maintenance:relatedMaintenance.length}}:null;return{...c,jobs_count:relatedJobs.length,invoices_count:relatedInvoices.length,total_paid:totalPaid,paid_this_month:Number(ledger?.paid_month||0),is_new_this_month:createdMonth===currentMonth,has_open_jobs:relatedJobs.some(j=>['Novi','Zakazano','U toku'].includes(j.status)),has_history:!!delete_blocked,archive_blocked,delete_blocked}});res.json(rows)}catch(e){console.error(e);res.status(500).json({error:'Sažetak klijenata nije moguće učitati.'})}});
app.patch('/api/clients/:id/archive',requireAuth,async(req,res)=>{try{const archived=req.body?.archived!==false;if(archived){const client=await pool.query('SELECT name FROM clients WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!client.rows[0])return res.status(404).json({error:'Klijent nije pronađen.'});const name=client.rows[0].name;const openJob=await pool.query(`SELECT id,no FROM jobs WHERE company_id=$1 AND lower(client)=lower($2) AND status NOT IN ('Završeno','Otkazano') ORDER BY id LIMIT 1`,[req.user.company_id,name]);if(openJob.rows[0])return res.status(409).json({error:`Arhiviranje nije moguće: otvoren posao ${openJob.rows[0].no||`#${openJob.rows[0].id}`}.`,blocked_by:{type:'job',id:openJob.rows[0].id,label:openJob.rows[0].no}});const activePlan=await pool.query(`SELECT id,asset FROM maintenance WHERE company_id=$1 AND lower(client)=lower($2) AND status NOT IN ('Neaktivan','Otkazan') ORDER BY id LIMIT 1`,[req.user.company_id,name]);if(activePlan.rows[0])return res.status(409).json({error:`Arhiviranje nije moguće: aktivan servisni plan${activePlan.rows[0].asset?` (${activePlan.rows[0].asset})`:''}.`,blocked_by:{type:'maintenance',id:activePlan.rows[0].id,label:activePlan.rows[0].asset}})}const r=await pool.query('UPDATE clients SET archived=$1,status=CASE WHEN $1 THEN \'Neaktivan\' ELSE status END WHERE id=$2 AND company_id=$3 RETURNING *',[archived,req.params.id,req.user.company_id]);if(!r.rows[0])return res.status(404).json({error:'Klijent nije pronađen.'});res.json(r.rows[0])}catch(e){console.error(e);res.status(500).json({error:'Arhiviranje klijenta nije uspjelo.'})}});
app.delete('/api/clients/:id',requireAuth,async(req,res)=>{try{if(req.user.role!=='Administrator')return res.status(403).json({error:'Samo administrator može trajno obrisati klijenta.'});const client=await pool.query('SELECT id,name FROM clients WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!client.rows[0])return res.status(404).json({error:'Klijent nije pronađen.'});const name=client.rows[0].name,[jobs,offers,invoices,maintenance]=await Promise.all([pool.query('SELECT COUNT(*)::int count FROM jobs WHERE company_id=$1 AND lower(client)=lower($2)',[req.user.company_id,name]),pool.query('SELECT COUNT(*)::int count FROM offers WHERE company_id=$1 AND lower(client)=lower($2)',[req.user.company_id,name]),pool.query(`SELECT COUNT(DISTINCT i.id)::int invoices,COUNT(p.id)::int payments FROM invoices i LEFT JOIN invoice_payments p ON p.invoice_id=i.id AND p.company_id=i.company_id WHERE i.company_id=$1 AND lower(i.client)=lower($2)`,[req.user.company_id,name]),pool.query('SELECT COUNT(*)::int count FROM maintenance WHERE company_id=$1 AND lower(client)=lower($2)',[req.user.company_id,name])]);const counts={jobs:jobs.rows[0].count,offers:offers.rows[0].count,invoices:invoices.rows[0].invoices,payments:invoices.rows[0].payments,maintenance:maintenance.rows[0].count};if(Object.values(counts).some(Number))return res.status(409).json({error:'Klijent ima povezane poslove, ponude, račune, uplate ili servisne planove i ne može se trajno obrisati.',blocked_by:counts});const deleted=await pool.query('DELETE FROM clients WHERE id=$1 AND company_id=$2 RETURNING id',[req.params.id,req.user.company_id]);if(!deleted.rows[0])return res.status(404).json({error:'Klijent nije pronađen.'});res.json({ok:true,id:deleted.rows[0].id})}catch(e){console.error(e);res.status(500).json({error:'Klijent nije obrisan.'})}});
app.use('/api/clients', requireAuth, crud('clients', { type: 'Fizičko lice', status: 'Aktivan', address: '', postal_code:'', archived:false, note: '', jobs: 0, value: '0,00 €' }));
app.post('/api/jobs',requireAuth,async(req,res)=>{try{const data={priority:'Standardno',status:'Zakazano',city:'',worker:'',amount:'—',...stripId(req.body),company_id:req.user.company_id};if(data.worker_id){if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Nemate pravo dodijeliti radnika.'});const assigned=await pool.query(`SELECT id,name FROM app_users WHERE id=$1 AND company_id=$2 AND role='Radnik na terenu' AND status='Aktivan'`,[data.worker_id,req.user.company_id]);if(!assigned.rows[0])return res.status(400).json({error:'Odabrani radnik nije aktivan terenski radnik ove firme.'});data.worker=assigned.rows[0].name}else{data.worker_id=null;data.worker=''}if(data.client_id){const ownedClient=await pool.query('SELECT id FROM clients WHERE id=$1 AND company_id=$2',[data.client_id,req.user.company_id]);if(!ownedClient.rows[0])return res.status(400).json({error:'Odabrani klijent ne pripada ovoj firmi.'})}else data.client_id=null;if(!String(data.client||'').trim()||!String(data.service||'').trim()||!String(data.service_address||data.city||'').trim())return res.status(400).json({error:'Klijent, vrsta usluge i adresa intervencije su obavezni.'});if(data.create_key){const existing=await pool.query('SELECT * FROM jobs WHERE company_id=$1 AND create_key=$2',[req.user.company_id,data.create_key]);if(existing.rows[0])return res.json(existing.rows[0])}const seq=await pool.query('SELECT COALESCE(MAX(id),0)+1 n FROM jobs WHERE company_id=$1',[req.user.company_id]);if(!data.no)data.no=`P-${String(seq.rows[0].n).padStart(4,'0')}`;const cols=Object.keys(data);const vals=Object.values(data);const placeholders=cols.map(function(_,i){return '$'+(i+1)}).join(',');const r=await pool.query(`INSERT INTO jobs (${cols.join(',')}) VALUES (${placeholders}) RETURNING *`,vals);const saved=r.rows[0];await createCompanyNotification(req.user.company_id,{type:'job',title:'Novi posao je kreiran',message:`${saved.no||''} · ${saved.client} · ${saved.service} · ${saved.date||''} ${saved.time||''}`.trim(),targetPage:'Poslovi',targetId:saved.id,excludeUserId:saved.worker_id||null});if(saved.worker_id)await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'job','Dodijeljen vam je posao',$3,'Poslovi',$4)`,[req.user.company_id,saved.worker_id,`${saved.no||''} · ${saved.client||''} · ${saved.service||''} · ${saved.date||''} ${saved.time||''}`.trim(),String(saved.id)]);res.status(201).json(saved)}catch(e){if(e?.code==='23505'&&req.body?.create_key){const existing=await pool.query('SELECT * FROM jobs WHERE company_id=$1 AND create_key=$2',[req.user.company_id,req.body.create_key]);if(existing.rows[0])return res.json(existing.rows[0])}console.error(e);res.status(500).json({error:'Posao nije sačuvan. Provjerite podatke i pokušajte ponovo.'})}});
app.get('/api/jobs/:id/events',requireAuth,async(req,res)=>{try{const own=await pool.query('SELECT id FROM jobs WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!own.rows[0])return res.status(404).json({error:'Posao nije pronađen.'});const r=await pool.query(`SELECT e.event_type,e.previous_status,e.new_status,e.created_at,u.name actor FROM job_events e LEFT JOIN app_users u ON u.id=e.actor_user_id WHERE e.company_id=$1 AND e.job_id=$2 ORDER BY e.created_at`,[req.user.company_id,req.params.id]);res.json(r.rows)}catch(e){res.status(500).json({error:'Tok intervencije nije moguće učitati.'})}});
app.patch('/api/jobs/:id/cancel',requireAuth,async(req,res)=>{try{if(!['Kancelarija','Administrator'].includes(req.user.role))return res.status(403).json({error:'Nemate pravo otkazati posao.'});const r=await pool.query("UPDATE jobs SET status='Otkazano' WHERE id=$1 AND company_id=$2 AND status<>'Otkazano' RETURNING *",[req.params.id,req.user.company_id]);if(r.rows[0]){await pool.query('UPDATE maintenance SET current_job_id=NULL WHERE company_id=$1 AND current_job_id=$2',[req.user.company_id,req.params.id]);if(r.rows[0].worker_id)await pool.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'job_status','Posao je otkazan',$3,'Poslovi',$4)`,[req.user.company_id,r.rows[0].worker_id,`${r.rows[0].no||''} · ${r.rows[0].client||''}`.trim(),String(r.rows[0].id)]);return res.json(r.rows[0])}const existing=await pool.query('SELECT * FROM jobs WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!existing.rows[0])return res.status(404).json({error:'Posao nije pronađen.'});res.json(existing.rows[0])}catch(e){res.status(500).json({error:'Posao nije otkazan.'})}});
app.use('/api/jobs', requireAuth, crud('jobs', { priority: 'Standardno', status: 'Zakazano', city: '', amount: '—' }));

function calculateOffer(body){
 const cent=v=>Math.round((Number(v)||0)*100),money=c=>c/100,items=(Array.isArray(body.items)?body.items:[]).map((x,index)=>{const qty=Number(x.qty),price=Number(x.price),rate=Number(x.tax_rate)||0;if(!(qty>0)||price<0||rate<0)throw new Error(`Stavka ${index+1} nije ispravna.`);const gross=cent(qty*price),type=x.discount_type||null,value=Number(x.discount_value)||0;if(type==='percent'&&(value<0||value>100))throw new Error(`Popust stavke ${index+1} mora biti između 0 i 100%.`);let discount=type==='percent'?Math.round(gross*value/100):type==='fixed'?cent(value):0;if(discount<0||discount>gross)throw new Error(`Popust stavke ${index+1} ne može biti veći od osnovice.`);return{...x,unit:String(x.unit||'kom').slice(0,20),description:String(x.description||'').slice(0,5000),qty,price,tax_rate:rate,discount_type:type,discount_value:value,line_subtotal:money(gross),line_discount:money(discount),line_net:money(gross-discount),_net:gross-discount}});if(!items.length)throw new Error('Dokument mora imati najmanje jednu stavku.');const before=items.reduce((s,x)=>s+cent(x.qty*x.price),0),afterLines=items.reduce((s,x)=>s+x._net,0),globalType=body.discount_type||null,globalValue=Number(body.discount_value)||0;if(globalType==='percent'&&(globalValue<0||globalValue>100))throw new Error('Globalni popust mora biti između 0 i 100%.');let globalDiscount=globalType==='percent'?Math.round(afterLines*globalValue/100):globalType==='fixed'?cent(globalValue):0;if(globalDiscount<0||globalDiscount>afterLines)throw new Error('Globalni popust ne može biti veći od preostalog međuzbira.');let remaining=globalDiscount;const bases=items.map((x,i)=>{const share=i===items.length-1?remaining:Math.round(globalDiscount*x._net/Math.max(1,afterLines));remaining-=share;return{x,base:x._net-share}}),vatByRate={};for(const b of bases)vatByRate[b.x.tax_rate]=(vatByRate[b.x.tax_rate]||0)+Math.round(b.base*b.x.tax_rate/100);const subtotal=before,totalDiscount=(before-afterLines)+globalDiscount,net=afterLines-globalDiscount,tax=Object.values(vatByRate).reduce((s,x)=>s+x,0),total=net+tax;return{items:items.map(({_net,...x})=>x),subtotal:money(subtotal),discount_type:globalType,discount_value:globalValue,discount_amount:money(totalDiscount),net_total:money(net),tax_amount:money(tax),total:money(total),vat_breakdown:Object.entries(vatByRate).map(([rate,amount])=>({rate:Number(rate),amount:money(amount)}))}}
async function offerSnapshot(companyId,offer){const [settings,client]=await Promise.all([pool.query('SELECT * FROM company_settings WHERE company_id=$1',[companyId]),pool.query('SELECT * FROM clients WHERE company_id=$1 AND lower(name)=lower($2) LIMIT 1',[companyId,offer.client])]);return{offer:{...offer},issuer:settings.rows[0]||{},client:client.rows[0]||{name:offer.client},captured_at:new Date().toISOString()}}
async function offerValidExpired(companyId,validValue){const m=String(validValue||'').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);if(!m)return false;const validKey=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;const tzRow=await pool.query('SELECT timezone FROM company_settings WHERE company_id=$1',[companyId]);const tz=tzRow.rows[0]?.timezone||'Europe/Paris';const todayKey=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return validKey<todayKey}
function documentCrud(table, type) {
  const router = express.Router();
  const isOffer = type === 'offer';
  const allowed = isOffer ? ['client', 'date', 'valid', 'status', 'amount', 'items', 'note', 'subtotal', 'tax_rate', 'tax_amount', 'total', 'currency','discount_type','discount_value','discount_amount','document_language'] : ['client', 'issued', 'due', 'status', 'amount', 'paid', 'items', 'note', 'subtotal', 'tax_rate', 'tax_amount', 'total', 'currency'];
  const clean = body => { const out = {}; for (const k of allowed) if (body[k] !== undefined) out[k] = body[k]; if (out.items !== undefined) out.items = JSON.stringify(Array.isArray(out.items) ? out.items : []); for (const k of ['subtotal', 'tax_rate', 'tax_amount', 'total']) if (out[k] !== undefined) out[k] = Number(out[k]) || 0; return out; };
  router.get('/', async (req, res) => { try {
    const r = await pool.query(`SELECT * FROM ${table} WHERE company_id=$1 ORDER BY id DESC`, [req.user.company_id]);
    if (isOffer) return res.json(r.rows);
    const ids = r.rows.map(x => x.id);
    const payments = ids.length ? await pool.query(`SELECT invoice_id,COALESCE(SUM(amount),0)::numeric total FROM invoice_payments WHERE company_id=$1 AND invoice_id=ANY($2::int[]) GROUP BY invoice_id`, [req.user.company_id, ids]) : { rows: [] };
    const paidMap = new Map(payments.rows.map(x => [String(x.invoice_id), Number(x.total)]));
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const parseEU = s => { const m = String(s || '').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/); return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null; };
    const enriched = r.rows.map(inv => {
      const totalVal = Number(inv.total) || parseMoneyValue(inv.amount);
      const paidTotal = paidMap.get(String(inv.id)) || 0;
      const remaining = Math.max(0, totalVal - paidTotal);
      const due = parseEU(inv.due);
      const overdue = remaining > 0.004 && !['Nacrt', 'Stornirano'].includes(inv.status) && !!due && due < today;
      let payment_status = inv.status;
      if (inv.status === 'Nacrt') payment_status = 'Nacrt';
      else if (inv.status === 'Stornirano') payment_status = 'Stornirano';
      else if (remaining <= 0.004) payment_status = 'Plaćen';
      else if (overdue) payment_status = 'Kasni';
      else payment_status = 'Čeka uplatu';
      return { ...inv, paid_total: paidTotal, remaining, payment_status, overdue };
    });
    res.json(enriched);
  } catch (e) { console.error(e); res.status(500).json({ error: `${isOffer ? 'Ponude' : 'Račune'} nije moguće učitati.` }); } });
  router.post('/', async (req, res) => {
    const client = await pool.connect();
    try {
      const data = clean(req.body || {});
      if(isOffer){const calc=calculateOffer(req.body||{});Object.assign(data,calc,{items:JSON.stringify(calc.items),amount:pdfMoney(calc.total)})}
      if (!String(data.client || '').trim()) return res.status(400).json({ error: 'Klijent je obavezan.' });
      if (!Array.isArray(req.body?.items) || !req.body.items.length) return res.status(400).json({ error: 'Dokument mora imati najmanje jednu stavku.' });
      await client.query('BEGIN');
      const settings = await client.query('SELECT invoice_prefix,offer_prefix FROM company_settings WHERE company_id=$1', [req.user.company_id]);
      const prefix = isOffer ? (settings.rows[0]?.offer_prefix || 'PN-') : (settings.rows[0]?.invoice_prefix || 'R-');
      const seq = await client.query(`SELECT COALESCE(MAX(id),0)+1 AS n FROM ${table} WHERE company_id=$1`, [req.user.company_id]);
      data.no = `${prefix}${String(seq.rows[0].n).padStart(4, '0')}`;
      if (!data.status) data.status = 'Nacrt';
      if (isOffer && data.status==='Poslata') { if(await offerValidExpired(req.user.company_id,data.valid)){await client.query('ROLLBACK');return res.status(409).json({error:'Rok važenja ponude je istekao. Promijenite rok važenja prije slanja.'})} data.sent_at=new Date(); }
      if (!isOffer && !data.paid) data.paid = '0,00 €';
      const payload = { ...data, company_id: req.user.company_id };
      const cols = Object.keys(payload), vals = Object.values(payload);
      const placeholders = cols.map((_, i) => `$${i + 1}`).join(',');
      const r = await client.query(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${placeholders}) RETURNING *`, vals);
      await client.query('COMMIT');
      let saved = r.rows[0];
      if(isOffer){const snapshot=await offerSnapshot(req.user.company_id,saved);saved=(await client.query('UPDATE offers SET document_snapshot=$1 WHERE id=$2 AND company_id=$3 RETURNING *',[JSON.stringify(snapshot),saved.id,req.user.company_id])).rows[0];await client.query(`INSERT INTO offer_versions(company_id,offer_id,version,snapshot,reason,created_by) VALUES($1,$2,1,$3,'Kreirana ponuda',$4) ON CONFLICT DO NOTHING`,[req.user.company_id,saved.id,JSON.stringify(snapshot),req.user.id])}
      await createCompanyNotification(req.user.company_id, { type: isOffer ? 'offer' : 'payment', title: isOffer ? 'Nova ponuda je kreirana' : 'Novi račun je kreiran', message: `${saved.no} · ${saved.client} · ${saved.amount || ''}`, targetPage: isOffer ? 'Ponude' : 'Računi', targetId: saved.id, preference: isOffer ? 'notify_status_change' : 'notify_payment' });
      res.status(201).json(saved);
    } catch (e) { await client.query('ROLLBACK'); console.error(e); res.status(500).json({ error: `${isOffer ? 'Ponuda' : 'Račun'} nije sačuvan. Provjerite podatke i pokušajte ponovo.` }); } finally { client.release(); }
  });
  router.put('/:id', async (req, res) => {
    try {
      const data = clean(req.body || {});
      if(isOffer){const current=await pool.query('SELECT * FROM offers WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!current.rows[0])return res.status(404).json({error:'Dokument nije pronađen.'});if(current.rows[0].signed_at)return res.status(409).json({error:'Potpisana ponuda se ne mijenja. Kreirajte novu verziju ponude.'});if(req.body?.items){const calc=calculateOffer(req.body||{});Object.assign(data,calc,{items:JSON.stringify(calc.items),amount:pdfMoney(calc.total)})}}
      if (!isOffer && data.status === 'Stornirano') return res.status(403).json({ error: 'Za storniranje računa koristite radnju Storniraj.' });
      if(isOffer&&data.status==='Poslata'){const current=await pool.query('SELECT sent_at,valid FROM offers WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]);if(!current.rows[0])return res.status(404).json({error:'Dokument nije pronađen.'});const effectiveValid=data.valid!==undefined?data.valid:current.rows[0].valid;if(await offerValidExpired(req.user.company_id,effectiveValid))return res.status(409).json({error:'Rok važenja ponude je istekao. Promijenite rok važenja prije slanja.'});if(!current.rows[0].sent_at)data.sent_at=new Date()}
      if (!Object.keys(data).length) return res.status(400).json({ error: 'Nema izmjena za sačuvati.' });
      if (data.client !== undefined && !String(data.client).trim()) return res.status(400).json({ error: 'Klijent je obavezan.' });
      const cols = Object.keys(data), vals = Object.values(data);
      const setSql = cols.map((k, i) => `${k}=$${i + 1}`).join(',');
      const idParam = `$${cols.length + 1}`, companyParam = `$${cols.length + 2}`;
      const r = await pool.query(`UPDATE ${table} SET ${setSql} WHERE id=${idParam} AND company_id=${companyParam} RETURNING *`, [...vals, req.params.id, req.user.company_id]);
      if (!r.rows[0]) return res.status(404).json({ error: 'Dokument nije pronađen.' });
      res.json(r.rows[0]);
    } catch (e) { console.error(e); res.status(500).json({ error: `Izmjena ${isOffer ? 'ponude' : 'računa'} nije uspjela.` }); }
  });
  router.delete('/:id', async (req, res) => { try { const r = await pool.query(`DELETE FROM ${table} WHERE id=$1 AND company_id=$2 RETURNING id`, [req.params.id, req.user.company_id]); if (!r.rows[0]) return res.status(404).json({ error: 'Dokument nije pronađen.' }); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ error: `Brisanje ${isOffer ? 'ponude' : 'računa'} nije uspjelo.` }); } });
  return router;
}
app.patch('/api/invoices/:id/storno', requireAuth, async (req, res) => { try {
  if (req.user.role !== 'Administrator') return res.status(403).json({ error: 'Samo administrator može stornirati izdati račun.' });
  const current = await pool.query('SELECT status FROM invoices WHERE id=$1 AND company_id=$2', [req.params.id, req.user.company_id]);
  if (!current.rows[0]) return res.status(404).json({ error: 'Račun nije pronađen.' });
  if (current.rows[0].status === 'Nacrt') return res.status(409).json({ error: 'Nacrt se briše, ne stornira.' });
  const r = await pool.query(`UPDATE invoices SET status='Stornirano' WHERE id=$1 AND company_id=$2 RETURNING *`, [req.params.id, req.user.company_id]);
  res.json(r.rows[0]);
} catch (e) { console.error(e); res.status(500).json({ error: 'Račun nije storniran.' }); } });
app.delete('/api/invoices/:id/payments/:paymentId', requireAuth, async (req, res) => { try {
  if (req.user.role !== 'Administrator') return res.status(403).json({ error: 'Samo administrator može ispraviti pogrešno evidentiranu uplatu.' });
  const r = await pool.query(`DELETE FROM invoice_payments WHERE id=$1 AND invoice_id=$2 AND company_id=$3 RETURNING id`, [req.params.paymentId, req.params.id, req.user.company_id]);
  if (!r.rows[0]) return res.status(404).json({ error: 'Uplata nije pronađena.' });
  res.json({ ok: true });
} catch (e) { console.error(e); res.status(500).json({ error: 'Uplata nije ispravljena.' }); } });
app.post('/api/offers/:id/sign',requireAuth,async(req,res)=>{const client=await pool.connect();try{if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Nemate pravo evidentirati prihvatanje ponude.'});await client.query('BEGIN');const off=(await client.query('SELECT * FROM offers WHERE id=$1 AND company_id=$2 FOR UPDATE',[req.params.id,req.user.company_id])).rows[0];if(!off)throw new Error('Ponuda nije pronađena.');if(off.signed_at){await client.query('ROLLBACK');return res.json(off)}if(off.status==='Nacrt')throw new Error('Nacrt se ne može označiti kao potpisan.');const accepted=new Date(req.body?.accepted_at||Date.now());if(isNaN(accepted))throw new Error('Datum prihvatanja nije ispravan.');const attachment=req.body?.attachment||null;if(attachment?.data&&(!/^data:application\/pdf;base64,/.test(attachment.data)||attachment.data.length>7000000))throw new Error('Prilog mora biti PDF do 5 MB.');const snapshot=off.document_snapshot||await offerSnapshot(req.user.company_id,off);const saved=(await client.query(`UPDATE offers SET status='Potpisana',accepted_at=$1,signed_at=now(),signed_by=$2,signed_attachment=$3,document_snapshot=$4 WHERE id=$5 AND company_id=$6 RETURNING *`,[accepted,req.user.id,attachment?JSON.stringify(attachment):null,JSON.stringify(snapshot),off.id,req.user.company_id])).rows[0];await client.query(`INSERT INTO offer_events(company_id,offer_id,event_type,actor_user_id,metadata) VALUES($1,$2,'signed',$3,$4) ON CONFLICT(offer_id,event_type) DO NOTHING`,[req.user.company_id,off.id,req.user.id,JSON.stringify({accepted_at:accepted,attachment_name:attachment?.name||null})]);await client.query('COMMIT');res.json(saved)}catch(e){await client.query('ROLLBACK');res.status(409).json({error:e.message||'Prihvatanje nije evidentirano.'})}finally{client.release()}});
app.use('/api/offers', requireAuth, documentCrud('offers', 'offer'));
app.use('/api/invoices', requireAuth, documentCrud('invoices', 'invoice'));
app.use('/api/stock', requireAuth, crud('stock', { unit: 'kom', buy: '0,00 €', sell: '0,00 €', category: 'Ostalo' }));
app.post('/api/maintenance/:id/schedule',requireAuth,async(req,res)=>{const client=await pool.connect();try{if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Nemate pravo zakazati servis.'});await client.query('BEGIN');const p=(await client.query('SELECT * FROM maintenance WHERE id=$1 AND company_id=$2 FOR UPDATE',[req.params.id,req.user.company_id])).rows[0];if(!p)throw new Error('Servisni plan nije pronađen.');if(p.current_job_id){const existing=(await client.query('SELECT * FROM jobs WHERE id=$1 AND company_id=$2',[p.current_job_id,req.user.company_id])).rows[0];if(existing){await client.query('ROLLBACK');return res.json(existing)}}const worker=String(req.body.worker||p.worker||''),date=String(req.body.date||p.next||''),time=String(req.body.time||'08:00'),seq=await client.query('SELECT COALESCE(MAX(id),0)+1 n FROM jobs WHERE company_id=$1',[req.user.company_id]),no=`P-${String(seq.rows[0].n).padStart(4,'0')}`,job=await client.query(`INSERT INTO jobs(company_id,no,client,service,date,time,worker,city,service_address,priority,status,amount) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8,'Standardno','Zakazano','—') RETURNING *`,[req.user.company_id,no,p.client,p.service,date,time,worker,p.service_address||'']);await client.query('UPDATE maintenance SET current_job_id=$1,worker=$2,next=$3 WHERE id=$4 AND company_id=$5',[job.rows[0].id,worker,date,p.id,req.user.company_id]);await client.query('COMMIT');res.status(201).json(job.rows[0])}catch(e){await client.query('ROLLBACK');res.status(409).json({error:e.message||'Servis nije zakazan.'})}finally{client.release()}});
app.use('/api/maintenance', requireAuth, crud('maintenance', {}));

// ---------- Podsjetnici za račune i ponude ----------
const canSendReminder=user=>['Administrator','Kancelarija','Menadžer','Platform Owner'].includes(user?.role);
const parseMoneyValue=v=>{const raw=String(v||'').replace(/[^0-9,.-]/g,'');const n=Number(raw.includes(',')?raw.replace(/\./g,'').replace(',','.'):raw);return Number.isFinite(n)?n:0};
const toDateValue=s=>{const m=String(s||'').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);return m?new Date(Date.UTC(+m[3],+m[2]-1,+m[1])):null};
async function reminderContext(companyId,type,id){
 const table=type==='invoice'?'invoices':type==='offer'?'offers':null;if(!table)return null;
 const r=await pool.query(`SELECT d.*,c.contact client_contact,c.email client_email,cs.company_name,cs.email company_email FROM ${table} d LEFT JOIN clients c ON c.company_id=d.company_id AND lower(c.name)=lower(d.client) LEFT JOIN company_settings cs ON cs.company_id=d.company_id WHERE d.id=$1 AND d.company_id=$2`,[id,companyId]);
 const row=r.rows[0];if(!row)return null;
 if(type==='invoice'){const paidRes=await pool.query(`SELECT COALESCE(SUM(amount),0)::numeric total FROM invoice_payments WHERE invoice_id=$1 AND company_id=$2`,[id,companyId]);row.paid_total=Number(paidRes.rows[0].total);row.remaining=Math.max(0,parseMoneyValue(row.total||row.amount)-row.paid_total);row.signature=row.company_name||row.company_email||'Vaš poslovni partner'}
 else row.signature=row.company_name||row.company_email||'Vaš poslovni partner';return row;
}
app.get('/api/reminders/prepare/:type/:id',requireAuth,async(req,res)=>{try{if(!canSendReminder(req.user))return res.status(403).json({error:'Nemate pravo slanja podsjetnika.'});const ctx=await reminderContext(req.user.company_id,req.params.type,req.params.id);if(!ctx)return res.status(404).json({error:'Zapis nije pronađen.'});const type=req.params.type;if(type==='invoice'&&ctx.status==='Nacrt')return res.status(409).json({error:'Račun je nacrt. Prvo izdajte račun prije slanja klijentu.'});if(type==='invoice'&&ctx.status==='Stornirano')return res.status(409).json({error:'Račun je storniran.'});if(type==='invoice'&&ctx.remaining<=0)return res.status(409).json({error:'Račun više nema preostali dug.'});if(type==='offer'&&ctx.status!=='Poslata')return res.status(409).json({error:'Ponuda više ne čeka odgovor.'});const subject=type==='invoice'?`Podsjetnik za račun ${ctx.no}`:`Podsjetnik za ponudu ${ctx.no}`;const message=type==='invoice'?`Poštovani ${ctx.client_contact||ctx.client},\n\nljubazno vas podsjećamo na račun ${ctx.no}, s rokom dospijeća ${ctx.due}. Preostali iznos za uplatu je ${ctx.remaining.toFixed(2)} EUR.\n\nMolimo vas da provjerite status uplate.\n\nSrdačan pozdrav,\n${ctx.signature}`:`Poštovani ${ctx.client_contact||ctx.client},\n\nželimo provjeriti jeste li imali priliku pregledati ponudu ${ctx.no}, poslanu ${ctx.sent_at?new Date(ctx.sent_at).toLocaleDateString('bs-BA'):'—'}.\n\nStojimo vam na raspolaganju za pitanja ili dodatna pojašnjenja.\n\nSrdačan pozdrav,\n${ctx.signature}`;const savedDraft=await pool.query(`SELECT recipient_name,recipient_email,subject,message,updated_at FROM reminder_drafts WHERE company_id=$1 AND record_type=$2 AND record_id=$3 AND status='draft' ORDER BY updated_at DESC LIMIT 1`,[req.user.company_id,type,ctx.id]);const previous=savedDraft.rows[0];res.json({record_type:type,record_id:ctx.id,record_no:ctx.no,record_status:ctx.status,recipient_name:previous?.recipient_name||ctx.client_contact||ctx.client,recipient_email:previous?.recipient_email||ctx.client_email||'',subject:previous?.subject||subject,message:previous?.message||message,draft_updated_at:previous?.updated_at||null,snapshot:type==='invoice'?{remaining:ctx.remaining,due:ctx.due,status:ctx.status}:{sent_at:ctx.sent_at,status:ctx.status},smtp_configured:!!(process.env.SMTP_HOST&&process.env.SMTP_USER&&process.env.SMTP_PASS)})}catch(e){console.error(e);res.status(500).json({error:'Podsjetnik nije moguće pripremiti.'})}});
app.post('/api/reminders/draft',requireAuth,async(req,res)=>{try{if(!canSendReminder(req.user))return res.status(403).json({error:'Nemate pravo pripreme podsjetnika.'});const b=req.body||{};const ctx=await reminderContext(req.user.company_id,b.record_type,b.record_id);if(!ctx)return res.status(404).json({error:'Zapis nije pronađen.'});const r=await pool.query(`INSERT INTO reminder_drafts(company_id,created_by,record_type,record_id,recipient_name,recipient_email,subject,message,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'draft') RETURNING *`,[req.user.company_id,req.user.id,b.record_type,b.record_id,String(b.recipient_name||''),normalizeEmail(b.recipient_email),String(b.subject||''),String(b.message||'')]);await workspaceAudit(req,'reminder.draft.saved',{record_type:b.record_type,record_id:b.record_id,recipient_email:b.recipient_email});res.status(201).json(r.rows[0])}catch(e){console.error(e);res.status(500).json({error:'Nacrt nije sačuvan.'})}});
app.post('/api/reminders/send',requireAuth,async(req,res)=>{try{if(!canSendReminder(req.user))return res.status(403).json({error:'Nemate pravo slanja podsjetnika.'});const b=req.body||{},email=normalizeEmail(b.recipient_email);if(!email||!email.includes('@'))return res.status(400).json({error:'Unesite ispravnu email adresu primaoca.'});if(!String(b.subject||'').trim()||!String(b.message||'').trim())return res.status(400).json({error:'Predmet i sadržaj poruke su obavezni.'});const ctx=await reminderContext(req.user.company_id,b.record_type,b.record_id);if(!ctx)return res.status(404).json({error:'Zapis nije pronađen.'});if(b.record_type==='invoice'){if(ctx.status==='Nacrt'||ctx.status==='Stornirano'||ctx.remaining<=0)return res.status(409).json({error:'Račun nije moguće poslati u trenutnom stanju.',changed:true,current:{remaining:ctx.remaining,status:ctx.status}});if(Number(b.snapshot?.remaining)!==Number(ctx.remaining)||b.snapshot?.status!==ctx.status)return res.status(409).json({error:'Status ili preostali dug računa se promijenio. Pregledajte poruku ponovo.',changed:true,current:{remaining:ctx.remaining,status:ctx.status,due:ctx.due}})}else if(ctx.status!=='Poslata'||b.snapshot?.status!==ctx.status)return res.status(409).json({error:'Status ponude se promijenio. Pregledajte poruku ponovo.',changed:true,current:{status:ctx.status,sent_at:ctx.sent_at}});const key=String(b.idempotency_key||'');if(!key)return res.status(400).json({error:'Nedostaje identifikator zahtjeva.'});const existing=await pool.query('SELECT * FROM reminder_drafts WHERE idempotency_key=$1',[key]);if(existing.rows[0])return res.status(existing.rows[0].status==='sent'?200:409).json(existing.rows[0].status==='sent'?{sent:true,duplicate:true}:{error:'Ovaj zahtjev se već obrađuje.'});const log=await pool.query(`INSERT INTO reminder_drafts(company_id,created_by,record_type,record_id,recipient_name,recipient_email,subject,message,status,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'sending',$9) RETURNING id`,[req.user.company_id,req.user.id,b.record_type,b.record_id,String(b.recipient_name||''),email,String(b.subject),String(b.message),key]);const mail=await sendSecurityEmail({to:email,subject:String(b.subject),message:String(b.message)});await pool.query(`UPDATE reminder_drafts SET status=$1,sent_at=CASE WHEN $1='sent' THEN now() ELSE NULL END,outcome=$2,provider_message=$3,updated_at=now() WHERE id=$4`,[mail.delivered?'sent':'failed',mail.delivered?'Uspješno poslano':'Slanje nije uspjelo',mail.reason||'',log.rows[0].id]);await workspaceAudit(req,'reminder.send',{record_type:b.record_type,record_id:b.record_id,recipient_email:email,delivered:mail.delivered});if(!mail.delivered)return res.status(503).json({error:mail.reason||'Email servis nije podešen.',draft_saved:true,smtp_configured:false});res.json({sent:true,sent_at:new Date().toISOString()})}catch(e){console.error(e);res.status(500).json({error:'Slanje podsjetnika nije uspjelo. Tekst poruke je sačuvan.'})}});

// ---------- PDF generisanje (pravi PDF fajlovi, ne print-preview) ----------
function brandHeader(doc, title) {
  doc.fillColor('#111a3f').fontSize(20).font('Helvetica-Bold').text('TeloPak', { continued: true }).fillColor('#ef1470').text('Flux');
  doc.fillColor('#6b7a8d').fontSize(9).font('Helvetica').text('Cijeli posao. Na jednom mjestu.');
  doc.moveDown(1.3);
  doc.fillColor('#111a3f').fontSize(16).font('Helvetica-Bold').text(title);
  doc.moveDown(0.8);
  doc.fillColor('#000').font('Helvetica');
}
function kv(doc, label, value) {
  doc.fontSize(10).fillColor('#6b7a8d').text(label, { continued: true }).fillColor('#1c2b3d').text(`  ${value ?? '—'}`);
  doc.moveDown(0.35);
}

app.get('/api/pdf/invoice/:id', requireAuth, async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM invoices WHERE id=$1 AND company_id=$2', [req.params.id, req.user.company_id]);
    const inv = r.rows[0];
    if (!inv) return res.status(404).json({ error: 'Račun nije pronađen.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="racun-${inv.no || inv.id}.pdf"`);
    const doc = new PDFDocument({ margin: 50 });
    doc.pipe(res);
    brandHeader(doc, `Račun ${inv.no || ''}`);
    const companySettings = await pool.query('SELECT * FROM company_settings WHERE company_id=$1', [req.user.company_id]);
    const cfg = companySettings.rows[0] || {};
    if (cfg.company_name) kv(doc, 'Izdavalac:', cfg.company_name);
    if (cfg.tax_id) kv(doc, 'PDV broj:', cfg.tax_id);
    kv(doc, 'Klijent:', inv.client);
    kv(doc, 'Datum izdavanja:', inv.issued);
    kv(doc, 'Rok plaćanja:', inv.due);
    kv(doc, 'Status:', inv.status);
    doc.moveDown(0.6);
    doc.fontSize(13).fillColor('#111a3f').font('Helvetica-Bold').text(`Ukupan iznos: ${inv.amount || '—'}`);
    doc.fontSize(11).fillColor('#1c2b3d').font('Helvetica').text(`Uplaćeno: ${inv.paid || '0,00 €'}`);
    doc.moveDown(2);
    doc.fontSize(9).fillColor('#8896a6').text(cfg.document_note || 'Hvala na ukazanom povjerenju. Molimo izvršite uplatu do naznačenog roka.');
    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Generisanje PDF-a nije uspjelo.' });
  }
});

function drawOfferPdf(doc,snapshot){const o=snapshot.offer||snapshot,issuer=snapshot.issuer||{},client=snapshot.client||{},fr=(o.document_language||'fr')==='fr',items=Array.isArray(o.items)?o.items:[];let page=0;const footer=()=>{const range=doc.bufferedPageRange();for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);doc.font('Helvetica').fontSize(8).fillColor('#718096').text(`${i+1}/${range.count}`,50,800,{width:495,align:'right'})}};const head=()=>{page++;doc.fillColor('#102f52').font('Helvetica-Bold').fontSize(24).text(fr?'DEVIS':'PONUDA',50,45);doc.fontSize(11).text(o.no||'',50,76);if(o.status==='Potpisana')doc.roundedRect(125,72,52,18,4).fill('#198754').fillColor('#fff').fontSize(9).text(fr?'Signé':'Potpisana',130,77);if(issuer.logo_data){try{const b=Buffer.from(String(issuer.logo_data).split(',')[1],'base64');doc.image(b,425,38,{fit:[120,55],align:'right'})}catch{}}doc.fillColor('#102f52').fontSize(9).text(fr?"Date d’émission":'Datum izdavanja',50,115).font('Helvetica').fillColor('#26384b').text(o.date||'—',50,128);doc.font('Helvetica-Bold').fillColor('#102f52').text(fr?'Date de validité':'Datum važenja',210,115).font('Helvetica').fillColor('#26384b').text(o.valid||'—',210,128);doc.moveTo(50,150).lineTo(545,150).strokeColor('#d9e2ec').stroke();doc.font('Helvetica-Bold').fillColor('#102f52').text(fr?'ÉMETTEUR':'IZDAVALAC',50,166).text(fr?'CLIENT':'KLIJENT',310,166);doc.font('Helvetica').fillColor('#26384b').text([issuer.company_name,issuer.address,[issuer.postal_code,issuer.city].filter(Boolean).join(' '),issuer.siret&&`SIRET: ${issuer.siret}`,issuer.tva_number&&`TVA: ${issuer.tva_number}`,issuer.email,issuer.phone].filter(Boolean).join('\n'),50,182,{width:220}).text([client.name||o.client,client.contact,client.address,[client.postal_code,client.city].filter(Boolean).join(' '),client.email,client.phone].filter(Boolean).join('\n'),310,182,{width:235});doc.y=Math.max(doc.y,260);tableHead()};const tableHead=()=>{const y=doc.y;doc.rect(50,y,495,24).fill('#102f52');doc.fillColor('#fff').font('Helvetica-Bold').fontSize(8).text(fr?'DÉSIGNATION / DESCRIPTION':'NAZIV / OPIS',56,y+8,{width:230}).text(fr?'UNITÉ':'JED.',292,y+8,{width:38}).text(fr?'QTÉ':'KOL.',338,y+8,{width:35,align:'right'}).text(fr?'PRIX HT':'CIJENA',380,y+8,{width:65,align:'right'}).text(fr?'MONTANT':'IZNOS',455,y+8,{width:84,align:'right'});doc.y=y+28};const ensure=h=>{if(doc.y+h>755){doc.addPage();doc.y=45;tableHead()}};head();for(const item of items){const desc=[item.description,item.detail].filter(Boolean).join('\n'),h=Math.max(38,doc.heightOfString(desc,{width:225})+20);ensure(h);const y=doc.y,base=Number(item.line_subtotal??Number(item.qty)*Number(item.price)),discount=Number(item.line_discount)||0,net=base-discount;doc.font('Helvetica-Bold').fillColor('#1f2937').fontSize(9).text(String(item.description||''),56,y+6,{width:225});if(item.detail)doc.font('Helvetica').fontSize(8).fillColor('#526273').text(String(item.detail),56,doc.y+3,{width:225});doc.font('Helvetica').fillColor('#26384b').fontSize(8).text(item.unit||'kom',292,y+7,{width:38}).text(String(item.qty),338,y+7,{width:35,align:'right'}).text(pdfMoney(item.price),380,y+7,{width:65,align:'right'}).text(pdfMoney(net),455,y+7,{width:84,align:'right'});let note=`TVA ${Number(item.tax_rate)||0}%`;if(discount)note+=` · ${fr?'Remise':'Popust'} -${pdfMoney(discount)}`;doc.fillColor('#718096').fontSize(7).text(note,292,y+22,{width:247,align:'right'});doc.moveTo(50,y+h).lineTo(545,y+h).strokeColor('#e5eaf0').stroke();doc.y=y+h+4}ensure(150);const y=doc.y+8;doc.font('Helvetica-Bold').fillColor('#102f52').fontSize(9).text(fr?'CONDITIONS ET NOTES':'USLOVI I NAPOMENE',50,y,{width:230});doc.font('Helvetica').fillColor('#526273').fontSize(8).text([o.note,issuer.document_note].filter(Boolean).join('\n\n')||'—',50,y+17,{width:230});let ty=y;const totalLine=(label,val,bold=false)=>{doc.font(bold?'Helvetica-Bold':'Helvetica').fillColor(bold?'#102f52':'#526273').fontSize(bold?11:9).text(label,310,ty,{width:125}).text(pdfMoney(val),440,ty,{width:100,align:'right'});ty+=20};totalLine(fr?'Sous-total HT':'Međuzbir bez PDV-a',o.subtotal);if(Number(o.discount_amount)>0)totalLine(fr?'Remise':'Popust',-Number(o.discount_amount));totalLine(fr?'Total HT':'Ukupno bez PDV-a',Number(o.subtotal)-Number(o.discount_amount||0));totalLine('TVA',o.tax_amount);totalLine(fr?'Total TTC':'Ukupno s PDV-om',o.total,true);footer()}
app.get('/api/offers/:id/pdf',requireAuth,async(req,res)=>{try{const r=await pool.query('SELECT * FROM offers WHERE id=$1 AND company_id=$2',[req.params.id,req.user.company_id]),off=r.rows[0];if(!off)return res.status(404).json({error:'Ponuda nije pronađena.'});const snapshot=off.document_snapshot||await offerSnapshot(req.user.company_id,off);snapshot.offer={...(snapshot.offer||{}),...off,items:off.items};res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`${req.query.inline==='1'?'inline':'attachment'}; filename="ponuda-${off.no||off.id}.pdf"`);const doc=new PDFDocument({size:'A4',margin:50,bufferPages:true});doc.pipe(res);drawOfferPdf(doc,snapshot);doc.end()}catch(e){console.error(e);res.status(500).json({error:'PDF ponude nije moguće generisati.'})}});

app.get('/api/pdf/offer/:id', requireAuth, async (req, res) => {
  try {
    const r = await pool.query('SELECT * FROM offers WHERE id=$1 AND company_id=$2', [req.params.id, req.user.company_id]);
    const off = r.rows[0];
    if (!off) return res.status(404).json({ error: 'Ponuda nije pronađena.' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ponuda-${off.no || off.id}.pdf"`);
    const doc = new PDFDocument({ margin: 50 });
    doc.pipe(res);
    brandHeader(doc, `Ponuda ${off.no || ''}`);
    const companySettings = await pool.query('SELECT * FROM company_settings WHERE company_id=$1', [req.user.company_id]);
    const cfg = companySettings.rows[0] || {};
    if (cfg.company_name) kv(doc, 'Izdavalac:', cfg.company_name);
    if (cfg.tax_id) kv(doc, 'PDV broj:', cfg.tax_id);
    kv(doc, 'Klijent:', off.client);
    kv(doc, 'Datum ponude:', off.date);
    kv(doc, 'Važi do:', off.valid);
    kv(doc, 'Status:', off.status);
    doc.moveDown(0.6);
    doc.fontSize(13).fillColor('#111a3f').font('Helvetica-Bold').text(`Ukupan iznos: ${off.amount || '—'}`);
    doc.moveDown(2);
    doc.fontSize(9).fillColor('#8896a6').text(cfg.document_note || 'Ponuda vrijedi do naznačenog datuma. Za sva pitanja slobodno nas kontaktirajte.');
    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Generisanje PDF-a nije uspjelo.' });
  }
});

// ---------- Email slanje (radi sa pravim SMTP-om ako je podešen, inače simulira) ----------
app.post('/api/email/send', requireAuth, async (req, res) => {
  const { to, subject, message } = req.body || {};
  if (!to || !subject) return res.status(400).json({ error: 'Polja "to" i "subject" su obavezna.' });

  const hasSmtp = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS;
  if (!hasSmtp) {
    console.log('[EMAIL SIMULACIJA — SMTP nije podešen]', { to, subject, message });
    return res.json({ sent: false, simulated: true, note: 'SMTP nije podešen u OctaCloud postavkama, pa je email zabilježen u serverskim logovima umjesto stvarno poslan.' });
  }
  try {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to, subject, text: message || ''
    });
    res.json({ sent: true, simulated: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Slanje emaila nije uspjelo.' });
  }
});

// ---------- Serviranje frontenda (SPA) ----------
const distPath = path.join(__dirname, '..', 'dist');
app.use(express.static(distPath));
const workerOwnsJob=`j.company_id=$2 AND j.worker_id=$3`;
app.get('/api/worker/jobs/search',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Pretraga je dostupna samo radniku na terenu.'});const q=String(req.query.q||'').trim().replace(/\s+/g,' ');if(q.length<2)return res.json([]);const like=`%${q}%`;const r=await pool.query(`SELECT id,no,client,service,service_address,city,status,date,time,priority FROM jobs WHERE company_id=$1 AND worker_id=$2 AND (no ILIKE $3 OR client ILIKE $3 OR service ILIKE $3 OR service_address ILIKE $3 OR city ILIKE $3) ORDER BY CASE WHEN lower(no)=lower($4) THEN 0 ELSE 1 END,id DESC LIMIT 50`,[req.user.company_id,req.user.id,like,q]);res.json(r.rows)}catch(e){console.error(e);res.status(500).json({error:'Pretraga poslova trenutno nije dostupna.'})}});
app.get('/api/worker/company-contact',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Kontakt je dostupan samo radniku.'});const office=await pool.query(`SELECT name,email,phone FROM app_users WHERE company_id=$1 AND role='Kancelarija' AND status='Aktivan' ORDER BY id LIMIT 1`,[req.user.company_id]);const admin=office.rows[0]?null:(await pool.query(`SELECT name,email,phone FROM app_users WHERE company_id=$1 AND role='Administrator' AND status='Aktivan' ORDER BY id LIMIT 1`,[req.user.company_id])).rows[0],person=office.rows[0]||admin;await ensureWorkspaceSettings(req.user.company_id);const s=(await pool.query('SELECT phone,email FROM company_settings WHERE company_id=$1',[req.user.company_id])).rows[0]||{},contact=person?.phone||s.phone||person?.email||s.email||'';res.json({label:office.rows[0]?'Kontaktiraj kancelariju':'Kontaktiraj administratora',contact,href:contact.includes('@')?`mailto:${contact}`:contact?`tel:${contact.replace(/\s/g,'')}`:''})}catch(e){res.status(500).json({error:'Kontakt firme nije moguće učitati.'})}});
app.get('/api/my-day',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Ovaj pregled je dostupan samo radniku na terenu.'});const r=await pool.query(`SELECT j.*,c.phone client_phone,COALESCE(NULLIF(j.service_address,''),NULLIF(concat_ws(', ',NULLIF(c.address,''),NULLIF(c.postal_code,''),NULLIF(c.city,''),NULLIF(c.country,'')),''),NULLIF(j.city,''),'') intervention_address,(NULLIF(j.service_address,'') IS NULL AND NULLIF(c.address,'') IS NULL) address_is_city_only,COALESCE(cs.timezone,'Europe/Paris') timezone FROM jobs j LEFT JOIN clients c ON c.company_id=j.company_id AND lower(c.name)=lower(j.client) LEFT JOIN company_settings cs ON cs.company_id=j.company_id WHERE j.company_id=$1 AND j.worker_id=$2 ORDER BY to_date(nullif(regexp_replace(j.date,'[^0-9.]','','g'),''),'DD.MM.YYYY'),NULLIF(j.time,'')::time NULLS LAST,j.id`,[req.user.company_id,req.user.id]);res.json({timezone:r.rows[0]?.timezone||'Europe/Paris',jobs:r.rows})}catch(e){console.error(e);res.status(500).json({error:'Moj dan nije moguće učitati.'})}});
app.get('/api/my-day/jobs/:id',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Radni nalog je dostupan samo radniku.'});const r=await pool.query(`SELECT j.*,c.phone client_phone,COALESCE(NULLIF(j.service_address,''),NULLIF(concat_ws(', ',NULLIF(c.address,''),NULLIF(c.postal_code,''),NULLIF(c.city,''),NULLIF(c.country,'')),''),NULLIF(j.city,''),'') intervention_address,(NULLIF(j.service_address,'') IS NULL AND NULLIF(c.address,'') IS NULL) address_is_city_only,COALESCE(cs.timezone,'Europe/Paris') timezone FROM jobs j LEFT JOIN clients c ON c.company_id=j.company_id AND lower(c.name)=lower(j.client) LEFT JOIN company_settings cs ON cs.company_id=j.company_id WHERE j.id=$1 AND ${workerOwnsJob}`,[req.params.id,req.user.company_id,req.user.id]);if(!r.rows[0])return res.status(403).json({error:'Ovaj radni nalog nije dodijeljen vama.'});const ev=await pool.query('SELECT event_type,created_at FROM job_events WHERE company_id=$1 AND job_id=$2 ORDER BY created_at',[req.user.company_id,req.params.id]);res.json({...r.rows[0],events:ev.rows})}catch(e){console.error(e);res.status(500).json({error:'Radni nalog nije moguće učitati.'})}});
async function workerTransition(req,res,target){const client=await pool.connect();try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Samo dodijeljeni radnik može mijenjati tok intervencije.'});await client.query('BEGIN');const expected=target==='U toku'?['Novi','Zakazano']:['U toku'],event=target==='U toku'?'started':'completed',stamp=target==='U toku'?'started_at=now()':'completed_at=now()';const r=await client.query(`UPDATE jobs j SET status=$1,${stamp} WHERE j.id=$2 AND j.company_id=$3 AND j.worker_id=$4 AND j.status=ANY($5::text[]) RETURNING j.*`,[target,req.params.id,req.user.company_id,req.user.id,expected]);if(!r.rows[0]){await client.query('ROLLBACK');return res.status(403).json({error:target==='U toku'?'Posao nije vaš, već je pokrenut ili je završen/otkazan.':'Samo vlastiti posao sa statusom U toku možete završiti.'})}await client.query(`INSERT INTO job_events(company_id,job_id,actor_user_id,event_type) VALUES($1,$2,$3,$4)`,[req.user.company_id,req.params.id,req.user.id,event]);await client.query('COMMIT');await createCompanyNotification(req.user.company_id,{type:'job_status',title:'Status posla je promijenjen',message:`${r.rows[0].no||''} · ${r.rows[0].client||''} · ${target}`,targetPage:'Poslovi',targetId:r.rows[0].id});res.json(r.rows[0])}catch(e){await client.query('ROLLBACK');console.error(e);res.status(500).json({error:'Status posla nije sačuvan. Pokušajte ponovo.'})}finally{client.release()}}
app.post('/api/my-day/jobs/:id/start',requireAuth,(req,res)=>workerTransition(req,res,'U toku'));
app.put('/api/my-day/jobs/:id/work-log',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Samo dodijeljeni radnik može evidentirati rad.'});const photos=Array.isArray(req.body.photos)?req.body.photos.slice(0,6).filter(x=>typeof x==='string'&&x.startsWith('data:image/')&&x.length<3000000):[];const materials=Array.isArray(req.body.materials)?req.body.materials.map(x=>({stock_id:Number(x.stock_id),quantity:Number(x.quantity)})).filter(x=>x.stock_id&&x.quantity>0):[];const r=await pool.query(`UPDATE jobs j SET work_note=$1,work_photos=$2::jsonb,materials_used=$3::jsonb WHERE j.id=$4 AND ${workerOwnsJob} AND j.status='U toku' RETURNING j.*`,[String(req.body.note||'').slice(0,5000),JSON.stringify(photos),JSON.stringify(materials),req.params.id,req.user.company_id,req.user.id]);if(!r.rows[0])return res.status(403).json({error:'Rad možete evidentirati samo na svom poslu koji je u toku.'});res.json(r.rows[0])}catch(e){console.error(e);res.status(500).json({error:'Evidencija rada nije sačuvana.'})}});
app.post('/api/my-day/jobs/:id/complete',requireAuth,async(req,res)=>{const client=await pool.connect();try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Samo dodijeljeni radnik može završiti posao.'});await client.query('BEGIN');const locked=await client.query(`SELECT j.* FROM jobs j WHERE j.id=$1 AND ${workerOwnsJob} FOR UPDATE`,[req.params.id,req.user.company_id,req.user.id]);const j=locked.rows[0];if(!j||j.status!=='U toku'){await client.query('ROLLBACK');return res.status(409).json({error:'Posao je već završen ili nije u toku.'})}const photos=Array.isArray(req.body?.photos)?req.body.photos.slice(0,6).filter(x=>typeof x==='string'&&x.startsWith('data:image/')&&x.length<3000000):(Array.isArray(j.work_photos)?j.work_photos:[]),materials=Array.isArray(req.body?.materials)?req.body.materials.map(x=>({stock_id:Number(x.stock_id),quantity:Number(x.quantity)})).filter(x=>x.stock_id&&x.quantity>0):(Array.isArray(j.materials_used)?j.materials_used:[]),note=req.body?.note===undefined?String(j.work_note||''):String(req.body.note||'').slice(0,5000);for(const m of materials){const s=await client.query('SELECT * FROM stock WHERE id=$1 AND company_id=$2 FOR UPDATE',[Number(m.stock_id),req.user.company_id]);if(!s.rows[0]||Number(s.rows[0].stock)<Number(m.quantity))throw new Error('Nema dovoljno materijala na zalihi.');const next=Number(s.rows[0].stock)-Number(m.quantity),status=next<=0?'Nema na stanju':next<=Number(s.rows[0].min)?'Niska zaliha':'Dostupno';await client.query('UPDATE stock SET stock=$1,status=$2 WHERE id=$3 AND company_id=$4',[next,status,m.stock_id,req.user.company_id])}const done=await client.query(`UPDATE jobs SET work_note=$1,work_photos=$2::jsonb,materials_used=$3::jsonb,status='Završeno',completed_at=now() WHERE id=$4 AND company_id=$5 AND status='U toku' RETURNING *`,[note,JSON.stringify(photos),JSON.stringify(materials),req.params.id,req.user.company_id]);if(!done.rows[0])throw new Error('Posao je već završen ili nije u toku.');const plan=await client.query('SELECT * FROM maintenance WHERE company_id=$1 AND current_job_id=$2 FOR UPDATE',[req.user.company_id,req.params.id]);if(plan.rows[0]){const months=Math.max(1,parseInt(plan.rows[0].cycle)||12);const baseStr=plan.rows[0].next||plan.rows[0].first_service_date;const dm=String(baseStr||'').match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);const base=dm?new Date(+dm[3],+dm[2]-1,+dm[1]):new Date();const nextDate=new Date(base.getFullYear(),base.getMonth()+months,base.getDate());const nextStr=`${String(nextDate.getDate()).padStart(2,'0')}.${String(nextDate.getMonth()+1).padStart(2,'0')}.${nextDate.getFullYear()}.`;await client.query(`UPDATE maintenance SET last_service=now(),completed_at=now(),next=$1,current_job_id=NULL,status='Aktivan' WHERE id=$2 AND company_id=$3`,[nextStr,plan.rows[0].id,req.user.company_id])}await client.query(`INSERT INTO job_events(company_id,job_id,actor_user_id,event_type) SELECT $1,$2,$3,'completed' WHERE NOT EXISTS(SELECT 1 FROM job_events WHERE company_id=$1 AND job_id=$2 AND event_type='completed')`,[req.user.company_id,req.params.id,req.user.id]);await client.query('COMMIT');await createCompanyNotification(req.user.company_id,{type:'job_status',title:'Posao je završen',message:`${done.rows[0].no||''} · ${done.rows[0].client||''} · Završeno`,targetPage:'Poslovi',targetId:done.rows[0].id});res.json(done.rows[0])}catch(e){await client.query('ROLLBACK');console.error(e);res.status(409).json({error:e.message||'Posao nije završen.'})}finally{client.release()}});
app.get('/api/schedule-change-requests',requireAuth,async(req,res)=>{try{const worker=req.user.role==='Radnik na terenu';if(!worker&&!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Nemate pristup zahtjevima termina.'});const r=await pool.query(`SELECT scr.*,j.no,j.client,j.service,j.date current_date,j.time current_time,u.name requested_by_name FROM schedule_change_requests scr JOIN jobs j ON j.id=scr.job_id JOIN app_users u ON u.id=scr.requested_by WHERE scr.company_id=$1 ${worker?'AND scr.requested_by=$2':''} ORDER BY scr.created_at DESC`,worker?[req.user.company_id,req.user.id]:[req.user.company_id]);res.json(r.rows)}catch(e){res.status(500).json({error:'Zahtjeve nije moguće učitati.'})}});
function isValidEUDate(s){const m=String(s||'').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\.?$/);if(!m)return false;const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);if(month<1||month>12||day<1||day>31||year<1900||year>2200)return false;const d=new Date(year,month-1,day);return d.getFullYear()===year&&d.getMonth()===month-1&&d.getDate()===day}
function isValidEUTime(s){const m=String(s||'').match(/^(\d{1,2}):(\d{2})$/);if(!m)return false;const hour=Number(m[1]),minute=Number(m[2]);return hour>=0&&hour<=23&&minute>=0&&minute<=59}
app.post('/api/my-day/jobs/:id/schedule-change',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Samo radnik može poslati zahtjev.'});const reason=String(req.body.reason||'').trim();if(!reason)return res.status(400).json({error:'Razlog je obavezan.'});const proposedDate=req.body.proposed_date?String(req.body.proposed_date).trim():null,proposedTime=req.body.proposed_time?String(req.body.proposed_time).trim():null;if(proposedDate&&!isValidEUDate(proposedDate))return res.status(400).json({error:'Predloženi datum nije stvaran kalendarski datum. Koristite format DD.MM.YYYY.'});if(proposedTime&&!isValidEUTime(proposedTime))return res.status(400).json({error:'Predloženo vrijeme nije ispravno. Sat mora biti 00–23, a minuta 00–59.'});const own=await pool.query(`SELECT j.id FROM jobs j WHERE j.id=$1 AND ${workerOwnsJob} AND j.status IN ('Novi','Zakazano')`,[req.params.id,req.user.company_id,req.user.id]);if(!own.rows[0])return res.status(403).json({error:'Zahtjev možete poslati samo za svoj zakazani posao.'});const r=await pool.query(`INSERT INTO schedule_change_requests(company_id,job_id,requested_by,reason,proposed_date,proposed_time) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[req.user.company_id,req.params.id,req.user.id,reason,proposedDate,proposedTime]);res.status(201).json(r.rows[0])}catch(e){if(e.code==='23505')return res.status(409).json({error:'Za ovaj posao već postoji otvoren zahtjev.'});res.status(500).json({error:'Zahtjev nije sačuvan.'})}});
app.post('/api/schedule-change-requests/:id/approve',requireAuth,async(req,res)=>{const client=await pool.connect();try{if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Samo kancelarija ili administrator mogu potvrditi promjenu.'});await client.query('BEGIN');const q=await client.query(`SELECT * FROM schedule_change_requests WHERE id=$1 AND company_id=$2 AND status='Otvoren' FOR UPDATE`,[req.params.id,req.user.company_id]);const x=q.rows[0];if(!x)throw new Error('Zahtjev više nije otvoren.');const jobRow=await client.query('SELECT * FROM jobs WHERE id=$1 AND company_id=$2 FOR UPDATE',[x.job_id,req.user.company_id]);const job=jobRow.rows[0];if(!job||job.status==='Otkazano'||String(job.worker_id||'')!==String(x.requested_by)){const reason=!job?'Posao više ne postoji.':job.status==='Otkazano'?'posao je u međuvremenu otkazan':'posao je u međuvremenu dodijeljen drugom radniku';await client.query(`UPDATE schedule_change_requests SET status='Odbijen',resolved_by=$1,resolved_at=now() WHERE id=$2`,[req.user.id,x.id]);if(job)await client.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'schedule_response','Zahtjev za promjenu termina je zastario',$3,'Poslovi',$4)`,[req.user.company_id,x.requested_by,`${job.no||''} · ${reason}`,String(x.job_id)]);await client.query('COMMIT');return res.status(409).json({error:`Zahtjev je zastario: ${reason}. Stari prijedlog termina nije primijenjen.`})}if((x.proposed_date&&!isValidEUDate(x.proposed_date))||(x.proposed_time&&!isValidEUTime(x.proposed_time)))throw new Error('Predloženi termin nije stvaran kalendarski datum/vrijeme. Zahtjev nije primijenjen.');const updated=await client.query('UPDATE jobs SET date=COALESCE($1,date),time=COALESCE($2,time) WHERE id=$3 AND company_id=$4 RETURNING *',[x.proposed_date,x.proposed_time,x.job_id,req.user.company_id]);await client.query(`UPDATE schedule_change_requests SET status='Odobren',resolved_by=$1,resolved_at=now() WHERE id=$2`,[req.user.id,x.id]);const j=updated.rows[0];await client.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'schedule_response','Zahtjev za promjenu termina je odobren',$3,'Poslovi',$4)`,[req.user.company_id,x.requested_by,`${j?.no||''} · novi termin ${j?.date||''} ${j?.time||''}`.trim(),String(x.job_id)]);await client.query('COMMIT');res.json({ok:true,job_id:x.job_id})}catch(e){await client.query('ROLLBACK');res.status(409).json({error:e.message})}finally{client.release()}});
app.post('/api/schedule-change-requests/:id/reject',requireAuth,async(req,res)=>{const client=await pool.connect();try{if(!['Administrator','Kancelarija'].includes(req.user.role))return res.status(403).json({error:'Samo kancelarija ili administrator mogu odbiti zahtjev.'});await client.query('BEGIN');const q=await client.query(`SELECT scr.*,j.no FROM schedule_change_requests scr JOIN jobs j ON j.id=scr.job_id AND j.company_id=scr.company_id WHERE scr.id=$1 AND scr.company_id=$2 AND scr.status='Otvoren' FOR UPDATE OF scr`,[req.params.id,req.user.company_id]);const x=q.rows[0];if(!x)throw new Error('Zahtjev više nije otvoren.');await client.query(`UPDATE schedule_change_requests SET status='Odbijen',resolved_by=$1,resolved_at=now() WHERE id=$2`,[req.user.id,x.id]);const reason=String(req.body?.reason||'').trim().slice(0,300);await client.query(`INSERT INTO notifications(company_id,user_id,type,title,message,target_page,target_id) VALUES($1,$2,'schedule_response','Zahtjev za promjenu termina je odbijen',$3,'Poslovi',$4)`,[req.user.company_id,x.requested_by,`${x.no||''}${reason?` · ${reason}`:''}`.trim(),String(x.job_id)]);await client.query('COMMIT');res.json({ok:true})}catch(e){await client.query('ROLLBACK');res.status(409).json({error:e.message})}finally{client.release()}});
app.get('/api/my-day/jobs/:id/pdf',requireAuth,async(req,res)=>{try{if(req.user.role!=='Radnik na terenu')return res.status(403).json({error:'Ovaj radni nalog nije dostupan.'});const r=await pool.query(`SELECT j.*,COALESCE(NULLIF(j.service_address,''),NULLIF(concat_ws(', ',NULLIF(c.address,''),NULLIF(c.postal_code,''),NULLIF(c.city,''),NULLIF(c.country,'')),''),NULLIF(j.city,''),'') intervention_address FROM jobs j LEFT JOIN clients c ON c.company_id=j.company_id AND lower(c.name)=lower(j.client) WHERE j.id=$1 AND ${workerOwnsJob}`,[req.params.id,req.user.company_id,req.user.id]);const j=r.rows[0];if(!j)return res.status(403).json({error:'Ovaj radni nalog nije dodijeljen vama.'});res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`attachment; filename="radni-nalog-${j.no||j.id}.pdf"`);const doc=new PDFDocument({margin:50});doc.pipe(res);brandHeader(doc,`Radni nalog ${j.no||''}`);kv(doc,'Klijent:',j.client);kv(doc,'Usluga:',j.service);kv(doc,'Termin:',`${j.date||'—'} ${j.time||''}`);kv(doc,'Adresa intervencije:',j.intervention_address||'Tačna adresa nije unesena');kv(doc,'Radnik:',j.worker);kv(doc,'Status:',j.status);if(j.description)kv(doc,'Opis:',j.description);doc.end()}catch(e){console.error(e);res.status(500).json({error:'Radni nalog nije moguće generisati.'})}});
app.get('/api/material-requests', requireAuth, async(req,res)=>{try{const r=await pool.query(`SELECT mr.*,s.code,COALESCE(s.name,mr.requested_name) name,COALESCE(s.unit,mr.requested_unit) unit,j.no job_no FROM material_requests mr LEFT JOIN stock s ON s.id=mr.stock_id LEFT JOIN jobs j ON j.id=mr.job_id WHERE mr.company_id=$1 ORDER BY mr.id DESC`,[req.user.company_id]);res.json(r.rows)}catch(e){res.status(500).json({error:'Zahtjeve nije moguće učitati.'})}});
app.post('/api/material-requests', requireAuth, async(req,res)=>{try{const qRaw=String(req.body.quantity??'').trim(),q=Number(qRaw),stockId=req.body.stock_id?Number(req.body.stock_id):null,name=String(req.body.requested_name||'').trim(),unit=String(req.body.requested_unit||'').trim();if(!(q>0))return res.status(400).json({error:'Potrebna količina mora biti veća od nule.'});let finalUnit=unit;if(stockId){const item=await pool.query('SELECT id,unit FROM stock WHERE id=$1 AND company_id=$2',[stockId,req.user.company_id]);if(!item.rows[0])return res.status(404).json({error:'Artikal nije pronađen.'});finalUnit=item.rows[0].unit}else if(!name||!unit)return res.status(400).json({error:'Za artikal koji nije u evidenciji unesite naziv i jedinicu mjere.'});if(finalUnit==='kom'&&!/^\d+$/.test(qRaw))return res.status(400).json({error:'Za jedinicu "kom" količina mora biti cijeli broj veći od nule.'});if(finalUnit!=='kom'&&!/^\d+(\.\d{1,3})?$/.test(qRaw))return res.status(400).json({error:'Količina ima previše decimala za odabranu jedinicu mjere (najviše 3).'});let jobId=null,jobLabel='';if(req.body.job_id){const job=await pool.query('SELECT id,no,client FROM jobs WHERE id=$1 AND company_id=$2',[req.body.job_id,req.user.company_id]);if(!job.rows[0])return res.status(400).json({error:'Odabrani posao ne pripada ovoj firmi.'});jobId=job.rows[0].id;jobLabel=`${job.rows[0].no||''} · ${job.rows[0].client||''}`.trim()}const r=await pool.query(`INSERT INTO material_requests(company_id,stock_id,quantity,requested_name,requested_unit,job_id,job_label,note,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[req.user.company_id,stockId,q,stockId?'':name,stockId?'':unit,jobId,jobLabel,String(req.body.note||'').slice(0,2000),req.user.id]);res.status(201).json(r.rows[0])}catch(e){console.error(e);res.status(500).json({error:'Zahtjev nije sačuvan.'})}});
app.post('/api/stock/:id/receive', requireAuth, async(req,res)=>{const client=await pool.connect();try{if(req.user.role!=='Administrator')return res.status(403).json({error:'Samo administrator može evidentirati prijem robe.'});const q=Number(req.body.quantity);if(!(q>0))return res.status(400).json({error:'Primljena količina mora biti veća od nule.'});await client.query('BEGIN');const item=await client.query('SELECT * FROM stock WHERE id=$1 AND company_id=$2 FOR UPDATE',[req.params.id,req.user.company_id]);if(!item.rows[0])throw new Error('Artikal nije pronađen.');const next=Number(item.rows[0].stock)+q,stat=next<=0?'Nema na stanju':next<=Number(item.rows[0].min)?'Niska zaliha':'Dostupno';const updated=await client.query('UPDATE stock SET stock=$1,status=$2 WHERE id=$3 AND company_id=$4 RETURNING *',[next,stat,req.params.id,req.user.company_id]);if(req.body.request_id){const claimed=await client.query(`UPDATE material_requests SET status='Primljen',received_quantity=$1,received_by=$2,received_at=now() WHERE id=$3 AND company_id=$4 AND stock_id=$5 AND status='Otvoren' RETURNING id`,[q,req.user.id,req.body.request_id,req.user.company_id,req.params.id]);if(!claimed.rows[0])throw new Error('Zahtjev više nije otvoren ili ne pripada artiklu.')}await client.query('COMMIT');res.json(updated.rows[0])}catch(e){await client.query('ROLLBACK');res.status(409).json({error:e.message||'Prijem robe nije evidentiran.'})}finally{client.release()}});

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Ruta nije pronađena.' });
  res.sendFile(path.join(distPath, 'index.html'));
});

const port = parseInt(process.env.PORT, 10) || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`TeloPak Flux server sluša na portu ${port}`);
});
