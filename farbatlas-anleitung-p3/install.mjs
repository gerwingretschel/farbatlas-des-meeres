#!/usr/bin/env node
// Farbatlas P3 In-App-Anleitung: sichere, strukturtreue Installation ohne Git oder CLT.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const packageDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(packageDir, '..');
const dryRun = process.argv.includes('--dry-run');
const source = path.join(packageDir, 'handbuch-kapitel.json');
const htmlFile = path.join(root, 'index.html');
const swFile = path.join(root, 'farbatlas-sw.js');
const fail = msg => { throw new Error(msg); };
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const read = file => fs.readFileSync(file, 'utf8');
const writeAtomic = (file, content) => {
  const staging = path.join(path.dirname(file), `.farbatlas-anleitung-tmp-${process.pid}-${path.basename(file)}`);
  try { fs.writeFileSync(staging, content, { flag: 'wx' }); fs.renameSync(staging, file); }
  finally { if (fs.existsSync(staging)) fs.unlinkSync(staging); }
};
function checkProject() {
  if (Number(process.versions.node.split('.')[0]) < 20) fail('Node.js 20 oder neuer ist erforderlich.');
  if (path.resolve(process.cwd()) !== root) fail(`Im VS-Code-Terminal zunächst den Projektordner öffnen: ${root}`);
  for (const file of [htmlFile, swFile, path.join(root, 'package.json'), path.join(root, 'test')]) {
    if (!fs.existsSync(file)) fail(`Projektdatei fehlt: ${file}`);
  }
  if (fs.lstatSync(htmlFile).isSymbolicLink() || fs.lstatSync(swFile).isSymbolicLink()) fail('Symlinks werden aus Sicherheitsgründen nicht überschrieben.');
}
function renderHelp(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  return `const HELP_CHAPTERS=${json};/* Handbuch-Version: Ausbaustufe 3, 2026-12-17 */\n`;
}
function prepareHtml(sourceHtml, chapters) {
  if (!sourceHtml.includes('id="helpModal"') || !sourceHtml.includes('id="helpBody"') || !sourceHtml.includes('id="helpSearch"')) fail('Bestehendes Hilfe-Fenster passt nicht zum Audit. Installation abgebrochen.');
  const start = sourceHtml.indexOf('const HELP_CHAPTERS=');
  const endMarker = 'let helpHistory=[];';
  const afterArray = sourceHtml.indexOf(endMarker, start);
  const functionsStart = sourceHtml.indexOf('function helpToc(', afterArray);
  const functionsEnd = sourceHtml.indexOf('function showAtlas()', functionsStart);
  if (start < 0 || afterArray < 0 || functionsStart < 0 || functionsEnd < 0 || !(start < afterArray && afterArray < functionsStart && functionsStart < functionsEnd)) fail('Handbuch-Anker fehlen oder liegen unerwartet.');
  const newContents = renderHelp(chapters);
  // Der gesamte übrige App-HTML-Code bleibt unverändert.
  let result = sourceHtml.slice(0, start) + newContents + sourceHtml.slice(afterArray, functionsStart);
  const functions = `function helpToc(filter=''){
  const f=norm(filter);
  const items=HELP_CHAPTERS.filter(c=>!f||norm(c.title+' '+c.group+' '+c.text).includes(f));
  const groups=[...new Set(HELP_CHAPTERS.map(c=>c.group))];
  const blocks=groups.map(group=>{const matching=items.filter(c=>c.group===group);return matching.length?'<section class="help-section"><h3>'+esc(group)+'</h3><div class="help-toc">'+matching.map(c=>'<a class="help-link" href="#'+c.id+'" data-help="'+c.id+'">'+esc(c.title)+'</a>').join('')+'</div></section>':''}).join('');
  $('#helpBody').innerHTML='<div id="helpHomeAnchor"><h2>Anleitung · Ausbaustufe 3</h2><p>26 Kapitel · Stand 17. Dezember 2026 · Kursleiterprüfung und Teamfreigaben</p>'+(blocks||'<p>Keine Treffer. Suchbegriff ändern.</p>')+'</div>';
  document.querySelectorAll('[data-help]').forEach(a=>a.onclick=e=>{e.preventDefault();openHelpChapter(a.dataset.help)});
}
function openHelpChapter(id){
  const c=HELP_CHAPTERS.find(x=>x.id===id);if(!c)return;
  helpHistory.push(id);
  $('#helpBody').innerHTML='<article id="'+c.id+'" class="help-chapter"><p class="help-group">'+esc(c.group)+'</p><h2>'+esc(c.title)+'</h2><div class="help-prose">'+esc(c.text)+'</div></article>';
  $('#helpBody').scrollTop=0;
}
function openHelp(){helpHistory=[];$('#helpSearch').value='';helpToc();$('#helpModal').classList.remove('hidden');setTimeout(()=>$('#helpSearch').focus(),0)}
function closeHelp(){$('#helpModal').classList.add('hidden')}
function helpHome(){helpHistory=[];$('#helpSearch').value='';helpToc()}
function helpBack(){if(helpHistory.length>1){helpHistory.pop();const id=helpHistory.pop();openHelpChapter(id)}else helpHome()}
`;
  result += functions + sourceHtml.slice(functionsEnd);
  const css = '<style id="farbatlas-p3-help-group-style">.help-section{margin:1rem 0 1.25rem}.help-section h3{margin:0 0 .6rem;color:#075d75;border-bottom:1px solid #a4d9e1;padding-bottom:.4rem}.help-group{font-weight:700;color:#076880;margin:0 0 .5rem}.help-prose{white-space:pre-line;line-height:1.7}</style>';
  // Insert style once; if updating prior version, replace it rather than stacking copies.
  if (result.includes('id="farbatlas-p3-help-group-style"')) {
    result = result.replace(/<style id="farbatlas-p3-help-group-style">[\s\S]*?<\/style>/, css);
  } else {
    if (!result.includes('</head>')) fail('HTML head fehlt.');
    result = result.replace('</head>', css + '</head>');
  }
  return result;
}
function prepareSw(sourceSw) {
  const regex = /\bconst CACHE = '([^']+)';/;
  const match = sourceSw.match(regex);
  if (!match || !sourceSw.includes("'/index.html'") || !sourceSw.includes('self.addEventListener')) fail('Service Worker weicht unerwartet ab.');
  const next = match[1].includes('-anleitung-p3-20261217') ? match[1] : match[1] + '-anleitung-p3-20261217';
  return sourceSw.replace(regex, `const CACHE = '${next}';`);
}
function testFiles() {
  // AppleDouble (. _ ohne Leerzeichen) sind Binär-Metadaten, keine Tests; nie löschen.
  const files = fs.readdirSync(path.join(root, 'test'), { withFileTypes: true })
    .filter(x => x.isFile() && !x.name.startsWith('._') && x.name.endsWith('.test.mjs'))
    .map(x => path.join('test', x.name)).sort();
  if (files.length < 10) fail('Zu wenige reguläre Testdateien; Projektzustand bitte prüfen.');
  return files;
}
function execNode(args, label, logFile = null) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 10 * 60 * 1000 });
  const text = (result.stdout || '') + '\n' + (result.stderr || '');
  if (logFile) fs.writeFileSync(logFile, text);
  if (result.error) fail(`${label}: ${result.error.message}`);
  return { code: result.status, text };
}
function parseTap(out) {
  // Node-TAP enthält 'not ok N - NAME' auch bei alten Fehlern ohne YAML-Diagnose.
  // Die Identitäten werden ohne fragile Abhängigkeit von Diagnostics/YAML erfasst.
  const lines = out.text.split(/\r?\n/);
  const stats = {};
  for (const line of lines) {const m=line.match(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$/);if(m)stats[m[1]]=Number(m[2]);}
  const failures=[];
  for (const line of lines) {const m=line.match(/^(\s*)not ok\s+(\d+)\s+-\s+(.*)$/);if(m)failures.push(`${m[1].length}:${m[2]}:${m[3].trim()}`);}
  if (!Number.isInteger(stats.tests) || !Number.isInteger(stats.pass) || !Number.isInteger(stats.fail) || stats.tests<50 || stats.pass+stats.fail>stats.tests || stats.fail!==failures.length) {
    fail(`TAP unvollständig: tests=${stats.tests}, pass=${stats.pass}, fail=${stats.fail}, nicht-OK-Zeilen=${failures.length}.`);
  }
  if ((stats.fail===0 && out.code!==0) || (stats.fail>0 && out.code===0)) fail('TAP-Teststatus stimmt nicht mit dem Exit-Code überein.');
  return { ...stats, failures };
}
function assertSameTests(before, after) {
  if (before.tests !== after.tests || before.pass !== after.pass || before.fail !== after.fail) fail(`Neue Regression oder Testzahländerung: vorher ${before.pass}/${before.tests} (Fehler ${before.fail}), nachher ${after.pass}/${after.tests} (Fehler ${after.fail}).`);
  if (JSON.stringify(before.failures) !== JSON.stringify(after.failures)) fail('Die TAP-Fehleridentitäten haben sich verändert: Installation wird zurückgesetzt.');
}
function syntaxCheck() {
  const html = read(htmlFile);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(x => !/\bsrc\s*=/.test(x[1]));
  if (!scripts.length) fail('Kein Inline-Skript zur Syntaxprüfung gefunden.');
  for (let i=0;i<scripts.length;i++) {
    const tmp=path.join(packageDir,`.syntax-${process.pid}-${i}.js`);
    try {fs.writeFileSync(tmp,scripts[i][2]);const test=execNode(['--check',tmp],`Inline-Skript ${i}`);if(test.code!==0)fail(`Syntaxprüfung Inline-Skript ${i}: ${test.text.slice(-2500)}`);}
    finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  }
  for(const file of ['farbatlas-sw.js']){const test=execNode(['--check',file],file);if(test.code!==0)fail(`Syntaxprüfung ${file}: ${test.text}`);}
}
function main() {
  checkProject();
  const chapters=JSON.parse(read(source));
  if (!Array.isArray(chapters) || chapters.length!==26 || new Set(chapters.map(x=>x.id)).size!==26 || chapters.some(x=>!x.group||!x.text)) fail('Handbuchdaten unvollständig.');
  const originalHtml=read(htmlFile), originalSw=read(swFile);
  const nextHtml=prepareHtml(originalHtml,chapters), nextSw=prepareSw(originalSw);
  if (nextHtml===originalHtml && nextSw===originalSw) { console.log('Bereits installiert: Anleitung Ausbaustufe 3 ist unverändert vorhanden.');return; }
  const modified=[['index.html',htmlFile,originalHtml,nextHtml],['farbatlas-sw.js',swFile,originalSw,nextSw]].filter(x=>x[2]!==x[3]);
  console.log(`Vorprüfung: ${chapters.length} Kapitel; Änderungen: ${modified.map(x=>x[0]).join(', ')}`);
  if (dryRun) {console.log('Dry-Run erfolgreich: keine Projektdateien geändert.');return;}
  const backupsRoot=path.join(root,'.farbatlas-backups');
  fs.mkdirSync(backupsRoot,{recursive:true});
  const stamp=new Date().toISOString().replace(/[:.]/g,'-');
  const backup=fs.mkdtempSync(path.join(backupsRoot,`anleitung-p3-${stamp}-`));
  const manifest={package:'farbatlas-anleitung-p3',created:new Date().toISOString(),status:'started',files:modified.map(([name,,original])=>({name,sha256:sha(original)})),note:'Keine Anwendungsdaten, Netlify-Funktionen, .git-Dateien oder Artendatensätze geändert.'};
  const saveManifest=()=>fs.writeFileSync(path.join(backup,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  for(const [name,,original] of modified)fs.writeFileSync(path.join(backup,name),original);
  saveManifest();
  let wrote=false;
  try {
    const files=testFiles();
    const before=parseTap(execNode(['--test','--test-reporter=tap',...files],'Regressionstests vorher',path.join(backup,'test-before.tap')));
    console.log(`TAP-Baseline: ${before.tests} Tests, ${before.pass} bestanden, ${before.fail} bereits fehlgeschlagen. AppleDouble ausgeschlossen.`);
    // Alte Fehler werden nur toleriert, wenn sie nach der Installation identisch bleiben.
    wrote=true;
    for(const [,file,,updated] of modified)writeAtomic(file,updated);
    syntaxCheck();
    const build=execNode(['inject-v10.mjs'],'Build',path.join(backup,'build.log'));
    if(build.code!==0)fail(`Build fehlgeschlagen: ${build.text.slice(-2500)}`);
    if (!read(htmlFile).includes('Handbuch-Version: Ausbaustufe 3, 2026-12-17')) fail('Build hat das Handbuch unerwartet verändert.');
    const targeted=execNode(['--test',path.join(packageDir,'test-inapp.mjs')],'Gezielte Anleitungstests',path.join(backup,'test-anleitung.tap'));
    if (targeted.code!==0) fail('Anleitungstests fehlgeschlagen: '+targeted.text.slice(-2500));
    const after=parseTap(execNode(['--test','--test-reporter=tap',...files],'Regressionstests nachher',path.join(backup,'test-after.tap')));
    assertSameTests(before,after);
    manifest.status='success';manifest.tests={before,after};saveManifest();
    fs.writeFileSync(path.join(backup,'INSTALLATION_ERFOLGREICH.txt'),`Anleitung P3 installiert; ${after.tests} Tests, ${after.fail} unveränderte Baseline-Fehler.\n`);
    console.log(`INSTALLATION ERFOLGREICH. ${after.tests} Tests: ${after.pass} bestanden, ${after.fail} unveränderte Altfehler, 0 neue Regressionen. Build OK. Sicherung: ${backup}`);
  } catch(err) {
    if(wrote){for(const [,file,original] of modified)writeAtomic(file,original);for(const [,file,original] of modified)if(sha(read(file))!==sha(original))fail(`Rollback unvollständig: ${file}`);}
    manifest.status='failed-and-restored';manifest.error=err.message;saveManifest();
    fs.writeFileSync(path.join(backup,'INSTALLATION_FEHLGESCHLAGEN.txt'),err.stack+'\n');
    throw err;
  }
}
try{main();}catch(error){console.error('INSTALLATION ABGEBROCHEN:',error.message);process.exitCode=1;}
