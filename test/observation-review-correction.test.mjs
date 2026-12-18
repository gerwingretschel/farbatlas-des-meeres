import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {cleanReviewTaxonomy,reviewChange,publicReviewItem,effectiveObservation} from '../netlify/functions/lib/observation-review-utils.mjs';
import {cleanTaxonomy} from '../netlify/functions/lib/student-observation-utils.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const id='a12b1234-1234-4123-8123-123456789abc',exc='AAAAAAAAAAAA';
const original={id,excursionId:exc,teamId:'BBBBBBBBBBBB',teamName:'Blau',revision:1,status:'eingereicht',
  taxonomy:{level:'unbestimmt',group:'',de:'',confidence:'unsicher'},place:'Pula',description:'Einreichung',photoHash:'a'.repeat(64),photoBytes:425,
  createdAt:'2026-12-17T10:00:00Z',updatedAt:'2026-12-17T10:00:00Z'};
const edited={level:'gruppe',group:'Nesseltiere (Cnidaria)',de:'Koralle',en:'Coral',confidence:'wahrscheinlich'};
test('deutscher Name bleibt nach Korrektur, API-Serialisierung, Neuabruf und Freigabe erhalten',()=>{
  const stored=reviewChange(original,'review-save',{expectedRevision:1,taxonomy:edited,place:'Riff',description:'Fund',note:'Prüfung'},'Leitung');
  assert.equal(stored.review.taxonomy.de,'Koralle');
  assert.equal(stored.review.taxonomy.en,'Coral');
  assert.equal(stored.review.taxonomy.group,'Nesseltiere (Cnidaria)');
  const reloaded=publicReviewItem(JSON.parse(JSON.stringify(stored)));
  assert.equal(reloaded.review.taxonomy.de,'Koralle');
  assert.equal(reloaded.original.taxonomy.de,'');
  assert.equal(reloaded.revision,2);
  assert.equal(reloaded.review.history[0].by,'Leitung');
  const released=reviewChange(stored,'review-approve',{expectedRevision:2},'Leitung');
  assert.equal(effectiveObservation(released).taxonomy.de,'Koralle');
  assert.equal(effectiveObservation(stored).taxonomy.de,''); // Keine Freigabe vor Kursleiterprüfung.
  assert.equal(released.photoHash,original.photoHash); // Bildreferenz nicht verändert.
  assert.equal(released.review.history.length,2);
  const withdrawn=reviewChange(released,'review-withdraw',{expectedRevision:3},'Leitung');
  assert.equal(withdrawn.review.taxonomy.de,'Koralle');
  assert.equal(withdrawn.review.history.length,3);
});
test('Korrektur kann mit fehlenden Pflichtfeldern der gewählten Bestimmungsstufe gespeichert werden',()=>{
  const partial={level:'art',group:'Fische',family:'Gobiidae',genus:'Gobius',species:'',confidence:'wahrscheinlich'};
  assert.equal(cleanReviewTaxonomy(partial).species,'');
  assert.throws(()=>cleanTaxonomy(partial),/Bestimmung unvollständig/);
  const stored=reviewChange(original,'review-save',{expectedRevision:1,taxonomy:partial},'Leitung');
  assert.equal(stored.review.taxonomy.level,'art');
  assert.equal(stored.review.taxonomy.species,'');
});
test('Korrektur behält ausgefüllte Taxonomiefelder auch unterhalb der gewählten Bestimmungsstufe',()=>{
  const partial={level:'gruppe',group:'Schwämme',genus:'Goldschwamm',de:'Goldschwamm'};
  const corrected=cleanReviewTaxonomy(partial);
  assert.equal(corrected.genus,'Goldschwamm');
  assert.equal(corrected.de,'Goldschwamm');
  assert.equal(cleanTaxonomy(partial).genus,'');
  const stored=reviewChange(original,'review-save',{expectedRevision:1,taxonomy:partial},'Leitung');
  assert.equal(stored.review.taxonomy.genus,'Goldschwamm');
});
test('Schüler- und Prüfungstaxonomie validieren Namen bei grober Bestimmung',()=>{
  assert.equal(cleanTaxonomy(edited).de,'Koralle');
  assert.equal(cleanReviewTaxonomy(edited).de,'Koralle');
  assert.equal(publicReviewItem({...original,taxonomy:cleanTaxonomy(edited)}).original.taxonomy.de,'Koralle');
  const undetermined=cleanTaxonomy({level:'unbestimmt',group:'Lippfische',de:'Grauer Lippfisch'});
  assert.equal(undetermined.group,'Lippfische');
  assert.equal(undetermined.de,'Grauer Lippfisch');
  assert.equal(publicReviewItem({...original,taxonomy:undetermined}).original.taxonomy.de,'Grauer Lippfisch');
  assert.equal(cleanReviewTaxonomy({...edited,level:'unbestimmt'}).de,'Koralle');
  assert.throws(()=>cleanReviewTaxonomy({...edited,de:'<script>'}));
  assert.throws(()=>cleanReviewTaxonomy({...edited,de:'x'.repeat(101)}));
  assert.equal(cleanReviewTaxonomy({...edited,group:''}).group,'');
  assert.throws(()=>cleanTaxonomy({...edited,group:''}),/Bestimmung unvollständig/);
  assert.equal(cleanReviewTaxonomy({...edited,de:'  Koralle  '}).de,'Koralle');
});
function node(id=''){
  const n={id,dataset:{},style:{},children:[],hidden:false,disabled:false,value:'',textContent:'',innerHTML:'',
    append(...xs){for(const x of xs)x.parentNode=this;this.children.push(...xs);},
    prepend(...xs){for(const x of xs)x.parentNode=this;this.children.unshift(...xs);},
    replaceChildren(...xs){for(const x of this.children)x.parentNode=null;for(const x of xs)x.parentNode=this;this.children=xs;},
    before(...xs){const parent=this.parentNode;if(!parent)return;let index=parent.children.indexOf(this);for(const x of xs){if(x.parentNode){const oldParent=x.parentNode,oldIndex=oldParent.children.indexOf(x);if(oldIndex>=0){oldParent.children.splice(oldIndex,1);if(oldParent===parent&&oldIndex<index)index--;}}parent.children.splice(index++,0,x);x.parentNode=parent;}},
    setAttribute(k,v){this[k]=v;},getAttribute(k){return this[k]??null;},removeAttribute(k){delete this[k];},
    classList:{toggle(){}}};
  return n;
}
function setupDom(withCourseToggle=false){
  const ids=['reviewLoadExc','reviewLoad','reviewExc','reviewList','reviewPaging','reviewPrev','reviewNext','reviewPageInfo','reviewDetail','reviewTitle','reviewMeta','reviewOriginal',
    'reviewPhoto','reviewLevel','reviewFields','reviewPlace','reviewDescription','reviewNote','reviewApprove','reviewWithdraw',
    'reviewSave','reviewSaveStatus','reviewHistory','reviewStatus','reviewSort','reviewTeamControl','reviewTeam','reviewSearch','reviewStatusFilter',
    'sharedLoad','sharedExcursionControl','sharedExcursion','sharedSort','sharedTeamControl','sharedTeam','sharedSearch','sharedList','sharedPaging','sharedPrev','sharedNext','sharedPageInfo','sharedStatus'];
  const map=new Map(ids.map(k=>['#'+k,node(k)]));
  map.get('#reviewSort').value='release';map.get('#reviewTeamControl').hidden=true;map.get('#reviewStatusFilter').value='all';
  map.get('#sharedSort').value='release';map.get('#sharedTeamControl').hidden=true;
  for(const k of ['group','family','genus','species','de','en'])map.set('#review-'+k,node('review-'+k));
  const stack=node('stack');map.set('.access-stack',stack);
  if(withCourseToggle){const courseToggle=node('courseToggle');courseToggle.parentNode=stack;stack.children.push(courseToggle);map.set('#courseToggle',courseToggle);}
  const doc={readyState:'loading',querySelector:s=>map.get(s)||null,
    createElement:()=>node(),head:node('head'),addEventListener:(name,fn)=>{if(name==='DOMContentLoaded')doc.onReady=fn;}};
  return {map,doc};
}
test('Kursleiterprüfung steht unmittelbar vor Kursleiter Login',async()=>{
  const {map,doc}=setupDom(true);
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window:{addEventListener(){}},sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  const order=map.get('.access-stack').children.map(item=>item.id);
  const login=order.indexOf('courseToggle');
  assert.deepEqual(order.slice(login-2,login),['reviewToggle','reviewPanel']);
});
test('Freigegebene Teambeobachtungen starten standardmäßig mit zuletzt freigegeben',async()=>{
  const {map,doc}=setupDom();
  map.get('#sharedSort').value='team';map.get('#sharedTeamControl').hidden=false;
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window:{addEventListener(){}},sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  assert.equal(map.get('#sharedSort').value,'release');
  assert.equal(map.get('#sharedTeamControl').hidden,true);
});
test('Browserfluss: Foto bleibt sofort nach Speichern, verständliche Einreichung, Name nach Laden',async()=>{
  const {map,doc}=setupDom();
  let live={...structuredClone(original),taxonomy:cleanTaxonomy({level:'unbestimmt',group:'Lippfische',de:'Grauer Lippfisch'})},photoCalls=0,failSave=true;
  const fetch=async (url,options)=>{
    const body=JSON.parse(options.body);let result;
    if(body.action==='excursion-list')result={excursions:[{id:exc,title:'Jan2027',datasetName:'Rotes Meer'}]};
    else if(body.action==='review-list')result={observations:[publicReviewItem(live)]};
    else if(body.action==='shared-photo'){photoCalls++;result={data:'/9j/2Q=='};}
    else if(body.action==='review-save'&&failSave){failSave=false;return{ok:false,json:async()=>({error:'Speichern fehlgeschlagen'})};}
    else if(body.action==='review-save'){live=reviewChange(live,body.action,body,'Kursleitung');result={observation:publicReviewItem(live)};}
    else throw Error('unexpected '+body.action);
    return {ok:true,json:async()=>result};
  };
  const window={addEventListener(){},FarbatlasDialogs:{confirm:async()=>true}};
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window,sessionStorage:{getItem:()=> 'test-token'},fetch,console}, {filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#reviewSave').onclick();
  assert.match(map.get('#reviewSaveStatus').textContent,/Bitte eine Beobachtung auswählen/);
  await map.get('#reviewLoadExc').onclick();
  await map.get('#reviewLoad').onclick();
  await map.get('#reviewList').children[0].onclick();
  assert.equal(map.get('#reviewPhoto').hidden,false);
  assert.equal(photoCalls,1);
  assert.ok(map.get('#reviewOriginal').textContent.includes('Bestimmungsstufe: Unbestimmt'));
  assert.ok(map.get('#reviewOriginal').textContent.includes('Gruppe: Lippfische'));
  assert.ok(map.get('#reviewOriginal').textContent.includes('Deutscher Name: Grauer Lippfisch'));
  assert.equal(map.get('#review-group').value,'Lippfische');
  assert.equal(map.get('#review-de').value,'Grauer Lippfisch');
  assert.ok(!map.get('#reviewOriginal').textContent.includes('{'));
  assert.ok(map.get('#reviewOriginal').textContent.includes('Fundort: Pula'));
  map.get('#reviewLevel').value='gruppe';map.get('#review-group').value='Nesseltiere (Cnidaria)';map.get('#review-de').value='Koralle';
  await map.get('#reviewSave').onclick();
  assert.equal(map.get('#reviewSaveStatus').textContent,'Speichern fehlgeschlagen');
  await map.get('#reviewSave').onclick();
  assert.match(map.get('#reviewSaveStatus').textContent,/Korrektur gespeichert/);
  assert.equal(map.get('#reviewPhoto').hidden,false);
  assert.equal(photoCalls,1); // Kein unnötiges Neuladen des Bildes.
  assert.equal(map.get('#review-de').value,'Koralle');
  assert.equal(live.revision,2);
  assert.equal(live.review.taxonomy.de,'Koralle');
  await map.get('#reviewLoad').onclick();
  assert.equal(map.get('#review-de').value,'Koralle');
  assert.equal(map.get('#reviewPhoto').hidden,false);
  const again=map.get('#reviewList').children[0];await again.onclick();
  assert.equal(map.get('#reviewPhoto').hidden,false);
  assert.equal(map.get('#review-de').value,'Koralle');
  assert.equal(map.get('#reviewOriginal').textContent.includes('"level"'),false);
});

test('Kursleiterprüfung zeigt sechs Fotokacheln mit Status, Paging und Bearbeitung',async()=>{
  const {map,doc}=setupDom();
  const rows=Array.from({length:8},(_,index)=>{
    const item={...structuredClone(original),id:`a12b1234-1234-4123-8123-123456789ab${index}`,
      teamName:`Team ${index+1}`,revision:index+1,taxonomy:{level:'gruppe',group:'Fische',de:`Fisch ${index+1}`,
        confidence:['unsicher','wahrscheinlich','sicher'][index%3]}};
    if(index===0)item.review={status:'freigegeben',taxonomy:item.taxonomy,history:[]};
    return publicReviewItem(item);
  });
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='excursion-list')return{ok:true,json:async()=>({excursions:[{id:exc,title:'Jan2027',datasetName:'Rotes Meer'}]})};
    if(body.action==='review-list')return{ok:true,json:async()=>({observations:rows})};
    if(body.action==='shared-photo')return{ok:true,json:async()=>({data:'/9j/2Q=='})};
    throw Error('unexpected '+body.action);
  };
  const window={addEventListener(){},FarbatlasDialogs:{confirm:async()=>true}};
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window,sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#reviewLoadExc').onclick();
  await map.get('#reviewLoad').onclick();
  assert.equal(map.get('#reviewList').children.length,6);
  assert.equal(map.get('#reviewList').children[0].className,'review-observation-card');
  assert.equal(map.get('#reviewList').children[0].children[1].textContent,'F');
  assert.equal(map.get('#reviewList').children[1].children[1].textContent,'R2');
  const unsure=map.get('#reviewList').children[0].children[2];
  const probable=map.get('#reviewList').children[1].children[2];
  const certain=map.get('#reviewList').children[2].children[2];
  assert.equal(unsure.getAttribute('aria-label'),'Sicherheit: unsicher');
  assert.equal(unsure.children[0].className,'review-certainty-dot');
  assert.equal(unsure.children[1].className,'review-certainty-dot');
  assert.equal(probable.children[0].className,'review-certainty-dot');
  assert.equal(probable.children[1].className,'review-certainty-dot filled');
  assert.equal(certain.children[0].className,'review-certainty-dot filled');
  assert.equal(certain.children[1].className,'review-certainty-dot filled');
  assert.equal(map.get('#reviewPrev').disabled,true);
  assert.equal(map.get('#reviewNext').disabled,false);
  assert.equal(map.get('#reviewPageInfo').textContent,'Seite 1 von 2');
  assert.match(doc.head.children[0].textContent,/repeat\(6,minmax\(0,1fr\)\)/);
  await map.get('#reviewList').children[0].onclick();
  assert.equal(map.get('#reviewDetail').hidden,false);
  assert.equal(map.get('#reviewList').children[0].children[0].src,'data:image/jpeg;base64,/9j/2Q==');
  map.get('#reviewNext').onclick();
  assert.equal(map.get('#reviewList').children.length,2);
  assert.equal(map.get('#reviewPageInfo').textContent,'Seite 2 von 2');
  assert.equal(map.get('#reviewNext').disabled,true);
  map.get('#reviewPrev').onclick();
  assert.equal(map.get('#reviewList').children.length,6);
  assert.equal(map.get('#reviewPageInfo').textContent,'Seite 1 von 2');
});

test('Kursleiterprüfung filtert nach Prüfstatus, Team und Suchbegriff und sortiert wie die Freigabegalerie',async()=>{
  const {map,doc}=setupDom();
  const rows=[
    {team:'Alpha',day:'2026-12-15',status:'freigegeben',name:'Koralle'},
    {team:'Beta',day:'2026-12-17',status:'korrigiert',name:'Seestern'},
    {team:'Beta',day:'2026-12-16',status:'in_pruefung',name:'Seeigel'},
    {team:'Alpha',day:'2026-12-14',status:'offen',name:'Schwamm'},
  ].map((entry,index)=>{
    const taxonomy={level:'gruppe',group:entry.name,de:entry.name,confidence:'sicher'};
    const item={...structuredClone(original),id:`a12b1234-1234-4123-8123-123456789ab${index}`,
      teamName:entry.team,photoDate:entry.day,revision:index+1,taxonomy};
    if(entry.status!=='offen')item.review={status:entry.status,taxonomy,updatedAt:`2026-12-${String(14+index).padStart(2,'0')}T12:00:00Z`,history:[]};
    return publicReviewItem(item);
  });
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='excursion-list')return{ok:true,json:async()=>({excursions:[{id:exc,title:'Jan2027',datasetName:'Rotes Meer'}]})};
    if(body.action==='review-list')return{ok:true,json:async()=>({observations:rows})};
    if(body.action==='shared-photo')return{ok:true,json:async()=>({data:'/9j/2Q=='})};
    throw Error('unexpected '+body.action);
  };
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window:{addEventListener(){}},sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#reviewLoadExc').onclick();
  await map.get('#reviewLoad').onclick();
  assert.equal(map.get('#reviewList').children.length,4);

  map.get('#reviewStatusFilter').value='released';map.get('#reviewStatusFilter').onchange();
  assert.equal(map.get('#reviewList').children.length,1);
  assert.match(map.get('#reviewList').children[0]['aria-label'],/Koralle/);
  map.get('#reviewStatusFilter').value='in_revision';map.get('#reviewStatusFilter').onchange();
  assert.equal(map.get('#reviewList').children.length,2);
  map.get('#reviewStatusFilter').value='uncorrected';map.get('#reviewStatusFilter').onchange();
  assert.equal(map.get('#reviewList').children.length,1);
  assert.match(map.get('#reviewList').children[0]['aria-label'],/Schwamm/);

  map.get('#reviewStatusFilter').value='all';map.get('#reviewStatusFilter').onchange();
  map.get('#reviewSort').value='team';map.get('#reviewSort').onchange();
  assert.equal(map.get('#reviewTeamControl').hidden,false);
  assert.deepEqual(map.get('#reviewTeam').children.map(option=>option.textContent),['Alle Teams','Alpha','Beta']);
  map.get('#reviewTeam').value='Beta';map.get('#reviewTeam').onchange();
  assert.equal(map.get('#reviewList').children.length,2);
  map.get('#reviewSearch').value='Seeigel';map.get('#reviewSearch').oninput();
  assert.equal(map.get('#reviewList').children.length,1);
  assert.match(map.get('#reviewList').children[0]['aria-label'],/Seeigel/);

  map.get('#reviewSearch').value='';map.get('#reviewSort').value='day';map.get('#reviewSort').onchange();
  assert.equal(map.get('#reviewTeamControl').hidden,true);
  assert.match(map.get('#reviewList').children[0]['aria-label'],/Seestern/);
  assert.match(map.get('#reviewList').children[1]['aria-label'],/Seeigel/);
});

test('freigegebene Teamfotos laden direkt und öffnen die vollständige Galerie beim Anklicken',async()=>{
  const {map,doc}=setupDom();
  const secondId='a12b1234-1234-4123-8123-123456789ab0';
  const sharedRows=[
    {id,teamName:'Blau',excursionId:exc,reviewedAt:'2026-12-17T12:00:00Z',createdAt:'2026-12-17T10:00:00Z',photoDate:'2026-12-16',taxonomy:{level:'gruppe',de:'Koralle'}},
    {id:secondId,teamName:'Grün',excursionId:exc,reviewedAt:'2026-12-17T11:00:00Z',createdAt:'2026-12-17T11:00:00Z',photoDate:'2026-12-15',taxonomy:{level:'art',de:'Seestern',genus:'Asterias',species:'rubens'}}
  ];
  let photoCalls=0,openedGallery=null;
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='excursion-team-session')return{ok:true,json:async()=>({excursion:{id:exc}})};
    if(body.action==='shared-list')return{ok:true,json:async()=>({observations:sharedRows})};
    if(body.action==='shared-photo'){photoCalls++;return{ok:true,json:async()=>({data:body.id===id?'/9j/2Q==':'/9j/3Q=='})};}
    throw Error('unexpected '+body.action);
  };
  const window={addEventListener(){},FarbatlasOpenGallery:(items,selectedId)=>{openedGallery={items,selectedId};}};
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window,sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#sharedLoad').onclick();
  const tiles=map.get('#sharedList').children;
  assert.equal(tiles.length,2);
  assert.equal(photoCalls,2);
  assert.equal(tiles[0].className,'shared-observation-card');
  assert.equal(tiles[0].disabled,false);
  assert.equal(tiles[0].children.length,1);
  assert.equal(tiles[0].children[0].src,'data:image/jpeg;base64,/9j/2Q==');
  assert.match(tiles[0]['aria-label'],/Großansicht öffnen: Koralle · Team Blau/);
  await tiles[1].onclick();
  assert.deepEqual(Array.from(openedGallery.items,item=>item.id),[id,secondId]);
  assert.equal(openedGallery.selectedId,secondId);
  assert.equal(openedGallery.items[1].src,'data:image/jpeg;base64,/9j/3Q==');
  assert.equal(openedGallery.items[1].teamName,'Grün');
  assert.equal(openedGallery.items[1].date,'2026-12-15');
  assert.match(doc.head.children[0].textContent,/repeat\(auto-fill,minmax\(110px,1fr\)\)/);
  assert.match(doc.head.children[0].textContent,/aspect-ratio:1/);
});

test('Freigabevorschau zeigt höchstens sechs Kacheln und blättert zur nächsten Seite',async()=>{
  const {map,doc}=setupDom();
  const rows=Array.from({length:8},(_,index)=>({
    id:`a12b1234-1234-4123-8123-123456789ab${index}`,teamName:`Team ${index+1}`,excursionId:exc,
    taxonomy:{level:'gruppe',group:'Fische',de:`Fisch ${index+1}`}
  }));
  let openedGallery=null;
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='excursion-team-session')return{ok:true,json:async()=>({excursion:{id:exc}})};
    if(body.action==='shared-list')return{ok:true,json:async()=>({observations:rows})};
    if(body.action==='shared-photo')return{ok:true,json:async()=>({data:'/9j/2Q=='})};
    throw Error('unexpected '+body.action);
  };
  const window={addEventListener(){},FarbatlasOpenGallery:(items,selectedId)=>{openedGallery={items,selectedId};}};
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window,sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#sharedLoad').onclick();
  assert.equal(map.get('#sharedList').children.length,6);
  assert.equal(map.get('#sharedPaging').hidden,false);
  assert.equal(map.get('#sharedPrev').disabled,true);
  assert.equal(map.get('#sharedPageInfo').textContent,'Seite 1 von 2');
  map.get('#sharedNext').onclick();
  assert.equal(map.get('#sharedList').children.length,2);
  assert.equal(map.get('#sharedPageInfo').textContent,'Seite 2 von 2');
  assert.equal(map.get('#sharedNext').disabled,true);
  await map.get('#sharedList').children[0].onclick();
  assert.equal(openedGallery.items.length,8);
  assert.equal(openedGallery.selectedId,rows[6].id);
  map.get('#sharedPrev').onclick();
  assert.equal(map.get('#sharedList').children.length,6);
  assert.equal(map.get('#sharedPageInfo').textContent,'Seite 1 von 2');
});

test('Freigaben lassen sich nach Freigabezeit, Team und Erstellungstag ordnen; Suche filtert immer',async()=>{
  const {map,doc}=setupDom();
  const rows=[
    {id:'a12b1234-1234-4123-8123-123456789ab1',teamName:'Alpha',excursionId:exc,reviewedAt:'2026-12-16T17:00:00Z',createdAt:'2026-12-17T12:00:00Z',photoDate:'2026-12-14',taxonomy:{de:'Koralle'}},
    {id:'a12b1234-1234-4123-8123-123456789ab0',teamName:'Beta',excursionId:exc,reviewedAt:'2026-12-17T17:00:00Z',createdAt:'2026-12-15T12:00:00Z',photoDate:'2026-12-17',taxonomy:{de:'Seestern'}},
    {id:'a12b1234-1234-4123-8123-123456789ab2',teamName:'Beta',excursionId:exc,reviewedAt:'2026-12-15T17:00:00Z',createdAt:'2026-12-17T10:00:00Z',photoDate:'2026-12-13',taxonomy:{de:'Seeigel'}},
    {id:'a12b1234-1234-4123-8123-123456789ab3',teamName:'Alpha',excursionId:exc,reviewedAt:'2026-12-14T17:00:00Z',createdAt:'2026-12-15T09:00:00Z',photoDate:'2026-12-15',taxonomy:{de:'Schwamm'}},
    {id:'a12b1234-1234-4123-8123-123456789ab4',teamName:'Beta',excursionId:exc,reviewedAt:'2026-12-13T17:00:00Z',createdAt:'2026-12-17T09:00:00Z',taxonomy:{de:'Datum ohne EXIF'}}
  ];
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);
    if(body.action==='excursion-team-session')return{ok:true,json:async()=>({excursion:{id:exc}})};
    if(body.action==='shared-list')return{ok:true,json:async()=>({observations:rows})};
    if(body.action==='shared-photo')return{ok:true,json:async()=>({data:'/9j/2Q=='})};
    throw Error('unexpected '+body.action);
  };
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window:{addEventListener(){}},sessionStorage:{getItem:()=> 'test-token'},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  await map.get('#sharedLoad').onclick();
  assert.match(map.get('#sharedList').children[0]['aria-label'],/Seestern/);
  map.get('#sharedSort').value='team';map.get('#sharedSort').onchange();
  assert.equal(map.get('#sharedTeamControl').hidden,false);
  assert.deepEqual(map.get('#sharedTeam').children.map(option=>option.textContent),['Alle Teams','Alpha','Beta']);
  assert.deepEqual(map.get('#sharedList').children.map(group=>group.children[0].textContent),['Alpha','Beta']);
  map.get('#sharedTeam').value='Beta';map.get('#sharedTeam').onchange();
  const betaGallery=map.get('#sharedList').children[0];
  assert.equal(betaGallery.children[0].textContent,'Beta');
  assert.equal(betaGallery.children[1].children.length,3);
  assert.match(betaGallery.children[1].children[0]['aria-label'],/Seestern/);
  map.get('#sharedSearch').value='SEEIGEL';map.get('#sharedSearch').oninput();
  assert.equal(map.get('#sharedList').children[0].children[1].children.length,1);
  assert.match(map.get('#sharedList').children[0].children[1].children[0]['aria-label'],/Seeigel/);
  map.get('#sharedSearch').value='';map.get('#sharedSearch').oninput();
  map.get('#sharedSort').value='day';map.get('#sharedSort').onchange();
  assert.equal(map.get('#sharedTeamControl').hidden,true);
  assert.deepEqual(map.get('#sharedList').children.map(group=>group.children[0].textContent),['17.12.2026','15.12.2026','14.12.2026','13.12.2026','Datum unbekannt']);
  assert.match(map.get('#sharedList').children[0].children[1].children[0]['aria-label'],/Seestern/);
  assert.match(map.get('#sharedList').children[2].children[1].children[0]['aria-label'],/Koralle/);
  assert.match(map.get('#sharedList').children[4].children[1].children[0]['aria-label'],/Datum ohne EXIF/);
});

test('Kursleitung kann freigegebene Teambeobachtungen ohne Team-Anmeldung laden',async()=>{
  const {map,doc}=setupDom();
  const row={...publicReviewItem(original),reviewStatus:'freigegeben',teamName:'Blau',reviewedAt:'2026-12-17T12:00:00Z'};
  const calls=[];
  const fetch=async(url,options)=>{
    const body=JSON.parse(options.body);calls.push({url,body,authorization:options.headers.authorization});
    if(body.action==='excursion-list')return{ok:true,json:async()=>({excursions:[{id:exc,title:'Jan2027',datasetName:'Rotes Meer'}]})};
    if(body.action==='shared-list')return{ok:true,json:async()=>({observations:[row]})};
    if(body.action==='shared-photo')return{ok:true,json:async()=>({data:'/9j/2Q=='})};
    throw Error('unexpected '+body.action);
  };
  const client=await fs.readFile(path.join(here,'../observation-review-client.js'),'utf8');
  vm.runInNewContext(client,{document:doc,window:{addEventListener(){}},sessionStorage:{getItem:key=>key==='farbatlasCourseTokenV1'?'leader-token':null},fetch,console},{filename:'observation-review-client.js'});
  doc.onReady();
  assert.equal(map.get('#sharedExcursionControl').hidden,false);
  await map.get('#sharedLoad').onclick();
  assert.ok(calls.some(call=>call.url==='/api/excursions'&&call.body.action==='excursion-list'&&call.authorization==='Bearer leader-token'));
  assert.ok(calls.some(call=>call.body.action==='shared-list'&&call.body.excursionId===exc));
  assert.equal(map.get('#sharedExcursion').value,exc);
  assert.equal(map.get('#sharedList').children.length,1);
  assert.equal(map.get('#sharedList').children[0].children[0].src,'data:image/jpeg;base64,/9j/2Q==');
});
