import fs from'node:fs';import assert from'node:assert/strict';
const ui=fs.readFileSync('src/Modules.jsx','utf8');
const start=ui.indexOf('function JobForm({data,close,save,workers:providedWorkers})');
const fn=ui.slice(start,start+2600);
// submitting.current=true mora biti postavljen TEK nakon validacije, nikad prije.
const trueIdx=fn.indexOf('submitting.current=true');
const firstValidation=fn.indexOf("setError('Nije moguće zakazati termin u prošlosti.')");
const secondValidation=fn.indexOf('su obavezni.');
assert(trueIdx>firstValidation&&trueIdx>secondValidation,'submitting.current=true mora doći nakon obje validacije, ne prije njih');
// finally blok mora resetovati i busy i submitting.current, za SVAKI pokušaj (uspjeh ili greška).
const finallyIdx=fn.indexOf('finally{setBusy(false);submitting.current=false}');
assert(finallyIdx>trueIdx,'finally mora resetovati submitting.current nakon stvarnog pokušaja spremanja — inače ponovni klik nakon greške nečujno ne radi ništa');
// Ranija dva early-return puta ne smiju više sama rješavati submitting.current (sada je to finally posao).
assert(!fn.includes("setError('Nije moguće zakazati termin u prošlosti.');submitting.current=false;return"),'Validacija datuma ne treba ručno gasiti zastavicu — submitting.current se postavlja kasnije');
console.log('Job form resubmit-after-error test passed');
