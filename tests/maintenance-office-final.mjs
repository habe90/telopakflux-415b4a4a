import fs from'node:fs';import assert from'node:assert/strict';const ui=fs.readFileSync('src/Modules.jsx','utf8'),server=fs.readFileSync('server/index.js','utf8'),app=fs.readFileSync('src/App.jsx','utf8');
// 1. Jasne akcije s brojem povezanog naloga
assert(ui.includes("hasActiveJob?`Otvori nalog${linkedJob?.no?` ${linkedJob.no}`:''}`:'Zakaži servis'"),'Akcija mora prikazati broj povezanog naloga kad postoji aktivan nalog');
assert(ui.includes('<Actions text onView={()=>setModal({type:\'view\',data:x})}'),'Akcije moraju imati tekstualne nazive kao u Klijentima');
// 2. Otkazan nalog ne smije trajno blokirati ponovno zakazivanje ciklusa
assert(server.includes("await pool.query('UPDATE maintenance SET current_job_id=NULL WHERE company_id=$1 AND current_job_id=$2',[req.user.company_id,req.params.id]);"),'Otkazivanje posla mora osloboditi povezani servisni ciklus za ponovno zakazivanje');
// 3. Kalendarsko pravilo: naredni rok = prethodni planirani termin + ciklus, ne datum stvarnog završetka
assert(!server.includes("next=to_char((CURRENT_DATE+($1||' months')::interval)"),'Naredni rok ne smije se računati od datuma stvarnog završetka');
assert(server.includes('const baseStr=plan.rows[0].next||plan.rows[0].first_service_date;'),'Naredni rok mora polaziti od prethodno planiranog termina');
// Obrazac: uređivanje ne smije vraćati rok na originalni prvi termin
assert(ui.includes("const dateField=data.id?'next':'first_service_date';"));
assert(ui.includes("await save(data.id?{...f,next:f.next}:{...f,first_service_date:f.first_service_date,next:f.first_service_date})"));
assert(ui.includes('Planirano naredno ponavljanje:'));
// 4. Brojači prema vremenskoj zoni firme i stvaran datum završetka
assert(ui.includes("const companyToday=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());"));
assert(ui.includes("return new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric'}).format(new Date(d))===companyYear"),'Obavljeni servisi moraju se računati prema stvarnom datumu završetka, ne broju planova sa pogrešnim statusom');
assert(app.includes("'Održavanje':<MaintenanceModule role={profile?.role} openIntent={recordIntent} onIntentHandled={()=>setRecordIntent(null)} timezone={companyTimezone}/>"));
console.log('Maintenance office final tests passed');