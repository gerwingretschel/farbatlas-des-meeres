import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src=fs.readFileSync(new URL('../student-workspace.js',import.meta.url),'utf8');
const excursions=fs.readFileSync(new URL('../excursions-client.js',import.meta.url),'utf8');
const index=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const sw=fs.readFileSync(new URL('../farbatlas-sw.js',import.meta.url),'utf8');
const installer=fs.readFileSync(new URL('../inject-v10.mjs',import.meta.url),'utf8');
function context(){const handlers=new Map(),state={};const document={readyState:'loading',addEventListener:(name,fn)=>handlers.set(name,fn),querySelector:()=>null};
 const sessionStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
 vm.runInNewContext(src,{document,window:{addEventListener:()=>{}},sessionStorage,console}, {filename:'student-workspace.js'});
 return {handlers,state};
}
test('Student workspace has no side effects before DOM initializes',()=>{
 const c=context();assert.equal(c.handlers.has('DOMContentLoaded'),true);assert.doesNotThrow(()=>c.handlers.get('DOMContentLoaded')());
});
test('Unattended student workspace offers a shortcut to team sign-in',()=>{
 assert.match(src,/loginShortcut\.textContent='Team anmelden'/);
 assert.match(src,/panel\.querySelector\('#studentLoginActions'\)\.append\(loginShortcut\)/);
 assert.match(src,/if\(excPanel\.classList\.contains\('hidden'\)\)excToggle\.click\(\)/);
 assert.match(src,/join\.scrollIntoView\(\{behavior:'smooth',block:'start'\}\)/);
 assert.match(src,/farbatlas:student-team-session/);
 assert.match(excursions,/farbatlas:student-team-session/);
});
test('Service worker caches new client code and never intercepts /api',()=>{
 assert.match(sw,/['"]\/student-workspace\.js['"]/);
 assert.match(sw,/['"]\/photo-date-utils\.js['"]/);
 assert.ok(index.indexOf('<script src="/photo-date-utils.js"></script>')<index.indexOf('<script src="/student-workspace.js"></script>'));
 assert.match(sw,/url\.pathname\.startsWith\('\/api\/'\)/);
 assert.match(installer,/student-workspace\.js/);
});
test('Workspace separates queue and reference stores, and preserves local data on upload failure',()=>{
 assert.match(src,/STORE='queue', REF='references'/);
 assert.match(src,/await put\(STORE,item\.id,item\)/);
 assert.match(src,/error\.status===409\?'Konflikt'/);
 assert.match(src,/state\.scope!==originalScope/);
 assert.match(src,/const required=\{gruppe:/);
 assert.doesNotMatch(src,/sessionStorage\.setItem\([^\n]*photo/);
});
test('Mobile photo input allows choosing existing library images as well as camera capture',()=>{
 assert.match(src,/type="file" accept="image\/jpeg,image\/png,image\/webp"/);
 assert.doesNotMatch(src,/<input id="studentFile"[^>]*\bcapture(?:=|\s|>)/);
});
test('Student workspace controls stay within narrow mobile viewports',()=>{
 assert.match(src,/\.student-row select\{flex:1 1 100%;width:100%\}/);
 assert.match(src,/@media\(max-width:520px\)\{\.student-compare,\.student-fields\{grid-template-columns:minmax\(0,1fr\)\}\}/);
});
test('Reference viewer filters by organism group and atlas search with arrow and swipe navigation',()=>{
 assert.match(src,/id="studentReferenceGroup"/);
 assert.match(src,/id="studentReferenceSearch"/);
 assert.match(src,/matchesSearch\(referenceRecord\(ref\),query\)/);
 assert.match(src,/id="studentReferenceCaption"/);
 assert.match(src,/event\.key==='ArrowLeft'\|\|event\.key==='ArrowRight'/);
 assert.match(src,/touchstart/);
 assert.match(src,/touchend/);
});
test('Reference group filter offers All first, defaults to it and includes every group',()=>{
 assert.match(src,/allOption\.value='';allOption\.textContent='Alle';select\.append\(allOption\)/);
 assert.match(src,/if\(!group\)return state\.references/);
 assert.match(src,/else select\.value=''/);
});
test('Fullscreen press-and-hold magnifier supports both photos with a magnifying cursor',()=>{
 assert.match(src,/\[panel\.querySelector\('#studentOwn'\),panel\.querySelector\('#studentReference'\)\]/);
 assert.match(src,/addEventListener\('pointerdown'/);
 assert.match(src,/addEventListener\('pointermove'/);
 assert.match(src,/addEventListener\('pointerup',finishTouchGesture/);
 assert.match(src,/addEventListener\('pointercancel',finishTouchGesture/);
 assert.match(src,/frameWidth=Math\.max\(1,window\.innerWidth\),frameHeight=Math\.max\(1,window\.innerHeight\)/);
 assert.match(src,/magnifierImage\.style\.width=`\$\{magnifiedWidth\}px`/);
 assert.match(src,/magnifierImage\.style\.height=`\$\{magnifiedHeight\}px`/);
 assert.match(src,/\.student-compare img\{cursor:zoom-in/);
 assert.doesNotMatch(src,/student-magnifier-indicator/);
});
test('Reference and own student photos block context-menu copy/download and native dragging',()=>{
 assert.match(src,/const protectedPhotoSelector='#content \.photo img,#modalContent \.gallery-stage img\.full,#learnContent \.learn img,#studentOwn,\.student-card img,#studentReference,#studentMagnifier img,#atlasMagnifier img'/);
 assert.match(src,/\['contextmenu','dragstart'\]\.forEach/);
 assert.match(src,/event\.target\?\.closest\?\.\(protectedPhotoSelector\)\)event\.preventDefault\(\)/);
 assert.match(index,/#studentOwn,\.student-card img,#studentReference,#studentMagnifier img\{-webkit-user-drag:none;-webkit-touch-callout:none;user-select:none\}/);
 const handlers=context().handlers;
 for(const type of ['contextmenu','dragstart']){
  let prevented=false;
  handlers.get(type)({target:{closest:()=>({})},preventDefault:()=>{prevented=true;}});
  assert.equal(prevented,true);
  prevented=false;
  handlers.get(type)({target:{closest:()=>null},preventDefault:()=>{prevented=true;}});
  assert.equal(prevented,false);
 }
});
test('Reference image sits below the own photo, with preparation controls below both images',()=>{
 const markup=src.match(/panel\.innerHTML=`([\s\S]*?)`;/)?.[1];
 assert.ok(markup);
 assert.ok(markup.indexOf('id="studentReferenceCarousel"')>markup.indexOf('id="studentOwn"'));
 assert.ok(markup.indexOf('id="studentLoadReferences"')>markup.indexOf('id="studentReferenceCarousel"'));
 assert.ok(markup.indexOf('id="studentReferenceGroup"')>markup.indexOf('id="studentLoadReferences"'));
 assert.ok(markup.indexOf('id="studentReferenceSearch"')>markup.indexOf('id="studentReferenceGroup"'));
 assert.match(src,/@media\(max-width:520px\) and \(orientation:landscape\)\{\.student-compare\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
});
test('Reference images use their natural aspect ratio without a gray placeholder background',()=>{
 assert.match(src,/\.student-reference-carousel img\{width:100%;height:auto;max-height:min\(45vh,360px\);min-height:0;object-fit:contain;border-radius:8px\}/);
});
test('Own observation preview keeps its natural aspect ratio without gray letterboxing',()=>{
 assert.match(src,/\.student-compare img\{display:block;width:100%;min-width:0;height:auto;max-height:min\(45vh,360px\);min-height:0;margin-inline:auto;object-fit:contain;background:transparent\}/);
 assert.doesNotMatch(src,/\.student-compare>figure img\{height:min\(45vh,360px\);min-height:180px\}/);
});
test('Empty own-photo preview shows a square image icon and hides it when a photo is set',()=>{
 const markup=src.match(/panel\.innerHTML=`([\s\S]*?)`;/)?.[1];
 assert.ok(markup);
 assert.match(markup,/id="studentOwnPlaceholder" class="student-photo-placeholder"[^>]*>[\s\S]*?<svg/);
 assert.ok(markup.indexOf('id="studentOwnPlaceholder"')<markup.indexOf('id="studentOwn"'));
 assert.match(markup,/id="studentOwn" class="hidden"/);
 assert.match(src,/\.student-photo-placeholder\{display:grid;place-items:center;aspect-ratio:1/);
 assert.match(src,/function setOwnPhoto\(source=''\)[\s\S]*?placeholder\.classList\.add\('hidden'\)[\s\S]*?placeholder\.classList\.remove\('hidden'\)/);
});
test('Multiple determinations are saved locally and each scoped entry can be edited before sync',()=>{
 const save=src.slice(src.indexOf('async function save()'),src.indexOf('async function synchronize()'));
 const queue=src.slice(src.indexOf('async function renderQueue()'),src.indexOf('async function refreshIdentity()'));
 assert.match(save,/id:previous\?\.id\|\|id\(\)/);
 assert.match(save,/await put\(STORE,item\.id,item\)/);
 assert.doesNotMatch(save,/request\(/);
 assert.match(save,/previous\?\.blob\|\|state\.draftPhoto/);
 assert.match(save,/clearFields\(\{keepPhoto:true\}\)/);
 assert.match(queue,/const rows=\(await all\(STORE\)\)\.filter\(x=>x\.scope===key\(\)\)/);
 assert.match(queue,/state\.items=rows/);
 assert.match(queue,/student-card-edit/);
 assert.match(queue,/setTaxonomy\(row\.taxonomy\)/);
});
test('Team observation previews are square image-only tiles with icon actions and edit scrolls to the photo tool',()=>{
 const queue=src.slice(src.indexOf('async function renderQueue()'),src.indexOf('async function refreshIdentity()'));
 assert.match(queue,/img\.alt='Teambeobachtung'/);
 assert.match(queue,/student-card-edit/);
 assert.match(queue,/student-card-delete/);
 assert.match(queue,/const ready=typeof image\.decode==='function'\?image\.decode\(\):Promise\.resolve\(\);ready\.then\(scrollToImage\)\.catch\(error=>\{status\(`Eigenes Foto konnte nicht geladen werden: \$\{error\.message\}`,true\);scrollToImage\(\);\}\)/);
 assert.doesNotMatch(queue,/info\.innerHTML|textContent='Bestimmung bearbeiten'|textContent='Entfernen'/);
 assert.match(src,/#studentQueue\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(110px,1fr\)\)/);
 assert.match(src,/\.student-card\{position:relative;overflow:hidden;aspect-ratio:1/);
 assert.match(src,/\.student-card img\{display:block;width:100%;height:100%;object-fit:cover\}/);
 assert.match(src,/Auf diesem Gerät gespeicherte Bestimmungen/);
});
test('Deleting a synced team observation warns that the server image will be permanently deleted',()=>{
 const queue=src.slice(src.indexOf('async function renderQueue()'),src.indexOf('async function refreshIdentity()'));
 assert.match(queue,/const warning=row\.revision\?'\\n\\nACHTUNG - nach einer Synchronisation wird das Bild auch vom Server endgültig gelöscht':''/);
 assert.match(queue,/confirm\(`Diese Beobachtung entfernen\?\$\{warning\}`\)/);
 assert.match(queue,/const deletionPending=row\.status==='zu-löschen'/);
 assert.match(queue,/student-card-delete-mark/);
 assert.match(queue,/mark\.textContent='LÖSCHUNG VORGEMERKT'/);
 assert.match(queue,/student-card-delete-undo/);
 assert.match(queue,/Löschung aufheben/);
 assert.match(queue,/await put\(STORE,row\.id,restorePendingDeletion\(current\)\)/);
 assert.match(src,/\.student-card-deletion-pending img\{filter:grayscale\(1\);opacity:\.45\}/);
});
test('Undoing a pending deletion restores its previous local state without losing edits',()=>{
 const start=src.indexOf('function restorePendingDeletion('),end=src.indexOf('function clearFields(',start);
 const sandbox={};vm.createContext(sandbox);
 vm.runInContext(`${src.slice(start,end)}globalThis.restorePendingDeletion=restorePendingDeletion;`,sandbox);
 const restore=sandbox.restorePendingDeletion;
 assert.deepEqual({...restore({id:'edited',revision:4,status:'zu-löschen',statusBeforeDeletion:'geändert',error:'blocked'})},
  {id:'edited',revision:4,status:'geändert',error:''});
 assert.deepEqual({...restore({id:'synced',revision:2,status:'zu-löschen',error:'blocked'})},
  {id:'synced',revision:2,status:'synchronisiert',error:''});
});
test('A missing server observation does not stop synchronization and its pending delete is cleared',()=>{
 const sync=src.slice(src.indexOf('async function synchronize()'),src.indexOf('function referenceRecord('));
 const deletion=sync.slice(sync.indexOf("if(row.status==='zu-löschen')"),sync.indexOf('const result=row.revision'));
 assert.match(deletion,/catch\(error\)\{[\s\S]*?if\(error\.status===404\)\{[\s\S]*?await remove\(STORE,row\.id\);done\+\+;[\s\S]*?continue;/);
 assert.match(deletion,/failed\+\+;await put\(STORE,row\.id,\{\.\.\.row,status:'zu-löschen',error:error\.message\}\)/);
 assert.match(deletion,/if\(error\.status===401\|\|error\.status===403\)break/);
});
test('Team observation gallery renders at most six previews per page and clamps the active page',()=>{
 const start=src.indexOf('function paginateQueue('),end=src.indexOf('function clearFields(',start);
 const sandbox={QUEUE_PAGE_SIZE:6};
 vm.createContext(sandbox);
 vm.runInContext(`${src.slice(start,end)}globalThis.paginateQueue=paginateQueue;`,sandbox);
 const paginate=sandbox.paginateQueue,rows=Array.from({length:13},(_,index)=>index);
 const first=paginate(rows,0),second=paginate(rows,1),last=paginate(rows,99);
 assert.equal(first.pageCount,3);assert.equal(Array.from(first.rows).length,6);
 assert.deepEqual(Array.from(second.rows),[6,7,8,9,10,11]);
 assert.deepEqual(Array.from(last.rows),[12]);assert.equal(last.currentPage,2);
 assert.equal(paginate(rows.slice(0,6),0).pageCount,1);
 assert.match(src,/paging\.classList\.toggle\('hidden',page\.pageCount<=1\)/);
 assert.match(src,/id="studentQueuePaging" class="student-queue-paging hidden"/);
});
test('Server refresh removes only synced local rows missing from the server',()=>{
 const start=src.indexOf('function localRowsMissingFromServer('),end=src.indexOf('function paginateQueue(',start);
 const sandbox={};vm.createContext(sandbox);
 vm.runInContext(`${src.slice(start,end)}globalThis.localRowsMissingFromServer=localRowsMissingFromServer;`,sandbox);
 const rows=[
  {id:'stale',status:'synchronisiert'},
  {id:'deleted',status:'zu-löschen'},
  {id:'pending',status:'bereit'},
  {id:'failed',status:'Fehler'},
  {id:'current',status:'synchronisiert'},
  {id:'delete-current',status:'zu-löschen'}
 ];
 const missing=sandbox.localRowsMissingFromServer(rows,new Set(['current','delete-current']));
 assert.deepEqual(Array.from(missing,row=>row.id),['stale','deleted']);
 const loader=src.slice(src.indexOf('async function loadMyObservations()'),src.indexOf('function copyReferenceTaxonomy()'));
 assert.match(loader,/item\.scope===key\(\)/);
 assert.match(loader,/localRowsMissingFromServer\(localRows,serverIds\)/);
 assert.match(loader,/veraltete lokale Kopie\(n\) entfernt/);
});
test('Loading server observations reports per-item progress directly below its button',()=>{
 const markup=src.match(/panel\.innerHTML=`([\s\S]*?)`;/)?.[1];
 const loader=src.slice(src.indexOf('async function loadMyObservations()'),src.indexOf('function copyReferenceTaxonomy()'));
 assert.ok(markup);
 assert.match(markup,/id="studentLoadMy"[^>]*>Teambeobachtungen vom Server laden<\/button><div class="student-load-progress"><progress id="studentLoadMyProgressBar"[^>]*>/);
 assert.match(markup,/id="studentLoadMyProgress" role="status" aria-live="polite"/);
 assert.match(loader,/button\.disabled=true/);
 assert.match(loader,/progress\.textContent=`Bild \$\{index\+1\} von \$\{total\} wird geladen/);
 assert.match(loader,/progressBar\.value=index\+1/);
 assert.match(loader,/catch\(error\)\{[\s\S]*?Laden fehlgeschlagen: \$\{error\.message\}[\s\S]*?throw error/);
 assert.match(loader,/finally\{[\s\S]*?button\.disabled=false/);
});
test('Student workspace shows colored excursion/team identity, team details and compact server actions',()=>{
 const markup=src.match(/panel\.innerHTML=`([\s\S]*?)`;/)?.[1];
 assert.ok(markup);
 assert.match(markup,/class="student-heading-row"><h3 id="studentIdentity"/);
 assert.match(markup,/id="studentCheck">Teamzugang prüfen/);
 assert.ok(markup.indexOf('id="studentStatus"')>markup.indexOf('id="studentIdentity"'));
 assert.match(markup,/id="studentTeamInfo" class="student-team-info"/);
 assert.match(markup,/id="studentTeamMembers"/);
 assert.match(src,/document\.createTextNode\(`\$\{identity\.excursion\.title\} · Team `\)/);
 assert.match(src,/infoIcon\.textContent='ⓘ'/);
 assert.match(src,/teamLink\.append\(document\.createTextNode\(identity\.team\.name\+' '\)\)/);
 assert.match(src,/request\('observations-list'\)/);
 assert.match(markup,/id="studentSync"[\s\S]*?id="studentLoadMy"[^>]*>Teambeobachtungen vom Server laden/);
 assert.ok(markup.indexOf('id="studentLoadMy"')<markup.indexOf('class="student-queue-summary"'));
 assert.match(src,/\.student-queue-summary\{display:grid;gap:2px;margin:6px 0;line-height:1\.3\}/);
 assert.match(src,/\.student-team-link\{[^}]*text-decoration:none/);
});
test('Opening the student workspace scrolls its colored toggle bar below the visible header',()=>{
 assert.match(src,/if\(show\)\{safe\(refreshIdentity\);const header=document\.querySelector\('header'\),headerHeight=header\?\.getBoundingClientRect\(\)\.height\|\|0;window\.scrollTo\(\{top:Math\.max\(0,window\.scrollY\+button\.getBoundingClientRect\(\)\.top-headerHeight\),behavior:'auto'\}\)/);
 assert.doesNotMatch(src,/header\.style\.position='static'/);
 assert.doesNotMatch(src,/header\.style\.visibility='hidden'/);
});
test('Touch photos use native page scrolling and allow magnifier drag after a hold',()=>{
 assert.match(src,/\.student-compare img\{cursor:zoom-in;touch-action:pan-y/);
 assert.match(src,/touchCandidate\.timer=window\.setTimeout\(\(\)=>\{[\s\S]*?\},300\)/);
 assert.match(src,/document\.addEventListener\('touchmove',event=>\{[\s\S]*?event\.preventDefault\(\);const touch=event\.touches\[0\];updateMagnifier/);
 assert.match(src,/magnifiedSource&&event\.pointerId===magnifierPointerId&&event\.pointerType!=='touch'/);
});
test('Fundort and Beschreiber are saved, editable and sent with observations',()=>{
 assert.match(src,/id="studentPlace"/);
 assert.match(src,/id="studentAuthor"/);
 assert.match(src,/place:\$\('#studentPlace'\)\.value\.trim\(\)/);
 assert.match(src,/author:\$\('#studentAuthor'\)\.value\.trim\(\)/);
 assert.match(src,/observation-update'.*place:row\.place,author:row\.author/);
 assert.match(src,/observation-create'.*place:row\.place,author:row\.author/);
 assert.match(src,/\$\('#studentPlace'\)\.value=row\.place\|\|''/);
 assert.match(src,/\$\('#studentAuthor'\)\.value=row\.author\|\|''/);
});
test('Reference viewer has one control to cache all preview images for offline use',()=>{
 assert.match(src,/id="studentCacheReferences"/);
 assert.match(src,/async function cacheAllReferences\(\)/);
 assert.match(src,/await put\(REF,cacheKey,blob\)/);
 assert.match(src,/state\.references\.filter\(ref=>ref\.hasThumbnail\)/);
 assert.doesNotMatch(src,/Dieses Referenzbild offline merken|studentCacheCurrent/);
 assert.match(src,/id="studentCopyReference"/);
});
test('Synchronization reports per-entry progress and retains successful local entries',()=>{
 const sync=src.slice(src.indexOf('async function synchronize()'),src.indexOf('function referenceRecord()'));
 assert.match(src,/id="studentSyncProgress" role="status" aria-live="polite"/);
 assert.match(sync,/syncProgress\(`\$\{index\+1\}\/\$\{rows\.length\}: .* wird synchronisiert/);
 assert.match(sync,/status:'synchronisiert',error:''/);
 assert.match(sync,/const localCount=\(await all\(STORE\)\)\.filter\(x=>x\.scope===originalScope\)\.length/);
 assert.match(sync,/bleiben auf diesem Gerät gespeichert/);
});
