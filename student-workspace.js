(() => {
  'use strict';
  const DB='farbatlas-students-p2-v1', STORE='queue', REF='references', SESSION='farbatlasStudentP2Scope', QUEUE_PAGE_SIZE=6;
  const $ = s => document.querySelector(s);
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const token=()=>sessionStorage.getItem('farbatlasStudentTeamV1')||'';
  const state={identity:null,items:[],references:[],selected:-1,busy:false,referenceCacheBusy:false,urls:new Set(),scope:'',referenceIndex:0,currentReference:null,referenceLoadId:0,referenceObjectUrl:'',draftPhoto:null,draftPhotoDate:'',queuePage:0};
  const protectedPhotoSelector='#content .photo img,#modalContent .gallery-stage img.full,#learnContent .learn img,#studentOwn,.student-card img,#studentReference,#studentMagnifier img,#atlasMagnifier img';
  ['contextmenu','dragstart'].forEach(type=>document.addEventListener(type,event=>{
    if(event.target?.closest?.(protectedPhotoSelector))event.preventDefault();
  },true));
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
  const syncProgress=(s,error=false)=>{const el=$('#studentSyncProgress');if(el){el.textContent=s;el.style.color=error?'#9d2929':'#145e48';}status(s,error);};
  async function photoCaptureDate(file){
    const readDate=window.FarbatlasPhotoMetadata?.readCaptureDate;
    if(typeof readDate!=='function')throw new Error('Fotodatums-Erkennung ist nicht verfügbar.');
    return readDate(file);
  }
  function memberDisplayName(member){
    if(typeof member?.name==='string')return member.name;
    const initial=String(member?.lastInitial||''),suffix=initial&&/^\p{L}$/u.test(initial)?`${initial}.`:initial;
    return [member?.firstName,suffix].filter(Boolean).join(' ');
  }
  function renderTeamIdentity(identity){
    const heading=$('#studentIdentity');
    heading.replaceChildren(document.createTextNode(`${identity.excursion.title} · Team `));
    const teamLink=document.createElement('button');teamLink.type='button';teamLink.className='student-team-link';
    teamLink.setAttribute('aria-haspopup','dialog');teamLink.setAttribute('aria-label',`Informationen zu Team ${identity.team.name}`);
    teamLink.append(document.createTextNode(identity.team.name+' '));
    const infoIcon=document.createElement('span');infoIcon.className='student-team-info-icon';infoIcon.textContent='ⓘ';infoIcon.setAttribute('aria-hidden','true');teamLink.append(infoIcon);
    teamLink.onclick=()=>safe(showTeamInfo);
    heading.append(teamLink);
  }
  async function showTeamInfo(){
    const identity=state.identity;if(!identity)return;
    const dialog=$('#studentTeamInfo'),memberList=$('#studentTeamMembers');
    $('#studentTeamName').textContent=identity.team.name;
    memberList.replaceChildren();
    const members=identity.team.members||[];
    for(const member of members){const item=document.createElement('li');item.textContent=memberDisplayName(member);memberList.append(item);}
    if(!members.length){const item=document.createElement('li');item.textContent='Mitgliedsnamen sind offline nicht verfügbar.';memberList.append(item);}
    $('#studentTeamObservationCount').textContent='Wird geladen …';
    dialog.showModal();
    try{
      const result=await request('observations-list');
      $('#studentTeamObservationCount').textContent=String(result.observations.length);
    }catch(error){
      $('#studentTeamObservationCount').textContent='Derzeit nicht verfügbar';
      status(`Serverzahl konnte nicht geladen werden: ${error.message}`,true);
    }
  }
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
    let group=String(ref.group||$('#studentGroup').value).trim();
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
  function setOwnPhoto(source=''){
    const image=$('#studentOwn'),placeholder=$('#studentOwnPlaceholder');
    if(source){image.src=source;image.classList.remove('hidden');placeholder.classList.add('hidden');}
    else{image.removeAttribute('src');image.classList.add('hidden');placeholder.classList.remove('hidden');}
  }
  function localRowsMissingFromServer(rows,serverIds){
    return rows.filter(row=>(row.status==='synchronisiert'||row.status==='zu-löschen')&&!serverIds.has(row.id));
  }
  function paginateQueue(rows,page){
    const pageCount=Math.ceil(rows.length/QUEUE_PAGE_SIZE);
    const currentPage=Math.max(0,Math.min(page,pageCount-1));
    return{pageCount,currentPage,rows:rows.slice(currentPage*QUEUE_PAGE_SIZE,(currentPage+1)*QUEUE_PAGE_SIZE)};
  }
  function restorePendingDeletion(row){
    const {statusBeforeDeletion,...rest}=row;
    return{...rest,status:statusBeforeDeletion||(row.revision?'synchronisiert':'bereit'),error:''};
  }
  function clearFields({keepPhoto=false}={}){setTaxonomy({});$('#studentPlace').value='';$('#studentAuthor').value='';$('#studentNote').value='';$('#studentFile').value='';if(!keepPhoto){state.draftPhoto=null;state.draftPhotoDate='';setOwnPhoto();}}
  async function renderQueue(){
    const rows=(await all(STORE)).filter(x=>x.scope===key());
    state.items=rows;
    revokeUrls();
    const pending=rows.filter(x=>x.status!=='synchronisiert').length;
    $('#studentPending').textContent=`${pending} lokal ausstehend · ${rows.length} auf diesem Gerät`;$('#studentSync').disabled=!pending || state.busy;
    const page=paginateQueue(rows.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)),state.queuePage);
    state.queuePage=page.currentPage;
    const paging=$('#studentQueuePaging');paging.replaceChildren();paging.classList.toggle('hidden',page.pageCount<=1);
    if(page.pageCount>1){
      const previous=document.createElement('button');previous.type='button';previous.className='btn';previous.textContent='← Zurück';previous.setAttribute('aria-label','Vorherige Seite der Teambeobachtungen');previous.disabled=page.currentPage===0;previous.onclick=()=>{state.queuePage=page.currentPage-1;safe(renderQueue);};
      const label=document.createElement('span');label.className='student-queue-page';label.setAttribute('role','status');label.setAttribute('aria-live','polite');label.textContent=`Seite ${page.currentPage+1} von ${page.pageCount}`;
      const next=document.createElement('button');next.type='button';next.className='btn';next.textContent='Weiter →';next.setAttribute('aria-label','Nächste Seite der Teambeobachtungen');next.disabled=page.currentPage===page.pageCount-1;next.onclick=()=>{state.queuePage=page.currentPage+1;safe(renderQueue);};
      paging.append(previous,label,next);
    }
    $('#studentQueue').replaceChildren();
    for(const row of page.rows){
      const deletionPending=row.status==='zu-löschen';
      const card=document.createElement('article');card.className='student-card';card.classList.toggle('student-card-deletion-pending',deletionPending);
      const img=document.createElement('img');img.src=urlFor(row.blob);img.alt='Teambeobachtung';
      const actions=document.createElement('div');actions.className='student-card-actions';
      const use=document.createElement('button');use.type='button';use.className='student-card-action student-card-edit';use.textContent='✎';use.title='Bestimmung bearbeiten';use.setAttribute('aria-label','Bestimmung bearbeiten');use.onclick=()=>{state.selected=rows.findIndex(x=>x.id===row.id);$('#studentEditId').value=row.id;$('#studentFile').value='';state.draftPhoto=row.blob;state.draftPhotoDate=row.photoDate||'';setTaxonomy(row.taxonomy);$('#studentPlace').value=row.place||'';$('#studentAuthor').value=row.author||'';$('#studentNote').value=row.description||'';setOwnPhoto(urlFor(row.blob));status('Bestimmung bearbeiten und lokal speichern.');const image=$('#studentOwn'),scrollToImage=()=>image.scrollIntoView({behavior:'smooth',block:'center'});const ready=typeof image.decode==='function'?image.decode():Promise.resolve();ready.then(scrollToImage).catch(error=>{status(`Eigenes Foto konnte nicht geladen werden: ${error.message}`,true);scrollToImage();});};
      const del=document.createElement('button');del.type='button';del.className='student-card-action student-card-delete';del.textContent='🗑';del.title='Beobachtung entfernen';del.setAttribute('aria-label','Beobachtung entfernen');del.onclick=()=>safe(async()=>{const warning=row.revision?'\n\nACHTUNG - nach einer Synchronisation wird das Bild auch vom Server endgültig gelöscht':'';if(!await window.FarbatlasDialogs.confirm(`Diese Beobachtung entfernen?${warning}`))return;
        if(row.revision){await put(STORE,row.id,{...row,status:'zu-löschen',statusBeforeDeletion:row.status,error:''});}
        else await remove(STORE,row.id);
        await renderQueue();});
      if(deletionPending){
        const mark=document.createElement('div');mark.className='student-card-delete-mark';mark.textContent='LÖSCHUNG VORGEMERKT';mark.setAttribute('role','status');
        const undo=document.createElement('button');undo.type='button';undo.className='student-card-delete-undo';undo.textContent='Löschung aufheben';undo.disabled=state.busy;undo.onclick=()=>safe(async()=>{
          const current=await get(STORE,row.id);
          if(!current||current.scope!==key()||current.status!=='zu-löschen')return;
          await put(STORE,row.id,restorePendingDeletion(current));await renderQueue();
          syncProgress('Löschvormerkung aufgehoben. Die Beobachtung bleibt auf dem Server.');
        });
        card.append(img,mark,undo);
      }
      else{card.append(img,actions);}
      actions.append(use,del);$('#studentQueue').append(card);
    }
  }
  async function refreshIdentity(){
    if(!token()){status('Team-PIN über „Exkursion & Teams“ eingeben.');$('#studentLoginShortcut')?.classList.remove('hidden');return;}
    let r;
    try{r=await getSession();}catch(error){$('#studentLoginShortcut')?.classList.remove('hidden');throw error;}
    $('#studentLoginShortcut')?.classList.add('hidden');
    const scope=r.excursion.id+':'+r.team.id;
    if(state.scope!==scope){state.scope=scope;state.identity=r;state.references=await get(REF,scope)||[];renderReferences();await renderQueue();}
    const pendingSession=JSON.parse(sessionStorage.getItem(SESSION)||'null');
    if(pendingSession?.scope===scope && pendingSession?.token!==token())status('Team-Sitzung wurde gewechselt. Lokale Teamdaten sind an dieses Gerät gebunden.');
    state.identity=r;sessionStorage.setItem(SESSION,JSON.stringify({token:token(),scope,excursion:r.excursion,team:r.team}));renderTeamIdentity(r);
    status(navigator.onLine?'Teamzugang geprüft.':'Offline: nur lokale Beobachtungen nutzbar.');
  }
  async function save(){
    const cached=JSON.parse(sessionStorage.getItem(SESSION)||'null');
    if(!state.scope || cached?.token!==token())throw new Error('Team-Sitzung zuerst online prüfen oder zuletzt geprüfte Offline-Sitzung wiederherstellen.');
    const editId=$('#studentEditId').value;const previous=state.items.find(x=>x.id===editId);
    if(previous?.status==='zu-löschen')throw new Error('Beobachtung zum Löschen vorgemerkt.');
    const file=$('#studentFile').files[0];if(!previous && !file && !state.draftPhoto)throw new Error('Foto auswählen oder aufnehmen.');
    status('Foto wird lokal komprimiert und gesichert …');
    const blob=file?await compress(file):previous?.blob||state.draftPhoto;
    state.draftPhoto=blob;
    const photoDate=previous?(previous.photoDate||''):file?await photoCaptureDate(file):(state.draftPhotoDate||'');
    state.draftPhotoDate=photoDate;
    const taxonomy=chosenTaxonomy();const now=new Date().toISOString();
    const item={id:previous?.id||id(),scope:key(),createdAt:previous?.createdAt||now,photoDate,blob,taxonomy,place:$('#studentPlace').value.trim().slice(0,100),author:$('#studentAuthor').value.trim().slice(0,100),description:$('#studentNote').value.trim().slice(0,500),revision:previous?.revision||0,status:previous?.revision?'geändert':'bereit',error:''};
    if(!taxonomy.level)taxonomy.level='unbestimmt';
    const required={gruppe:['group'],familie:['group','family'],gattung:['group','family','genus'],art:['group','family','genus','species']}[taxonomy.level]||[];
    if(required.some(k=>!taxonomy[k]))throw new Error('Bitte alle Felder der gewählten Bestimmungsstufe ausfüllen.');
    await put(STORE,item.id,item);$('#studentEditId').value='';clearFields({keepPhoto:true});await renderQueue();if(state.draftPhoto)setOwnPhoto(urlFor(state.draftPhoto));status('Lokal gespeichert, noch nicht synchronisiert. Das Foto bleibt für die nächste Bestimmung ausgewählt; Sie können es ersetzen.');
  }
  async function synchronize(){
    if(!state.scope||state.busy)return;
    const originalScope=state.scope;
    state.busy=true;$('#studentSync').disabled=true;
    syncProgress('Teamzugang wird geprüft …');
    try {
      await refreshIdentity();
      if(state.scope!==originalScope)throw new Error('Teamidentität wurde geändert. Keine fremden Uploads versendet.');
      const rows=(await all(STORE)).filter(x=>x.scope===originalScope&&x.status!=='synchronisiert');
      let done=0,failed=0;
      if(!rows.length)syncProgress('Keine ausstehenden Uploads. Die lokal gespeicherten Bestimmungen bleiben auf diesem Gerät.');
      for(let index=0;index<rows.length;index++){
        const row=rows[index],label=row.taxonomy?.de||row.taxonomy?.species||row.taxonomy?.genus||row.taxonomy?.group||'Bestimmung';
        const current=await get(STORE,row.id);if(!current||current.scope!==originalScope||current.status==='synchronisiert'){syncProgress(`${index+1}/${rows.length}: Eintrag bereits verarbeitet.`);continue;}
        syncProgress(`${index+1}/${rows.length}: „${label}“ wird synchronisiert …`);
        if(row.status==='zu-löschen'){
          try{
            await request('observation-delete',{id:row.id,expectedRevision:row.revision});
            await remove(STORE,row.id);done++;
            syncProgress(`${index+1}/${rows.length}: Löschung übertragen.`);
          }catch(error){
            if(error.status===404){
              await remove(STORE,row.id);done++;
              syncProgress(`${index+1}/${rows.length}: Bereits nicht mehr auf dem Server vorhanden; lokale Löschvormerkung entfernt.`);
              continue;
            }
            failed++;await put(STORE,row.id,{...row,status:'zu-löschen',error:error.message});
            syncProgress(`${index+1}/${rows.length}: Löschung fehlgeschlagen: ${error.message}`,true);
            if(error.status===401||error.status===403)break;
          }
          continue;
        }
        try {
          const result=row.revision ? await request('observation-update',{id:row.id,expectedRevision:row.revision,taxonomy:row.taxonomy,place:row.place,author:row.author,description:row.description,photoDate:row.photoDate})
            : await request('observation-create',{id:row.id,photo:await encode(row.blob),taxonomy:row.taxonomy,place:row.place,author:row.author,description:row.description,photoDate:row.photoDate});
          await put(STORE,row.id,{...row,revision:result.observation.revision,status:'synchronisiert',error:''});done++;
          syncProgress(`${index+1}/${rows.length}: „${label}“ übertragen; lokale Kopie bleibt erhalten.`);
        } catch(error){failed++;await put(STORE,row.id,{...row,status:error.status===409?'Konflikt':'Fehler',error:error.message});syncProgress(`${index+1}/${rows.length}: „${label}“ fehlgeschlagen: ${error.message}`,true);if(error.status===401||error.status===403)break;}
      }
      const localCount=(await all(STORE)).filter(x=>x.scope===originalScope).length;
      syncProgress(`${done} Eintrag/Einträge verarbeitet, ${failed} fehlgeschlagen. ${localCount} Bestimmung(en) bleiben auf diesem Gerät gespeichert.`,Boolean(failed));
    }catch(error){syncProgress('Synchronisierung unterbrochen: '+error.message+' · Lokale Bestimmungen bleiben erhalten.',true);}
    finally{state.busy=false;await renderQueue();}
  }
  function referenceRecord(ref){
    const parts=String(ref?.name||'').split('#');
    const clean=value=>String(value||'').replaceAll('_',' ').trim().replace(/^xxx$/i,'');
    const [family,genus,species,de,en]=parts.slice(0,5).map(clean);
    const group=String(ref?.group||Object.keys(GROUPS).find(name=>(GROUPS[name]?.[3]||[]).some(item=>norm(item)===norm(family)))||'Sonstige');
    return{family,genus,species,de,en,group};
  }
  function referenceTitle(ref){
    const record=referenceRecord(ref);
    return record.de||[record.genus,record.species].filter(Boolean).join(' ')||ref.name||'Unbenanntes Referenzbild';
  }
  function currentReferenceList(){
    const query=norm($('#studentReferenceSearch').value.trim());
    if(query)return state.references.filter(ref=>matchesSearch(referenceRecord(ref),query));
    const group=$('#studentReferenceGroup').value;
    if(!group)return state.references;
    return state.references.filter(ref=>referenceRecord(ref).group===group);
  }
  function renderReferences(){
    const select=$('#studentReferenceGroup'),previousGroup=select.value;
    select.replaceChildren();
    const allOption=document.createElement('option');allOption.value='';allOption.textContent='Alle';select.append(allOption);
    const groups=[...new Set(state.references.map(ref=>referenceRecord(ref).group))].filter(Boolean).sort((a,b)=>a.localeCompare(b,'de'));
    for(const group of groups){const option=document.createElement('option');option.value=group;option.textContent=group;select.append(option);}
    select.disabled=!groups.length;
    if(groups.includes(previousGroup))select.value=previousGroup;
    else select.value='';
    const available=state.references.filter(ref=>ref.hasThumbnail).length;
    $('#studentCacheReferences').disabled=!available||state.referenceCacheBusy;
    $('#studentReferenceCacheStatus').textContent=available
      ? `${available} Referenzvorschau(en) können offline geladen werden.`
      : 'Keine Referenzvorschaubilder verfügbar.';
    $('#studentRefCount').textContent=`${state.references.length} Referenzbilder vorbereitet`;
    $('#studentReferenceSearch').value='';
    state.referenceIndex=0;
    renderReferenceCarousel();
  }
  async function getReferenceBlob(ref){
    const cacheKey=`${key()}:image:${ref.index}:${ref.tag}`;
    let blob=await get(REF,cacheKey);
    if(!blob){const response=await request('student-reference-image',{index:ref.index});blob=decode(response.data);await put(REF,cacheKey,blob);}
    return blob;
  }
  async function cacheAllReferences(){
    if(state.referenceCacheBusy)return;
    if(!state.references.length)throw new Error('Bitte zuerst „Referenzen vorbereiten“ auswählen.');
    const references=state.references.filter(ref=>ref.hasThumbnail);
    if(!references.length)throw new Error('Für diesen Datensatz sind keine Referenzvorschaubilder verfügbar.');
    state.referenceCacheBusy=true;
    $('#studentCacheReferences').disabled=true;
    let completed=0,failed=0,attempted=0,firstError='';
    try{
      for(const ref of references){
        attempted++;
        try{await getReferenceBlob(ref);completed++;}
        catch(error){
          failed++;firstError ||= error.message;
          if(error.status===401||error.status===403||!navigator.onLine||error.name==='QuotaExceededError'||error instanceof TypeError)break;
        }
        $('#studentReferenceCacheStatus').textContent=`Offline-Vorschauen: ${completed} von ${references.length} bereit · ${failed} fehlgeschlagen`;
      }
      const missing=state.references.length-references.length,unattempted=references.length-attempted;
      const details=[missing?`${missing} ohne Vorschaubild`: '',unattempted?`${unattempted} nicht versucht`: '',failed?`Fehler: ${firstError}`:''].filter(Boolean).join(' · ');
      const summary=`${completed} von ${references.length} Referenzvorschaubildern offline verfügbar${details?` · ${details}`:''}.`;
      $('#studentReferenceCacheStatus').textContent=summary;
      status(summary,Boolean(details));
    }finally{
      state.referenceCacheBusy=false;
      $('#studentCacheReferences').disabled=!state.references.some(ref=>ref.hasThumbnail);
    }
  }
  function setReferenceImage(blob,requestId){
    if(requestId!==state.referenceLoadId)return;
    const image=$('#studentReference');
    if(state.referenceObjectUrl)URL.revokeObjectURL(state.referenceObjectUrl);
    state.referenceObjectUrl=URL.createObjectURL(blob);
    image.src=state.referenceObjectUrl;
  }
  function renderReferenceCarousel(){
    const carousel=$('#studentReferenceCarousel'),items=currentReferenceList(),empty=$('#studentReferenceEmpty'),frame=$('#studentReferenceFrame');
    const previous=$('#studentReferencePrevious'),next=$('#studentReferenceNext'),image=$('#studentReference');
    const loadId=++state.referenceLoadId;
    if(state.referenceObjectUrl)URL.revokeObjectURL(state.referenceObjectUrl);
    state.referenceObjectUrl='';
    if(!items.length){
      state.currentReference=null;
      state.referenceIndex=0;
      image.removeAttribute('src');
      $('#studentReferenceCaption').textContent='';
      $('#studentReferencePosition').textContent='';
      $('#studentCopyReference').disabled=true;
      previous.disabled=next.disabled=true;
      frame.hidden=true;
      empty.hidden=false;
      empty.textContent=state.references.length?'Keine passenden Referenzbilder.':'Zuerst Referenzen vorbereiten.';
      carousel.hidden=!state.references.length;
      return;
    }
    carousel.hidden=false;empty.hidden=true;frame.hidden=false;
    state.referenceIndex=Math.min(state.referenceIndex,items.length-1);
    const ref=items[state.referenceIndex],record=referenceRecord(ref);
    state.currentReference=ref;
    image.alt=`Referenzbild: ${referenceTitle(ref)}`;
    image.removeAttribute('src');
    $('#studentReferenceCaption').textContent=referenceTitle(ref);
    $('#studentReferencePosition').textContent=`${state.referenceIndex+1} von ${items.length}${norm($('#studentReferenceSearch').value.trim())?' · Suchauswahl':' · '+record.group}`;
    previous.disabled=next.disabled=items.length<2;
    $('#studentCopyReference').disabled=!filenameTaxonomy(ref);
    getReferenceBlob(ref).then(blob=>setReferenceImage(blob,loadId)).catch(error=>{
      if(loadId===state.referenceLoadId)status(`Referenzbild konnte nicht geladen werden: ${error.message}`,true);
    });
  }
  function moveReference(delta){
    const items=currentReferenceList();
    if(!items.length)return;
    state.referenceIndex=(state.referenceIndex+delta+items.length)%items.length;
    renderReferenceCarousel();
  }
  async function loadReferences(){
    await refreshIdentity();const result=await request('student-reference-list');
    await put(REF,key(),result.references);state.references=result.references;renderReferences();status('Referenzliste auf diesem Gerät gespeichert.');
  }
  async function loadMyObservations(){
    const button=$('#studentLoadMy'),progress=$('#studentLoadMyProgress'),progressBar=$('#studentLoadMyProgressBar');
    button.disabled=true;progressBar.hidden=true;progress.textContent='Teamzugang wird geprüft …';
    try{
      await refreshIdentity();
      progress.textContent='Serverbeobachtungen werden abgerufen …';
      const response=await request('observations-list'),observations=response.observations;let added=0,removed=0;
      const total=observations.length;
      if(total){progressBar.max=total;progressBar.value=0;progressBar.hidden=false;progress.textContent=`0 von ${total} geprüft …`;}
      else progress.textContent='Keine Teambeobachtungen am Server vorhanden.';
      const serverIds=new Set(observations.map(item=>item.id));
      const localRows=(await all(STORE)).filter(item=>item.scope===key());
      const localIds=new Set(localRows.map(item=>item.id));
      for(const row of localRowsMissingFromServer(localRows,serverIds)){
        await remove(STORE,row.id);localIds.delete(row.id);removed++;
      }
      for(let index=0;index<total;index++){
        const item=observations[index];
        if(localIds.has(item.id)){
          progressBar.value=index+1;progress.textContent=`${index+1} von ${total} geprüft · bereits lokal vorhanden`;
          continue;
        }
        progress.textContent=`Bild ${index+1} von ${total} wird geladen …`;
        const result=await request('observation-photo',{id:item.id});
        await put(STORE,item.id,{...item,scope:key(),blob:decode(result.data),status:'synchronisiert',error:''});localIds.add(item.id);added++;
        progressBar.value=index+1;progress.textContent=`${index+1} von ${total} geladen`;
      }
      await renderQueue();
      if(total)progress.textContent=`${total} von ${total} geprüft · ${added} neu übernommen · ${removed} veraltete lokale Kopie(n) entfernt.`;
      else progress.textContent=`Keine Teambeobachtungen am Server vorhanden · ${removed} veraltete lokale Kopie(n) entfernt.`;
      status(`${added} Teambeobachtung(en) neu übernommen; ${removed} nicht mehr vorhandene lokale Kopie(n) entfernt.`);
    }catch(error){
      progress.textContent=`Laden fehlgeschlagen: ${error.message}`;
      throw error;
    }finally{
      button.disabled=false;
    }
  }
  function copyReferenceTaxonomy(){
    const ref=state.currentReference,t=ref&&filenameTaxonomy(ref);
    if(!t)throw new Error('Für dieses Referenzbild sind keine vollständigen Bestimmungsdaten vorhanden.');
    const group=t.group||$('#studentGroup').value.trim();
    const level=t.species&&t.genus&&t.family&&group?'art':t.genus&&t.family&&group?'gattung':t.family&&group?'familie':group?'gruppe':'unbestimmt';
    setTaxonomy({level,group,family:t.family,genus:t.genus,species:t.species,de:t.de,en:t.en,confidence:'unsicher'});
    status('Vorschlag übernommen – bitte taxonomische Stufe und Sicherheit überprüfen.');
  }
  const safe=fn=>Promise.resolve().then(fn).catch(e=>status(e.message||String(e),true));
  function init(){
    if($('#studentToggle')||!$('.access-stack'))return;
    const button=document.createElement('button');button.id='studentToggle';button.className='access-toggle';button.style.background='#176b55';button.textContent='🔬 Schülerarbeitsplatz';
    const panel=document.createElement('section');panel.id='studentPanel';panel.className='access-panel hidden';
    panel.innerHTML=`<div class="access-card student-workspace"><div class="student-heading-row"><h3 id="studentIdentity" class="student-identity">Bitte als Schülerteam anmelden.</h3><div class="student-heading-actions"><button class="btn" id="studentCheck">Teamzugang prüfen</button><span id="studentLoginActions"></span></div></div><p id="studentStatus" class="student-status" role="status" aria-live="polite"></p>
      <dialog id="studentTeamInfo" class="student-team-info" aria-labelledby="studentTeamInfoTitle"><h3 id="studentTeamInfoTitle">Teaminfo</h3><dl><dt>Team</dt><dd id="studentTeamName"></dd><dt>Mitglieder</dt><dd><ul id="studentTeamMembers"></ul></dd><dt>Am Server hochgeladene Bestimmungen</dt><dd id="studentTeamObservationCount"></dd></dl><form method="dialog"><button class="btn primary">Schließen</button></form></dialog>
      <h4>Eigenes Foto &amp; Beobachtung</h4><input id="studentEditId" type="hidden"><label>Foto aufnehmen oder auswählen <input id="studentFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <div class="student-compare"><figure><div id="studentOwnPlaceholder" class="student-photo-placeholder" role="img" aria-label="Noch kein eigenes Foto"><svg viewBox="0 0 64 64" aria-hidden="true"><rect x="7" y="9" width="50" height="46" rx="5" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="23" cy="24" r="5" fill="currentColor"/><path d="M12 48l15-14 9 8 7-7 9 13" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="4"/></svg></div><img id="studentOwn" class="hidden" alt="Eigenes Foto"><figcaption>Eigenes Foto</figcaption></figure>
        <div id="studentReferenceCarousel" class="student-reference-carousel" tabindex="0" aria-label="Referenzbilder durchblättern" hidden>
          <button type="button" class="btn" id="studentReferencePrevious" aria-label="Vorheriges Referenzbild">←</button>
          <figure id="studentReferenceFrame"><img id="studentReference" alt="Referenzbild"><figcaption id="studentReferenceCaption"></figcaption><small id="studentReferencePosition"></small></figure>
          <button type="button" class="btn" id="studentReferenceNext" aria-label="Nächstes Referenzbild">→</button>
          <p id="studentReferenceEmpty" class="student-reference-empty" hidden></p>
        </div>
      </div>
      <div class="student-reference-tools"><button class="btn" id="studentLoadReferences">Referenzen vorbereiten</button><button class="btn" id="studentCacheReferences" disabled>Alle Referenzvorschaubilder offline laden</button><small id="studentReferenceCacheStatus" role="status" aria-live="polite">Zuerst Referenzen vorbereiten.</small>
        <label>Organismengruppe <select id="studentReferenceGroup" aria-label="Organismengruppe für Referenzbilder" disabled></select></label>
        <label>Referenzsuche <input id="studentReferenceSearch" type="search" placeholder="Name, Gattung, Familie oder Gruppe"></label>
        <div class="student-row"><button class="btn" id="studentCopyReference" disabled>Bestimmung übernehmen</button></div>
        <small id="studentRefCount">Noch keine Referenzen vorbereitet</small>
      </div>
      <div class="student-fields"><label>Stufe <select id="studentLevel"><option value="unbestimmt">Unbestimmt</option><option value="gruppe">Gruppe</option><option value="familie">Familie</option><option value="gattung">Gattung</option><option value="art">Art</option></select></label><label>Gruppe <input id="studentGroup" maxlength="100"></label><label>Familie <input id="studentFamily" maxlength="100"></label><label>Gattung <input id="studentGenus" maxlength="100"></label><label>Art <input id="studentSpecies" maxlength="100"></label><label>Deutscher Name <input id="studentDe" maxlength="100"></label><label>Englischer Name <input id="studentEn" maxlength="100"></label><label>Fundort <input id="studentPlace" maxlength="100"></label><label>Beschreiber <input id="studentAuthor" maxlength="100"></label><label>Sicherheit <select id="studentConfidence"><option value="unsicher">Unsicher</option><option value="wahrscheinlich">Wahrscheinlich</option><option value="sicher">Sicher</option></select></label></div><label>Beobachtungsnotiz <textarea id="studentNote" maxlength="500" rows="2"></textarea></label>
      <div class="student-row student-action-row"><button id="studentSave" class="btn primary">Lokal speichern</button><button id="studentSync" class="btn good">Ausstehende Uploads synchronisieren</button><div class="student-load-server"><button id="studentLoadMy" class="btn">Teambeobachtungen vom Server laden</button><div class="student-load-progress"><progress id="studentLoadMyProgressBar" max="1" value="0" aria-label="Fortschritt beim Laden der Teambeobachtungen" hidden></progress><small id="studentLoadMyProgress" role="status" aria-live="polite"></small></div></div></div><div class="student-queue-summary"><h4>Auf diesem Gerät gespeicherte Bestimmungen</h4><p id="studentPending"></p><p id="studentSyncProgress" role="status" aria-live="polite"></p><small>Nur komprimierte Unterrichtsbilder (max. 400 KB). Daten verbleiben bis zur erfolgreichen Synchronisierung auf diesem Gerät. Vor Gerätewechsel synchronisieren. Referenzatlas wird niemals überschrieben.</small></div><div id="studentQueuePaging" class="student-queue-paging hidden" role="navigation" aria-label="Seiten der Teambeobachtungen"></div><div id="studentQueue"></div></div>`;
    const style=document.createElement('style');style.textContent='.student-workspace{display:grid;gap:10px;min-width:0;max-width:100%}.student-workspace label{display:grid;gap:4px}.student-workspace input,.student-workspace textarea,.student-workspace select{box-sizing:border-box;width:100%;min-width:0;max-width:100%;padding:9px;border:1px solid #a4ced2;border-radius:8px}.student-compare{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0;max-width:100%}.student-compare figure{margin:0;min-width:0}.student-compare img{display:block;width:100%;min-width:0;height:auto;max-height:min(45vh,360px);min-height:0;margin-inline:auto;object-fit:contain;background:transparent}.student-photo-placeholder{display:grid;place-items:center;aspect-ratio:1;width:min(100%,360px);margin:0 auto;border-radius:8px;background:#e4f0f2;color:#56727a}.student-photo-placeholder svg{width:clamp(54px,18vw,96px);height:auto}.student-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-width:0;max-width:100%}.student-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;min-width:0;max-width:100%}#studentQueue{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px}.student-card{position:relative;overflow:hidden;aspect-ratio:1;border:1px solid #a4ced2;border-radius:10px;margin:0;background:#e4f0f2}.student-card img{display:block;width:100%;height:100%;object-fit:cover}.student-card-actions{position:absolute;right:5px;bottom:5px;display:flex;gap:5px}.student-card-action{display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;color:#fff;font-size:19px;line-height:1;cursor:pointer;box-shadow:0 3px 10px #0005}.student-card-edit{background:#f3b33d;color:#302000}.student-card-delete{background:#c44545}.student-row>*{box-sizing:border-box;min-width:0;max-width:100%}.student-row select{flex:1 1 100%;width:100%}.student-row button{white-space:normal;overflow-wrap:anywhere}.student-reference-tools{display:grid;gap:8px;min-width:0;max-width:100%}.student-reference-carousel{display:grid;grid-template-columns:42px minmax(0,1fr) 42px;gap:8px;align-items:center;min-width:0;max-width:100%;touch-action:pan-y}.student-reference-carousel figure{min-width:0;margin:0;text-align:center}.student-reference-carousel img{width:100%;height:auto;max-height:min(45vh,360px);min-height:0;object-fit:contain;border-radius:8px}.student-reference-carousel figcaption{font-weight:650;overflow-wrap:anywhere}.student-reference-carousel small{display:block;color:#56727a}.student-reference-carousel button{min-width:42px;min-height:44px}.student-reference-empty{grid-column:1/-1;text-align:center;padding:12px;color:#56727a}@media(max-width:520px){.student-compare,.student-fields{grid-template-columns:minmax(0,1fr)}}';style.textContent+='@media(max-width:520px) and (orientation:landscape){.student-compare{grid-template-columns:repeat(2,minmax(0,1fr))}}';document.head.append(style);
    const layoutStyle=document.createElement('style');
    layoutStyle.textContent='.student-heading-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.student-identity{margin:0;color:#087f9c;font-size:clamp(20px,3vw,26px);line-height:1.2}.student-team-link{display:inline-flex;align-items:center;gap:5px;padding:0;border:0;background:none;color:#087f9c;font:inherit;font-weight:850;text-decoration:none;cursor:pointer}.student-team-info-icon{font-size:.82em;line-height:1}.student-heading-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.student-status{margin:2px 0 0;min-height:1.35em}.student-queue-summary{display:grid;gap:2px;margin:6px 0;line-height:1.3}.student-queue-summary h4,.student-queue-summary p{margin:0}.student-queue-summary small{display:block}.student-team-info{width:min(440px,calc(100vw - 32px));max-width:none;padding:20px;border:0;border-radius:14px;color:#173640;box-shadow:0 12px 40px #0005}.student-team-info::backdrop{background:#00182199}.student-team-info h3{margin:0 0 14px;color:#087f9c}.student-team-info dl{display:grid;grid-template-columns:1fr;gap:4px;margin:0 0 18px}.student-team-info dt{font-weight:750}.student-team-info dd{margin:0 0 9px}.student-team-info ul{margin:0;padding-left:20px}.student-team-info form{display:flex;justify-content:flex-end}@media(max-width:520px){.student-heading-row{align-items:flex-start}.student-heading-actions{width:100%}.student-heading-actions #studentCheck{flex:1}.student-action-row>*{flex:1 1 100%}}';
    layoutStyle.textContent+='.student-queue-paging{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap}.student-queue-page{min-width:100px;text-align:center;font-weight:700;color:#456871}';
    layoutStyle.textContent+='.student-load-server{display:grid;flex:1 1 220px;gap:4px;min-width:0}.student-load-server>.btn{width:100%}.student-load-progress{display:grid;gap:2px;min-width:0}.student-load-progress progress{width:100%;height:8px;accent-color:#087f9c}.student-load-progress small{font-size:12px;line-height:1.25}';
    layoutStyle.textContent+='.student-card-deletion-pending img{filter:grayscale(1);opacity:.45}.student-card-delete-mark{position:absolute;inset:0;z-index:1;display:grid;place-items:center;padding:8px;background:#9d292977;color:#fff;text-align:center;font-size:clamp(12px,4vw,16px);font-weight:900;letter-spacing:.04em;pointer-events:none}.student-card-delete-undo{position:absolute;z-index:2;left:50%;bottom:8px;transform:translateX(-50%);max-width:calc(100% - 16px);padding:8px 10px;border:0;border-radius:20px;background:#fff;color:#8f2020;font-weight:750;white-space:nowrap;cursor:pointer;box-shadow:0 3px 10px #0005}.student-card-delete-undo:disabled,.student-card-action:disabled{opacity:.55;cursor:not-allowed}';
    document.head.append(layoutStyle);
    const magnifierStyle=document.createElement('style');
    magnifierStyle.textContent='.student-magnifier{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;background:#001821e8;touch-action:none;pointer-events:none}.student-magnifier-frame{position:relative;overflow:hidden;box-sizing:border-box;width:100vw;height:100vh;border:0;border-radius:0;background:#062d40}.student-magnifier-frame img{position:absolute;max-width:none;object-fit:fill;pointer-events:none;user-select:none;-webkit-user-drag:none}.student-magnifier-hint{position:absolute;bottom:max(12px,env(safe-area-inset-bottom));margin:0;padding:8px 12px;border-radius:20px;background:#001821c9;color:#fff;text-align:center;font-weight:750}.student-compare img{cursor:zoom-in;touch-action:pan-y;user-select:none;-webkit-user-drag:none}';
    document.head.append(magnifierStyle);
    const magnifier=document.createElement('div');
    magnifier.id='studentMagnifier';magnifier.className='student-magnifier hidden';
    magnifier.setAttribute('role','dialog');magnifier.setAttribute('aria-modal','true');magnifier.setAttribute('aria-label','Vergrößerte Bildansicht');
    const magnifierFrame=document.createElement('div');magnifierFrame.className='student-magnifier-frame';
    const magnifierImage=document.createElement('img');magnifierImage.alt='';
    magnifierFrame.append(magnifierImage);
    const magnifierHint=document.createElement('p');magnifierHint.className='student-magnifier-hint';magnifierHint.textContent='Bewegen zum Verschieben · Loslassen zum Schließen';
    magnifier.append(magnifierFrame,magnifierHint);document.body.append(magnifier);
    let magnifiedSource=null,magnifierPointerId=null,magnifierX=0,magnifierY=0,magnifierGestureOnCarousel=false,touchCandidate=null;
    const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
    function updateMagnifier(x,y){
      if(!magnifiedSource?.naturalWidth||!magnifiedSource?.naturalHeight)return;
      magnifierX=x;magnifierY=y;
      const bounds=magnifiedSource.getBoundingClientRect(),width=magnifiedSource.naturalWidth,height=magnifiedSource.naturalHeight;
      const sourceScale=Math.min(bounds.width/width,bounds.height/height),renderedWidth=width*sourceScale,renderedHeight=height*sourceScale;
      const contentLeft=bounds.left+(bounds.width-renderedWidth)/2,contentTop=bounds.top+(bounds.height-renderedHeight)/2;
      const xRatio=clamp((x-contentLeft)/renderedWidth,0,1),yRatio=clamp((y-contentTop)/renderedHeight,0,1);
      const frameWidth=Math.max(1,window.innerWidth),frameHeight=Math.max(1,window.innerHeight);
      const scale=Math.max(frameWidth/width,frameHeight/height);
      const magnifiedWidth=width*scale*2,magnifiedHeight=height*scale*2;
      magnifierFrame.style.width=`${frameWidth}px`;magnifierFrame.style.height=`${frameHeight}px`;
      const sourceUrl=magnifiedSource.currentSrc||magnifiedSource.src;
      if(magnifierImage.dataset.source!==sourceUrl){magnifierImage.dataset.source=sourceUrl;magnifierImage.src=sourceUrl;magnifierImage.alt=magnifiedSource.alt||'Vergrößertes Foto';}
      magnifierImage.style.width=`${magnifiedWidth}px`;magnifierImage.style.height=`${magnifiedHeight}px`;
      magnifierImage.style.left=`${clamp(frameWidth/2-magnifiedWidth*xRatio,frameWidth-magnifiedWidth,0)}px`;
      magnifierImage.style.top=`${clamp(frameHeight/2-magnifiedHeight*yRatio,frameHeight-magnifiedHeight,0)}px`;
    }
    function closeMagnifier(event){
      if(!magnifiedSource||(event?.pointerId!==undefined&&event.pointerId!==magnifierPointerId))return;
      magnifier.classList.add('hidden');magnifierImage.removeAttribute('src');delete magnifierImage.dataset.source;
      magnifiedSource=null;magnifierPointerId=null;
    }
    function finishTouchGesture(event){
      if(touchCandidate&&(event?.pointerId===undefined||event.pointerId===touchCandidate.pointerId)){
        window.clearTimeout(touchCandidate.timer);touchCandidate=null;
      }
      closeMagnifier(event);
    }
    function openMagnifier(image,event){
      magnifiedSource=image;magnifierPointerId=event.pointerId;
      magnifierGestureOnCarousel=image.id==='studentReference'&&event.pointerType==='touch';
      magnifier.classList.remove('hidden');updateMagnifier(event.clientX,event.clientY);
    }
    [panel.querySelector('#studentOwn'),panel.querySelector('#studentReference')].forEach(image=>{
      image.addEventListener('pointerdown',event=>{
        if(event.button!==0||!image.naturalWidth||!image.naturalHeight)return;
        if(event.pointerType==='touch'){
          touchCandidate={image,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,moved:false,timer:0};
          touchCandidate.timer=window.setTimeout(()=>{
            if(touchCandidate?.pointerId===event.pointerId&&!touchCandidate.moved)openMagnifier(image,event);
          },300);
          return;
        }
        event.preventDefault();openMagnifier(image,event);
      });
    });
    document.addEventListener('pointermove',event=>{
      if(touchCandidate&&event.pointerId===touchCandidate.pointerId&&!magnifiedSource){
        const dx=event.clientX-touchCandidate.startX,dy=event.clientY-touchCandidate.startY;
        if(Math.abs(dx)>8||Math.abs(dy)>8){
          window.clearTimeout(touchCandidate.timer);touchCandidate.moved=true;
        }
      }else if(magnifiedSource&&event.pointerId===magnifierPointerId&&event.pointerType!=='touch')updateMagnifier(event.clientX,event.clientY);
    },true);
    document.addEventListener('touchmove',event=>{
      if(!magnifiedSource||event.touches.length!==1)return;
      event.preventDefault();const touch=event.touches[0];updateMagnifier(touch.clientX,touch.clientY);
    },{capture:true,passive:false});
    document.addEventListener('pointerup',finishTouchGesture,true);
    document.addEventListener('pointercancel',finishTouchGesture,true);
    window.addEventListener('blur',()=>{finishTouchGesture();closeMagnifier();});
    window.addEventListener('resize',()=>{if(magnifiedSource)updateMagnifier(magnifierX,magnifierY);});
    document.addEventListener('keydown',event=>{if(event.key==='Escape')closeMagnifier();},true);
    const loginShortcut=document.createElement('button');
    loginShortcut.id='studentLoginShortcut';loginShortcut.type='button';
    loginShortcut.className=`btn primary${token()?' hidden':''}`;
    loginShortcut.style.cssText='justify-self:start;padding:6px 10px;font-size:14px';
    loginShortcut.textContent='Team anmelden';
    loginShortcut.setAttribute('aria-label','Zur Team-Anmeldung');
    panel.querySelector('#studentLoginActions').append(loginShortcut);
    loginShortcut.onclick=()=>{
      const excPanel=$('#excPanel'),excToggle=$('#excToggle');
      if(!excPanel||!excToggle){status('Die Team-Anmeldung ist derzeit nicht verfügbar.',true);return;}
      if(excPanel.classList.contains('hidden'))excToggle.click();
      const join=$('#excJoin');
      if(!join){status('Die Team-Anmeldung ist derzeit nicht verfügbar.',true);return;}
      join.scrollIntoView({behavior:'smooth',block:'start'});
      $('#excJoinId').focus({preventScroll:true});
    };
    window.addEventListener('farbatlas:student-team-session',event=>{
      if(event.detail?.authenticated){
        loginShortcut.classList.add('hidden');
        safe(refreshIdentity);
      }else{
        loginShortcut.classList.remove('hidden');
        $('#studentIdentity').textContent='Bitte als Schülerteam anmelden.';
        status('Team-PIN über „Exkursion & Teams“ eingeben.');
      }
    });
    $('.access-stack').prepend(panel);$('.access-stack').prepend(button);
    button.onclick=()=>{const show=panel.classList.contains('hidden');panel.classList.toggle('hidden',!show);if(show){safe(refreshIdentity);const header=document.querySelector('header'),headerHeight=header?.getBoundingClientRect().height||0;window.scrollTo({top:Math.max(0,window.scrollY+button.getBoundingClientRect().top-headerHeight),behavior:'auto'});}};$('#studentCheck').onclick=()=>safe(refreshIdentity);
    $('#studentLoadMy').onclick=()=>safe(loadMyObservations);
    $('#studentSave').onclick=()=>safe(save);$('#studentSync').onclick=()=>safe(synchronize);$('#studentLoadReferences').onclick=()=>safe(loadReferences);$('#studentCacheReferences').onclick=()=>safe(cacheAllReferences);$('#studentCopyReference').onclick=()=>safe(copyReferenceTaxonomy);
    $('#studentReferenceGroup').onchange=()=>{state.referenceIndex=0;renderReferenceCarousel();};
    $('#studentReferenceSearch').oninput=()=>{state.referenceIndex=0;renderReferenceCarousel();};
    $('#studentReferencePrevious').onclick=()=>moveReference(-1);$('#studentReferenceNext').onclick=()=>moveReference(1);
    const carousel=$('#studentReferenceCarousel');let touchStartX=null;
    carousel.addEventListener('keydown',event=>{if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();moveReference(event.key==='ArrowLeft'?-1:1);}});
    carousel.addEventListener('touchstart',event=>{if(magnifierGestureOnCarousel){touchStartX=null;return;}touchStartX=event.changedTouches[0]?.clientX??null;},{passive:true});
    carousel.addEventListener('touchend',event=>{if(magnifierGestureOnCarousel){magnifierGestureOnCarousel=false;touchStartX=null;return;}if(touchStartX===null)return;const delta=event.changedTouches[0]?.clientX-touchStartX;touchStartX=null;if(Math.abs(delta)>40)moveReference(delta<0?1:-1);},{passive:true});
    carousel.addEventListener('touchcancel',()=>{magnifierGestureOnCarousel=false;touchStartX=null;},{passive:true});
    $('#studentFile').onchange=()=>safe(async()=>{const file=$('#studentFile').files[0];if(!file)return;const blob=await compress(file);state.draftPhoto=blob;setOwnPhoto(urlFor(blob));status(`Foto vorbereitet: ${Math.round(blob.size/1024)} KB. Jetzt lokal speichern.`);});
    window.addEventListener('online',()=>{if(state.scope){status('Verbindung wieder verfügbar. Teamzugang und Warteschlange werden geprüft.');safe(synchronize);}});
    window.addEventListener('beforeunload',()=>{revokeUrls();if(state.referenceObjectUrl)URL.revokeObjectURL(state.referenceObjectUrl);});
    // Die Offline-Identität gilt nur für exakt dasselbe Teamtoken im selben Browser-Tab.
    try { const cached=JSON.parse(sessionStorage.getItem(SESSION)||'null');if(cached?.token && cached.token===token() && /^[A-Za-z0-9_-]{12}:[A-Za-z0-9_-]{12}$/.test(cached.scope)){
      state.scope=cached.scope;state.identity={excursion:cached.excursion,team:cached.team};
      renderTeamIdentity(state.identity);
      $('#studentLoginShortcut').classList.add('hidden');
      safe(async()=>{state.references=await get(REF,key())||[];renderReferences();await renderQueue();status('Offline-Arbeit bereit; Synchronisation erfordert eine gültige Online-Sitzung.');});
    }}catch{}
    // Kein automatischer Versand beim Verbindungswechsel: erst die aktuelle Team-Sitzung prüfen.
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
