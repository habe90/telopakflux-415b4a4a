import fs from'node:fs';import assert from'node:assert/strict';
const ui=fs.readFileSync('src/Modules.jsx','utf8'),server=fs.readFileSync('server/index.js','utf8'),mig=fs.readFileSync('scripts/migrate.js','utf8'),app=fs.readFileSync('src/App.jsx','utf8');

// Kritičan nalaz: jobs.client_id kolona i serverska validacija vlasništva.
assert(mig.includes('ALTER TABLE jobs ADD COLUMN IF NOT EXISTS client_id int REFERENCES clients(id)'),'jobs.client_id mora postojati — JobForm ga šalje pri svakom odabiru klijenta');
assert((server.match(/Odabrani klijent ne pripada ovoj firmi\./g)||[]).length>=2,'I kreiranje i izmjena posla moraju provjeriti da client_id pripada firmi');

// Adresa intervencije u redu, s fallback tekstom.
assert(ui.includes("x.service_address||x.city||'Adresa nije unesena'"),'Adresa mora imati jasan fallback tekst umjesto crtice');

// Termin prošao — koristi vremensku zonu firme, samo za Novi/Zakazano.
assert(ui.includes("isPastDue=x=>['Novi','Zakazano'].includes(x.status)&&jobDateKey(x)<companyMoment"),'Termin prošao mora biti ograničen na Novi/Zakazano prema vremenu firme');
assert(ui.includes('{isPastDue(x)&&<span className="field-overdue-badge">Termin prošao</span>}'));

// Jasne akcije s tekstom, kao u Klijentima.
assert(ui.includes('<Actions text onView={()=>setSelected(x)} onEdit={()=>setModal({type:\'form\',data:x})}'),'Akcije u Poslovima moraju imati tekstualne oznake poput Klijenata');
assert(ui.includes('<Ban/><span>Otkaži</span>'));

// Broj posla i ime klijenta kao zasebni, ispravno izolovani klikovi.
assert(ui.includes('className="job-no-link"')&&ui.includes("e.stopPropagation();setSelected(x);navigateApp('Poslovi'"));
assert(ui.includes('className="client-name-link" onClick={e=>{e.stopPropagation();x.client_id?openClient?.(x.client_id):null}}'));

// Otkazivanje: potvrda s brojem i klijentom, te prikaz greške pri neuspjehu (npr. ponovljeni klik).
assert(ui.includes('<h3>Otkazati {modal.data.no} · {modal.data.client}?</h3>'));
assert(ui.includes("setModal(current=>({...current,error:e.message||'Posao nije otkazan.'}))"));

// Prosljeđivanje vremenske zone i funkcije za otvaranje klijenta iz AppShell-a.
assert(app.includes("<JobsModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone} openClient={id=>"));
console.log('Office jobs table final tests passed');
