/* Farbatlas Students – Ausbaupaket 2: eigenständiger, offlinefähiger Schülerarbeitsplatz. */
(() => {
  'use strict';
  const DB='farbatlas-students-p2-v1', STORE='queue', REF='references', SESSION='farbatlasStudentP2Scope';
  const $ = s => document.querySelector(s);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const token=()=>sessionStorage.getItem('farbatlasStudentTeamV1')||'';
  const state={identity:null,items:[],references:[],selected:-1,busy:false,urls:new Set(),scope:''};
  const key=()=>state.scope;
  const id=()=>crypto.randomUUID();
  function openDb() { return new Promise((resolve,reject)=>{
    const r=indexedDB.open(DB,1);
    r.onupgradeneeded=()=>{for(const store of [STORE,REF])if(!r.result.objectStoreNames.contains(store))r.result.createObjectStore(store);};
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });}
  async function transact(store, mode, fn) {
    const db=await openDb();try{return await new Promise((resolve,reject)=>{
      const tx=db.transaction(store,mode),obj=tx.objectStore(store);let request;
      try{request=fn(obj);}catch(e){tx.abort();reject(e);return;}
      tx.oncomplete=()=>resolve(request?.result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error('Lokale Sicherung fehlgeschlagen.'));
    });} finally{db.close();}
  }
  const get=(store,k)=>transact(store,'readonly',o=>o.get(k));
  const put=(store,k,v)=>transact(store,'readwrite',o=>o.put(v,k));
  const remove=(store,k)=>transact(store,'readwrite',o=>o.delete(k));
  const all=store=>transact(store,'readonly',o=>o.getAll());
  const status=(s,error=false)=>{const el=$('#studentStatus');if(el){el.textContent=s;el.style.color=error?'#9d2929':'#145e48';}};
  function revokeUrls(){for(const url of state.urls)URL.revokeObjectURL(url);state.urls.clear();}
  function urlFor(blob){const url=URL.createObjectURL(blob);state.urls.add(url);return url;}
  async function request(action,data={},bearer=token()) {
    if(!bearer)throw new Error('Bitte zuerst Team-PIN eingeben.');
    const response=await fetch('/api/student-observations',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+bearer},body:JSON.stringify({action,...data})});
    const contentType=String(response.headers.get('content-type')||'');
    if(!contentType.includes('application/json'))throw new Error('Serverantwort nicht lesbar; lokale Arbeit bleibt gespeichert.');
    const result=await response.json();if(!response.ok){const e=new Error(result.error||'Serverfehler');e.status=response.status;throw e;}return result;
  }
  async function getSession() {
    const response=await fetch('/api/excursions',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token()},body:JSON.stringify({action:'excursion-team-session'})});
    if(!response.ok)throw new Error('Team-Sitzung abgelaufen. Erneut mit PIN anmelden.');
    return response.json();
  }
  function decode(base64){const binary=atob(base64),result=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)result[i]=binary.charCodeAt(i);return new Blob([result],{type:'image/jpeg'});}
  async function encode(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
  async function canvasBlob(canvas,quality){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('JPEG-Komprimierung fehlgeschlagen.')),'image/jpeg',quality));}
  async function compress(file){
    if(!file || !/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size>30*1024*1024)throw new Error('Nur JPEG, PNG oder WebP bis 30 MB auswählen.');
    const bitmap=await createImageBitmap(file);try{
      let edge=Math.min(1600,Math.max(bitmap.width,bitmap.height));
      for(let attempt=0;attempt<12;attempt++){
        const scale=Math.min(1,edge/Math.max(bitmap.width,bitmap.height));
        const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
        const c=canvas.getContext('2d',{alpha:false});c.fillStyle='#fff';c.fillRect(0,0,canvas.width,canvas.height);c.drawImage(bitmap,0,0,canvas.width,canvas.height);
        for(const quality of [.8,.68,.55,.42,.30]){const blob=await canvasBlob(canvas,quality);if(blob.size<=400*1024)return blob;}
        edge=Math.floor(edge*.8);
      }
      throw new Error('Bild kann nicht ausreichend komprimiert werden.');
    } finally {bitmap.close?.();}
  }
  function filenameTaxonomy(ref){
    const parts=String(ref?.name||'').split('#');
    if(parts.length<9)return null;
    const clean=x=>String(x||'').trim().replaceAll('_',' ').replace(/^xxx$/i,'');
    const [family,genus,species,de,en]=parts.slice(0,5).map(clean);
    let group=$('#studentGroup').value.trim();
    if(!group && family && typeof GROUPS!=='undefined'){
      const normalized=family.toLocaleLowerCase('de').replaceAll('_',' ');
      group=Object.keys(GROUPS).find(name=>Array.isArray(GROUPS[name]?.[3]) && GROUPS[name][3].some(f=>String(f).toLocaleLowerCase('de').replaceAll('_',' ')===normalized))||'';
    }
    return {group,family,genus,species,de,en};
  }
  function chosenTaxonomy(){
    const level=$('#studentLevel').value, fields=['group','family','genus','species','de','en'];
    return {level,confidence:$('#studentConfidence').value,...Object.fromEntries(fields.map(k=>[k,$('#student'+k[0].toUpperCase()+k.slice(1)).value.trim()]))};
  }
  function setTaxonomy(t){for(const k of ['group','family','genus','species','de','en'])$('#student'+k[0].toUpperCase()+k.slice(1)).value=t[k]||'';$('#studentLevel').value=t.level||'unbestimmt';$('#studentConfidence').value=t.confidence||'unsicher';}
  function clearFields(){setTaxonomy({});$('#studentNote').value='';$('#studentFile').value='';}
  async function renderQueue(){
    const rows=(await all(STORE)).filter(x=>x.scope===key());
    state.items=rows;
    revokeUrls();
    const pending=rows.filter(x=>x.status!=='synchronisiert').length;
    $('#studentPending').textContent=`${pending} lokal ausstehend · ${rows.length} auf diesem Gerät`;$('#studentSync').disabled=!pending || state.busy;
    $('#studentQueue').replaceChildren();
    for(const row of rows.sort((a,b)=>a.createdAt.localeCompare(b.createdAt))){
      const card=document.createElement('article');card.className='student-card';
      const img=document.createElement('img');img.src=urlFor(row.blob);img.alt='Eigenes Unterwasserfoto';
      const info=document.createElement('div');info.innerHTML=`<b>${esc(row.taxonomy?.species||row.taxonomy?.genus||row.taxonomy?.group||'Unbestimmt')}</b><br><small>${esc(row.status)} · ${esc(row.error||'')}</small>`;
      const use=document.createElement('button');use.className='btn';use.textContent='Bestimmung bearbeiten';use.onclick=()=>{state.selected=rows.findIndex(x=>x.id===row.id);$('#studentEditId').value=row.id;setTaxonomy(row.taxonomy);$('#studentNote').value=row.description||'';$('#studentOwn').src=urlFor(row.blob);status('Bestimmung bearbeiten und lokal speichern.');};
      const del=document.createElement('button');del.className='btn';del.textContent='Entfernen';del.onclick=()=>safe(async()=>{if(!await window.FarbatlasDialogs.confirm('Diese Beobachtung entfernen?'))return;
        if(row.revision){await put(STORE,row.id,{...row,status:'zu-löschen',error:''});}
        else await remove(STORE,row.id);
        await renderQueue();});
      info.append(use,del);card.append(img,info);$('#studentQueue').append(card);
    }
  }
  async function refreshIdentity(){
    if(!token()){status('Team-PIN über „Exkursion & Teams“ eingeben.');return;}
    const r=await getSession();const scope=r.excursion.id+':'+r.team.id;
    if(state.scope!==scope){state.scope=scope;state.identity=r;state.references=await get(REF,scope)||[];renderReferences();await renderQueue();}
    const pendingSession=JSON.parse(sessionStorage.getItem(SESSION)||'null');
    if(pendingSession?.scope===scope && pendingSession?.token!==token())status('Team-Sitzung wurde gewechselt. Lokale Teamdaten sind an dieses Gerät gebunden.');
    state.identity=r;sessionStorage.setItem(SESSION,JSON.stringify({token:token(),scope,excursion:r.excursion,team:r.team}));$('#studentIdentity').textContent=`${r.excursion.title} · Team ${r.team.name}`;
    status(navigator.onLine?'Teamzugang geprüft.':'Offline: nur lokale Beobachtungen nutzbar.');
  }
  async function save(){
    const cached=JSON.parse(sessionStorage.getItem(SESSION)||'null');
    if(!state.scope || cached?.token!==token())throw new Error('Team-Sitzung zuerst online prüfen oder zuletzt geprüfte Offline-Sitzung wiederherstellen.');
    const editId=$('#studentEditId').value;const previous=state.items.find(x=>x.id===editId);
    if(previous?.status==='zu-löschen')throw new Error('Beobachtung zum Löschen vorgemerkt.');
    const file=$('#studentFile').files[0];if(!previous && !file)throw new Error('Foto auswählen oder aufnehmen.');
    status('Foto wird lokal komprimiert und gesichert …');
    const blob=previous?.blob||await compress(file);
    const taxonomy=chosenTaxonomy();const now=new Date().toISOString();
    const item={id:previous?.id||id(),scope:key(),createdAt:previous?.createdAt||now,blob,taxonomy,description:$('#studentNote').value.trim().slice(0,500),revision:previous?.revision||0,status:previous?.revision?'geändert':'bereit',error:''};
    if(!taxonomy.level)taxonomy.level='unbestimmt';
    const required={gruppe:['group'],familie:['group','family'],gattung:['group','family','genus'],art:['group','family','genus','species']}[taxonomy.level]||[];
    if(required.some(k=>!taxonomy[k]))throw new Error('Bitte alle Felder der gewählten Bestimmungsstufe ausfüllen.');
    await put(STORE,item.id,item);$('#studentEditId').value='';clearFields();$('#studentOwn').removeAttribute('src');await renderQueue();status('Beobachtung dauerhaft auf diesem Gerät gespeichert.');
  }
  async function synchronize(){
    if(!state.scope||state.busy)return;
    const originalScope=state.scope;
    state.busy=true;$('#studentSync').disabled=true;
    try {
      await refreshIdentity();
      if(state.scope!==originalScope)throw new Error('Teamidentität wurde geändert. Keine fremden Uploads versendet.');
      const rows=(await all(STORE)).filter(x=>x.scope===originalScope&&x.status!=='synchronisiert');
      let done=0;
      for(const row of rows){
        const current=await get(STORE,row.id);if(!current||current.scope!==originalScope||current.status==='synchronisiert')continue;
        if(row.status==='zu-löschen'){
          await request('observation-delete',{id:row.id,expectedRevision:row.revision});await remove(STORE,row.id);done++;continue;
        }
        try {
          const result=row.revision ? await request('observation-update',{id:row.id,expectedRevision:row.revision,taxonomy:row.taxonomy,description:row.description})
            : await request('observation-create',{id:row.id,photo:await encode(row.blob),taxonomy:row.taxonomy,description:row.description});
          await put(STORE,row.id,{...row,revision:result.observation.revision,status:'synchronisiert',error:''});done++;
        } catch(error){await put(STORE,row.id,{...row,status:error.status===409?'Konflikt':'Fehler',error:error.message});if(error.status===401||error.status===403)break;}
      }
      status(`${done} Beobachtung(en) synchronisiert. Fehler bleiben lokal erhalten.`);
    }catch(error){status('Synchronisierung unterbrochen: '+error.message+' · Daten bleiben lokal.',true);}
    finally{state.busy=false;await renderQueue();}
  }
  function renderReferences(){
    const select=$('#studentReferences');select.replaceChildren();$('#studentCopyReference').disabled=true;
    for(const r of state.references){const o=document.createElement('option');o.value=r.index;o.textContent=r.name?.split('#').slice(1,5).join(' · ')||r.name;select.append(o);}
    $('#studentRefCount').textContent=`${state.references.length} Referenzbilder vorbereitet`;
  }
  async function loadReferences(){
    await refreshIdentity();const result=await request('student-reference-list');
    await put(REF,key(),result.references);state.references=result.references;renderReferences();status('Referenztaxonomie offline gespeichert. Für Offlinebilder gewünschte Vergleichsfotos einzeln vorbereiten.');
  }
  async function cacheAllReferences(){
    if(!state.references.length)await loadReferences();
    let ready=0,failed=0;
    for(const r of state.references){
      const k=`${key()}:image:${r.index}:${r.tag}`;
      if(await get(REF,k)){ready++;continue;}
      try{
        const response=await request('student-reference-image',{index:r.index});
        await put(REF,k,decode(response.data));ready++;
      }catch(error){failed++;status(`Offlinebilder: ${ready} vorbereitet, ${failed} fehlgeschlagen · ${error.message}`,true);
        if(!navigator.onLine)break;
      }
      if(ready%10===0)status(`Offlinebilder: ${ready} von ${state.references.length} gespeichert …`);
    }
    status(`Offline-Vorbereitung: ${ready}/${state.references.length} Bilder lokal gespeichert; ${failed} fehlgeschlagen.`,Boolean(failed));
  }
  async function loadMyObservations(){
    await refreshIdentity();
    const response=await request('observations-list');let added=0;
    for(const item of response.observations){
      if(await get(STORE,item.id))continue; // Ungesendete lokale Daten niemals überschreiben.
      const result=await request('observation-photo',{id:item.id});
      await put(STORE,item.id,{...item,scope:key(),blob:decode(result.data),status:'synchronisiert',error:''});added++;
    }
    await renderQueue();status(`${added} Teambeobachtung(en) zusätzlich lokal übernommen.`);
  }
  async function showReference(){
    const number=Number($('#studentReferences').value),r=state.references.find(x=>x.index===number);
    if(!r)throw new Error('Referenzbild auswählen.');
    let blob=await get(REF,`${key()}:image:${number}:${r.tag}`);
    if(!blob){const response=await request('student-reference-image',{index:number});blob=decode(response.data);await put(REF,`${key()}:image:${number}:${r.tag}`,blob);}
    $('#studentReference').src=urlFor(blob);
    const t=filenameTaxonomy(r);if(t){
      // Nur die tatsächlich bekannte Stufe übernehmen: keine erfundene Gruppenzuordnung.
      const group=$('#studentGroup').value.trim(),level=t.species&&t.genus&&t.family&&group?'art':t.genus&&t.family&&group?'gattung':t.family&&group?'familie':group?'gruppe':'unbestimmt';
      $('#studentCopyReference').onclick=()=>{setTaxonomy({level,group,family:t.family,genus:t.genus,species:t.species,de:t.de,en:t.en,confidence:'unsicher'});status('Vorschlag übernommen – bitte taxonomische Stufe und Sicherheit überprüfen.');};
    }
    status('Vergleichsbild für die Offline-Nutzung zwischengespeichert.');
  }
  const safe=fn=>Promise.resolve().then(fn).catch(e=>status(e.message||String(e),true));
  function init(){
    if($('#studentToggle')||!$('.access-stack'))return;
    const button=document.createElement('button');button.id='studentToggle';button.className='access-toggle';button.style.background='#176b55';button.textContent='🔬 Schülerarbeitsplatz';
    const panel=document.createElement('section');panel.id='studentPanel';panel.className='access-panel hidden';
    panel.innerHTML=`<div class="access-card student-workspace"><button id="studentClose" class="btn">✕ Zuklappen</button><h3>Schülerarbeitsplatz · Ausbaupaket 2</h3><p id="studentIdentity">Bitte als Schülerteam anmelden.</p><button class="btn" id="studentCheck">Teamzugang prüfen</button><div id="studentStatus" role="status" aria-live="polite"></div>
      <h4>Eigenes Foto &amp; Beobachtung</h4><input id="studentEditId" type="hidden"><label>Foto aufnehmen oder auswählen <input id="studentFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <div class="student-compare"><figure><img id="studentOwn" alt="Eigenes Foto"><figcaption>Eigenes Foto</figcaption></figure><figure><img id="studentReference" alt="Vergleichsfoto"><figcaption>Referenzbild (nur lesen)</figcaption></figure></div>
      <div class="student-row"><button class="btn" id="studentLoadReferences">Referenzen vorbereiten</button><select id="studentReferences" aria-label="Referenzart"></select><button class="btn" id="studentShowReference">Foto vergleichen / offline merken</button><button class="btn" id="studentCacheAll">Alle kleinen Referenzbilder offline vorbereiten</button><button class="btn" id="studentCopyReference">Bestimmung übernehmen</button></div><small id="studentRefCount"></small>
      <div class="student-fields"><label>Stufe <select id="studentLevel"><option value="unbestimmt">Unbestimmt</option><option value="gruppe">Gruppe</option><option value="familie">Familie</option><option value="gattung">Gattung</option><option value="art">Art</option></select></label><label>Gruppe <input id="studentGroup" maxlength="100"></label><label>Familie <input id="studentFamily" maxlength="100"></label><label>Gattung <input id="studentGenus" maxlength="100"></label><label>Art <input id="studentSpecies" maxlength="100"></label><label>Deutscher Name <input id="studentDe" maxlength="100"></label><label>Englischer Name <input id="studentEn" maxlength="100"></label><label>Sicherheit <select id="studentConfidence"><option value="unsicher">Unsicher</option><option value="wahrscheinlich">Wahrscheinlich</option><option value="sicher">Sicher</option></select></label></div><label>Beobachtungsnotiz <textarea id="studentNote" maxlength="500" rows="2"></textarea></label>
      <div class="student-row"><button id="studentSave" class="btn primary">Lokal speichern</button><button id="studentSync" class="btn good">Ausstehende Uploads synchronisieren</button></div><p id="studentPending"></p><p><small>Nur komprimierte Unterrichtsbilder (max. 400 KB). Daten verbleiben bis zur erfolgreichen Synchronisierung auf diesem Gerät. Vor Gerätewechsel synchronisieren. Referenzatlas wird niemals überschrieben.</small></p><button id="studentLoadMy" class="btn">Meine Teambeobachtungen vom Server laden</button><div id="studentQueue"></div></div>`;
    const style=document.createElement('style');style.textContent='.student-workspace{display:grid;gap:10px;min-width:0;max-width:100%}.student-workspace label{display:grid;gap:4px}.student-workspace input,.student-workspace textarea,.student-workspace select{box-sizing:border-box;width:100%;min-width:0;max-width:100%;padding:9px;border:1px solid #a4ced2;border-radius:8px}.student-compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0;max-width:100%}.student-compare figure{margin:0;min-width:0}.student-compare img{width:100%;min-width:0;height:220px;object-fit:contain;background:#e4f0f2}.student-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-width:0;max-width:100%}.student-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;min-width:0;max-width:100%}.student-card{display:grid;grid-template-columns:100px 1fr;gap:12px;border:1px solid #a4ced2;border-radius:10px;padding:10px;margin:8px 0}.student-card img{width:100px;height:100px;object-fit:contain}.student-row>*{box-sizing:border-box;min-width:0;max-width:100%}.student-row select{flex:1 1 100%;width:100%}.student-row button{white-space:normal;overflow-wrap:anywhere}@media(max-width:520px){.student-compare,.student-fields{grid-template-columns:minmax(0,1fr)}}';document.head.append(style);
    $('.access-stack').prepend(panel);$('.access-stack').prepend(button);
    button.onclick=()=>{panel.classList.remove('hidden');safe(refreshIdentity);};$('#studentClose').onclick=()=>panel.classList.add('hidden');$('#studentCheck').onclick=()=>safe(refreshIdentity);
    $('#studentLoadMy').onclick=()=>safe(loadMyObservations);$('#studentCacheAll').onclick=()=>safe(cacheAllReferences);
    $('#studentSave').onclick=()=>safe(save);$('#studentSync').onclick=()=>safe(synchronize);$('#studentLoadReferences').onclick=()=>safe(loadReferences);$('#studentShowReference').onclick=()=>safe(showReference);
    $('#studentFile').onchange=()=>safe(async()=>{const file=$('#studentFile').files[0];if(!file)return;const blob=await compress(file);$('#studentOwn').src=urlFor(blob);status(`Foto vorbereitet: ${Math.round(blob.size/1024)} KB. Jetzt lokal speichern.`);});
    window.addEventListener('online',()=>{if(state.scope){status('Verbindung wieder verfügbar. Teamzugang und Warteschlange werden geprüft.');safe(synchronize);}});
    window.addEventListener('beforeunload',()=>revokeUrls());
    // Die Offline-Identität gilt nur für exakt dasselbe Teamtoken im selben Browser-Tab.
    try { const cached=JSON.parse(sessionStorage.getItem(SESSION)||'null');if(cached?.token && cached.token===token() && /^[A-Za-z0-9_-]{12}:[A-Za-z0-9_-]{12}$/.test(cached.scope)){
      state.scope=cached.scope;state.identity={excursion:cached.excursion,team:cached.team};
      $('#studentIdentity').textContent=`Offline-Arbeitsbereich: ${cached.excursion.title} · ${cached.team.name}`;
      safe(async()=>{state.references=await get(REF,key())||[];renderReferences();await renderQueue();status('Offline-Arbeit bereit; Synchronisation erfordert eine gültige Online-Sitzung.');});
    }}catch{}
    // Kein automatischer Versand beim Verbindungswechsel: erst die aktuelle Team-Sitzung prüfen.
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
