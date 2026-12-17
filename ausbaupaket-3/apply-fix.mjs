#!/usr/bin/env node
// Farbatlas Ausbaupaket 3: fail-closed, strukturtreues Merge; keine Git-Befehle, keine Datenmigration.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const source=path.join(path.dirname(fileURLToPath(import.meta.url)),'payload');
const argv=process.argv.slice(2);
const value=flag=>{const i=argv.indexOf(flag);return i>=0?argv[i+1]:null;};
const root=path.resolve(value('--target')||process.cwd());
const dry=argv.includes('--dry-run');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const files=['observation-review-client.js','netlify/functions/observation-reviews.mjs',
  'netlify/functions/lib/observation-review-utils.mjs','test/observation-review.test.mjs'];
const changed=['index.html','inject-v10.mjs','farbatlas-sw.js','netlify/functions/student-observations.mjs'];
const required=['package.json','index.html','inject-v10.mjs','farbatlas-sw.js','netlify/functions/student-observations.mjs',
  'netlify/functions/lib/student-observation-utils.mjs','netlify/functions/lib/excursion-utils.mjs','netlify/functions/lib/course-utils.mjs',
  'excursions-client.js','student-workspace.js'];
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const fail=message=>{throw Error(message);};
function replaceOne(s,oldValue,newValue,label){
  if(!s.includes(oldValue))fail(`Projektstruktur weicht ab (${label}). Installation abgebrochen; kein Bestand überschrieben.`);
  if(s.indexOf(oldValue)!==s.lastIndexOf(oldValue))fail(`Nicht eindeutige Struktur (${label}).`);
  return s.replace(oldValue,newValue);
}
function transform(name,s){
  if(name==='index.html'){
    const tag='<script src="/observation-review-client.js"></script>';
    if(s.includes(tag))return s;
    if(!s.includes('<script src="/student-workspace.js"></script>'))fail('Schülerarbeitsplatz-Einbindung nicht gefunden.');
    return replaceOne(s,'<script src="/student-workspace.js"></script>', '<script src="/student-workspace.js"></script>'+tag,'index.html');
  }
  if(name==='inject-v10.mjs'){
    const str="  '<script src=\"/observation-review-client.js\"></script>',";
    if(s.includes(str))return s;
    return replaceOne(s,"  '<script src=\"/student-workspace.js\"></script>',", "  '<script src=\"/student-workspace.js\"></script>',\n"+str,'inject-v10.mjs');
  }
  if(name==='farbatlas-sw.js'){
    if(!s.includes("'/student-workspace.js',"))fail('SW-Shell nicht gefunden.');
    if(!s.includes("'/observation-review-client.js',"))s=replaceOne(s,"  '/student-workspace.js',", "  '/student-workspace.js',\n  '/observation-review-client.js',",'SW-Shell');
    if(!s.includes("'/observation-review-client.js'"+','))fail('SW-Referenz fehlt.');
    const match=s.match(/const CACHE = '([^']+)';/);
    if(!match)fail('SW-Cache-Kennung nicht erkannt.');
    if(!match[1].endsWith('-course-review-p3'))s=replaceOne(s,match[0],"const CACHE = '"+match[1]+"-course-review-p3';",'SW-Cache');
    const appMarker="'/student-workspace.js',";
    // separate isApplicationCode predicate (on one line) must also use network-first fallback for new code.
    const at=s.indexOf('const isApplicationCode =');if(at<0)fail('SW-Cache-Strategie nicht erkannt.');
    if(!s.slice(at).includes("'/observation-review-client.js'")){
      const a=s.slice(0,at),b=s.slice(at);
      s=a+replaceOne(b,appMarker,"'/student-workspace.js', '/observation-review-client.js',",'SW-Netzwerkstrategie');
    }
    return s;
  }
  if(name==='netlify/functions/student-observations.mjs'){
    if(s.includes('P3_REVIEW_GUARD'))return s;
    // Additive guard for existing student mutation: reviewed/freed entries may not be silently changed.
    const anchor="      if (item.data.teamId!==actor.team.id) throw new ExcursionError('Fremde Teambeobachtung.',403);";
    const add="\n      // P3_REVIEW_GUARD: freigegebene/korrigierte Teambeobachtungen schützen.\n      if (['freigegeben','korrigiert'].includes(item.data.review?.status))\n        throw new ExcursionError('Beobachtung wird von der Kursleitung geprüft oder ist freigegeben. Bitte Kursleitung kontaktieren.',409);";
    s=replaceOne(s,anchor,anchor+add,'Beobachtungs-Sperre');
    const next="      const next={...item.data,revision:item.data.revision+1,updatedAt:new Date().toISOString()};";
    // After release withdrawal edits can resume; invalidate older correction while keeping history.
    const patched=next+"\n      if (next.review?.status==='in_pruefung') next.review={status:'offen',history:next.review.history||[],updatedAt:next.updatedAt};";
    s=replaceOne(s,next,patched,'Beobachtungs-Fortsetzung');
    return s;
  }
  fail('Unbekannte Zieldatei '+name);
}
function install(){
  if(!fs.existsSync(root)||!fs.statSync(root).isDirectory())fail('Projektordner fehlt: '+root);
  for(const f of required){
    const target=path.join(root,f);
    if(!fs.existsSync(target))fail('Kein kompatibler Farbatlas-Projektordner: '+f+' fehlt.');
    if(fs.lstatSync(target).isSymbolicLink()||!fs.statSync(target).isFile())fail('Ungültige oder verlinkte Projektdatei: '+f);
  }
  for(const f of [...files,...changed]){
    let dir=path.dirname(path.join(root,f));
    while(dir.startsWith(root+path.sep)){
      if(fs.existsSync(dir)&&fs.lstatSync(dir).isSymbolicLink())fail('Verlinkter Zielordner nicht erlaubt: '+dir);
      if(dir===root)break;dir=path.dirname(dir);
    }
  }
  if(path.resolve(root)===path.resolve(source))fail('Projektziel darf nicht der Paket-Payload-Ordner sein.');
  const pkg=JSON.parse(read('package.json'));
  if(!pkg.scripts?.build||!pkg.scripts?.test||!String(pkg.dependencies?.['@netlify/blobs']||''))fail('Abweichende package.json: Installation nicht sicher.');
  const plan=[];
  for(const f of changed){const old=fs.readFileSync(path.join(root,f));const output=Buffer.from(transform(f,old.toString('utf8')));
    if(!old.equals(output))plan.push({name:f,before:old,after:output,existing:true});}
  for(const f of files){const bytes=fs.readFileSync(path.join(source,f));const destination=path.join(root,f);
    if(fs.existsSync(destination)){
      if(fs.lstatSync(destination).isSymbolicLink()||!fs.statSync(destination).isFile())fail('Ungültige oder verlinkte Paketdatei: '+f);
      if(hash(fs.readFileSync(destination))!==hash(bytes))fail('Vorhandene, abweichende Paketdatei: '+f+' – nicht überschrieben.');
    }else plan.push({name:f,after:bytes,existing:false});}
  console.log('Farbatlas Ausbaupaket 3 · Projekt:',root);
  console.log('Geplante Änderungen:',plan.length||'keine (bereits installiert)');
  for(const p of plan)console.log(' ',p.existing?'ANPASSEN':'NEU',p.name);
  if(dry){console.log('Nur Prüfung; keine Dateien geschrieben.');return;}
  if(!plan.length){console.log('Bereits installiert; keine Änderungen.');return;}
  const backupDir=path.join(root,'.farbatlas-backups','course-review-p3-'+new Date().toISOString().replace(/[:.]/g,'-'));
  fs.mkdirSync(backupDir,{recursive:true});
  const manifest={version:'course-review-p3',createdAt:new Date().toISOString(),changed:plan.map(p=>({path:p.name,oldHash:p.existing?hash(p.before):null,newHash:hash(p.after),wasPresent:p.existing}))};
  fs.writeFileSync(path.join(backupDir,'manifest.json'),JSON.stringify(manifest,null,2));
  for(const p of plan.filter(p=>p.existing)){const dest=path.join(backupDir,p.name);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,p.before,{flag:'wx'});}
  const applied=[];
  try{
    // Verify not modified after preflight.
    for(const p of plan)if(p.existing&&hash(fs.readFileSync(path.join(root,p.name)))!==hash(p.before))fail('Datei hat sich verändert: '+p.name);
    for(const p of plan){const dst=path.join(root,p.name);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.writeFileSync(dst,p.after,{flag:p.existing?'w':'wx'});applied.push(p);}
    const scripts=[...new Set(plan.filter(p=>/\.(m?js)$/.test(p.name)).map(p=>p.name))];
    for(const f of scripts){const child=spawnSync(process.execPath,['--check',f],{cwd:root,encoding:'utf8'});
      if(child.status!==0)fail('Syntaxprüfung fehlgeschlagen: '+f+' '+child.stderr);}
    const tested=spawnSync(process.execPath,['--test','test/observation-review.test.mjs'],{cwd:root,encoding:'utf8',timeout:60000});
    if(tested.status!==0)fail('Workflow-Tests fehlgeschlagen: '+(tested.stderr||tested.stdout).slice(-3500));
    fs.writeFileSync(path.join(backupDir,'INSTALLATION_ERFOLGREICH.txt'),`Ausbaupaket 3 installiert ${new Date().toISOString()}\nTests erfolgreich\n`);
    console.log('Installation + Syntax- und Workflow-Tests erfolgreich. Backup:',backupDir);
  }catch(error){
    for(const p of applied.reverse()){
      const dest=path.join(root,p.name);
      if(hash(fs.readFileSync(dest))!==hash(p.after)){console.error('KONFLIKT beim Rollback; manuell aus Backup wiederherstellen:',p.name);continue;}
      if(p.existing)fs.writeFileSync(dest,p.before);else fs.unlinkSync(dest);
    }
    throw error;
  }
}
try{install();}catch(error){console.error('INSTALLATION ABGEBROCHEN:',error.message);process.exitCode=1;}
