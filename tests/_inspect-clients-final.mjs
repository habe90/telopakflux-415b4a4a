import fs from'node:fs';
for(const [file,markers] of Object.entries({'src/Modules.jsx':['function ClientsModule','addedThisMonth','openClientNames','Izvezi PDF'],'server/index.js':["app.get('/api/clients/summary'","app.get('/api/clients'","app.patch('/api/clients/:id/archive'"],'scripts/migrate.js':['CREATE TABLE IF NOT EXISTS clients','ALTER TABLE clients']})){
 const s=fs.readFileSync(file,'utf8');console.log(`\n--- ${file} ---`);for(const marker of markers){const i=s.indexOf(marker);console.log(`\n### ${marker} @ ${i}\n`,i<0?'NOT FOUND':s.slice(Math.max(0,i-500),i+4000));}
}