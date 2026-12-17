/* Farbatlas des Meeres – Ausbaupaket 3: Kursleiterprüfung und freigegebene Teamgalerie */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[c]));
  const leaderToken = () => sessionStorage.getItem('farbatlasAdminTokenV09') || sessionStorage.getItem('farbatlasCourseTokenV1') || '';
  const studentToken = () => sessionStorage.getItem('farbatlasStudentTeamV1') || '';
  const taxFields = ['group','family','genus','species','de','en'];
  const state = { excursions: [], selected:'', observations:[], selectedItem:null, shared:[], selectedShared:'', photos:new Map(), photoTiles:new Map() };
  async function api(path, action, token, data={}) {
    if(!token)throw new Error('Bitte zuerst anmelden.');
    const response=await fetch(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({action,...data})});
    const result=await response.json();
    if(!response.ok)throw new Error(result.error||`Serverfehler ${response.status}`);
    return result;
  }
  const request=(action,data={},who=leaderToken())=>api('/api/observation-reviews',action,who,data);
  const status=(s,error=false)=>{const el=$('#reviewStatus');if(el){el.textContent=s;el.style.color=error?'#aa2b2b':'#176646';}};
  const sharedStatus=(s,error=false)=>{const el=$('#sharedStatus');if(el){el.textContent=s;el.style.color=error?'#aa2b2b':'#176646';}};
  function init(){
    if($('#reviewToggle')||!$('.access-stack'))return;
    const button=document.createElement('button');button.id='reviewToggle';button.type='button';button.className='access-toggle';button.style.background='#326d86';button.textContent='✅ Kursleiterprüfung';
    const section=document.createElement('section');section.id='reviewPanel';section.className='access-panel hidden';
    section.innerHTML=`<div class="access-card review-workspace"><h3>Kursleiterprüfung – Teambeobachtungen</h3><p>Korrekturen und Freigaben betreffen ausschließlich Teambeobachtungen. Der Referenzatlas bleibt unverändert.</p>
      <div class="review-actions"><button id="reviewLoadExc" class="btn">Exkursionen laden</button><label>Exkursion <select id="reviewExc"></select></label><button id="reviewLoad" class="btn primary">Beobachtungen laden</button></div>
      <p id="reviewStatus" role="status" aria-live="polite">Bitte als Kursleitung oder Administrator anmelden.</p>
      <div class="review-columns"><div id="reviewList" class="review-list"></div><div id="reviewDetail" hidden>
      <h4 id="reviewTitle"></h4><p id="reviewMeta"></p><img id="reviewPhoto" class="review-photo" alt="Foto der Teambeobachtung" hidden>
      <p id="reviewOriginal"></p><label>Bestimmungsstufe <select id="reviewLevel"><option value="unbestimmt">Unbestimmt</option><option value="gruppe">Gruppe</option><option value="familie">Familie</option><option value="gattung">Gattung</option><option value="art">Art</option></select></label>
      <div id="reviewFields" class="review-fields"></div><label>Fundort <input id="reviewPlace" maxlength="100"></label>
      <label>Beobachtungsnotiz <textarea id="reviewDescription" maxlength="500" rows="2"></textarea></label>
      <label>Prüfnotiz <textarea id="reviewNote" maxlength="500" rows="2" placeholder="Begründung / Korrekturhinweis"></textarea></label>
      <div class="review-actions"><button id="reviewSave" class="btn">Korrektur speichern</button><button id="reviewApprove" class="btn good">Freigeben</button><button id="reviewWithdraw" class="btn bad">Freigabe zurücknehmen</button></div><p id="reviewHistory"></p></div></div></div>`;
    const sharedButton=document.createElement('button');sharedButton.id='sharedToggle';sharedButton.type='button';sharedButton.className='access-toggle';sharedButton.style.background='#257b70';sharedButton.textContent='🌊 Freigegebene Teambeobachtungen';
    const sharedPanel=document.createElement('section');sharedPanel.id='sharedPanel';sharedPanel.className='access-panel hidden';
    sharedPanel.innerHTML=`<div class="access-card review-workspace"><h3>Gemeinsame Teambeobachtungen</h3><p>Nur von der Kursleitung freigegebene Beobachtungen derselben Exkursion. Keine Änderung am Referenzatlas.</p>
      <div class="review-actions"><button id="sharedLoad" class="btn primary">Freigaben laden</button><span id="sharedStatus" role="status" aria-live="polite"></span></div><div id="sharedList" class="review-gallery"></div></div>`;
    $('.access-stack').prepend(sharedPanel);$('.access-stack').prepend(sharedButton);$('.access-stack').prepend(section);$('.access-stack').prepend(button);
    const style=document.createElement('style');style.textContent=`.review-workspace{display:grid;gap:12px;min-width:0}.review-workspace label{display:grid;gap:4px;min-width:0}.review-workspace input,.review-workspace select,.review-workspace textarea{box-sizing:border-box;min-width:0;width:100%;padding:9px;border:1px solid #aeced0;border-radius:8px}.review-actions{display:flex;align-items:end;gap:8px;flex-wrap:wrap}.review-actions label{flex:1 1 210px}.review-columns{display:grid;grid-template-columns:minmax(160px,1fr) minmax(0,2fr);gap:12px}.review-list{display:grid;gap:7px;max-height:65vh;overflow-y:auto;align-content:start}.review-list button{text-align:left;white-space:normal}.review-list button[aria-pressed="true"]{outline:3px solid #119b9b}.review-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}.review-photo{display:block;max-width:100%;max-height:320px;object-fit:contain}.review-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px}.review-gallery article{position:relative;aspect-ratio:1;padding:0;border:1px solid #a9ced4;border-radius:10px;min-width:0;overflow:hidden;background:#e4f0f2}.review-gallery article img{display:block;width:100%;height:100%;object-fit:cover}.shared-observation-placeholder{display:grid;place-items:center;width:100%;height:100%;color:#56727a;font-size:38px}.shared-observation-view{position:absolute;right:5px;bottom:5px;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:#087f9c;color:#fff;font-size:22px;line-height:1;cursor:pointer;box-shadow:0 3px 10px #0005}.shared-observation-view:disabled{opacity:.55;cursor:wait}@media(max-width:640px){.review-columns{grid-template-columns:1fr}}`;style.textContent+=`.review-gallery .shared-observation-card{position:relative;display:block;width:100%;aspect-ratio:1;padding:0;overflow:hidden;border:1px solid #a9ced4;border-radius:10px;background:#e4f0f2;cursor:pointer}.review-gallery .shared-observation-card img{display:block;width:100%;height:100%;object-fit:cover}.review-gallery .shared-observation-card:disabled{cursor:wait}.shared-observation-loading{display:grid;place-items:center;width:100%;height:100%;color:#56727a;font-size:28px}.shared-observation-card:focus-visible{outline:3px solid #087f9c;outline-offset:2px}`;document.head.append(style);
    $('#reviewFields').innerHTML=taxFields.map(k=>`<label>${({group:'Gruppe',family:'Familie',genus:'Gattung',species:'Art',de:'Deutscher Name',en:'Englischer Name'})[k]}<input id="review-${k}" maxlength="100"></label>`).join('');
    button.onclick=()=>section.classList.toggle('hidden');sharedButton.onclick=()=>sharedPanel.classList.toggle('hidden');
    $('#reviewLoadExc').onclick=()=>safe(loadExcursions);$('#reviewLoad').onclick=()=>safe(loadReviews);
    $('#reviewExc').onchange=()=>{state.selected=$('#reviewExc').value;state.observations=[];state.selectedItem=null;$('#reviewPhoto').removeAttribute('src');delete $('#reviewPhoto').dataset.observationKey;renderReviews();};
    $('#reviewSave').onclick=()=>safe(()=>change('review-save'));$('#reviewApprove').onclick=()=>safe(()=>change('review-approve'));
    $('#reviewWithdraw').onclick=()=>safe(()=>change('review-withdraw'));$('#sharedLoad').onclick=()=>safe(loadShared,true);
    window.addEventListener('farbatlas:student-team-session',()=>{state.shared=[];state.selectedShared='';state.photos.clear();state.photoTiles.clear();renderShared();});
  }
  const safe=async fn=>{try{await fn();}catch(error){status(error.message,true);sharedStatus(error.message,true);}};
  async function loadExcursions(){
    const token=leaderToken();if(!token)throw new Error('Kursleiter- oder Admin-Anmeldung erforderlich.');
    const response=await api('/api/excursions','excursion-list',token);
    state.excursions=response.excursions||[];const select=$('#reviewExc');select.replaceChildren();
    for(const e of state.excursions){const option=document.createElement('option');option.value=e.id;option.textContent=e.title+' · '+e.datasetName;select.append(option);}
    select.value=state.excursions.some(e=>e.id===state.selected)?state.selected:state.excursions[0]?.id||'';
    state.selected=select.value;state.selectedItem=null;state.observations=[];$('#reviewPhoto').removeAttribute('src');delete $('#reviewPhoto').dataset.observationKey;renderReviews();
    status(`${state.excursions.length} Exkursion(en) verfügbar.`);
  }
  async function loadReviews(){
    if(!state.selected)throw new Error('Bitte eine Exkursion auswählen.');
    const result=await request('review-list',{excursionId:state.selected});state.observations=result.observations||[];
    state.selectedItem=state.observations.find(o=>o.id===state.selectedItem?.id)||null;
    renderReviews();status(`${state.observations.length} Beobachtungen geladen.`);
  }
  function displayTitle(o){const t=o.review?.taxonomy||o.taxonomy||o.original?.taxonomy||{};return t.de||[t.genus,t.species].filter(Boolean).join(' ')||t.group||'Unbestimmt';}
  function originalSummary(o){
    const t=o.original?.taxonomy||{};
    const levels={unbestimmt:'Unbestimmt',gruppe:'Gruppe',familie:'Familie',gattung:'Gattung',art:'Art'};
    const labels={group:'Gruppe',family:'Familie',genus:'Gattung',species:'Art',de:'Deutscher Name',en:'Englischer Name'};
    const details=['Bestimmungsstufe: '+(levels[t.level]||'Unbestimmt')];
    for(const k of taxFields)if(t[k])details.push(labels[k]+': '+t[k]);
    details.push('Fundort: '+(o.original?.place||'–'));
    details.push('Notiz: '+(o.original?.description||'–'));
    return 'Eingereicht: '+details.join(' · ');
  }
  function photoIdentity(o){return `${o.excursionId}:${o.id}`;}
  function renderReviews(){
    const list=$('#reviewList');list.replaceChildren();$('#reviewDetail').hidden=!state.selectedItem;
    for(const o of state.observations){const b=document.createElement('button');b.className='btn';b.type='button';b.setAttribute('aria-pressed',String(o.id===state.selectedItem?.id));
      b.textContent=`${o.teamName} · ${displayTitle(o)} · ${o.reviewStatus} (Revision ${o.revision})`;
      b.onclick=()=>safe(async()=>{state.selectedItem=o;renderReviews();await showPhoto(o);});list.append(b);}
    if(!state.observations.length)list.textContent='Keine Beobachtungen vorhanden.';
    if(!state.selectedItem)return;
    const o=state.selectedItem,t=o.review?.taxonomy||o.original.taxonomy||{};
    $('#reviewTitle').textContent=`Team ${o.teamName} · ${displayTitle(o)}`;
    $('#reviewMeta').textContent=`ID ${o.id} · Status ${o.reviewStatus} · Revision ${o.revision}`;
    $('#reviewOriginal').textContent=originalSummary(o);
    $('#reviewLevel').value=t.level||'unbestimmt';for(const k of taxFields)$('#review-'+k).value=t[k]||'';
    $('#reviewPlace').value=o.review?.place??o.original.place??'';$('#reviewDescription').value=o.review?.description??o.original.description??'';
    $('#reviewNote').value=o.review?.note||'';
    $('#reviewApprove').disabled=o.reviewStatus==='freigegeben';$('#reviewWithdraw').disabled=o.reviewStatus!=='freigegeben';
    $('#reviewSave').disabled=o.reviewStatus==='freigegeben';
    $('#reviewHistory').textContent='Prüfverlauf: '+(o.review?.history||[]).map(h=>`${h.at} · ${h.by} · ${h.action}`).join(' | ');
    // Bei derselben Beobachtung das bereits geladene Foto behalten – auch
    // nach erfolgreichem Speichern und serverseitig erhöhter Revision.
    const img=$('#reviewPhoto');
    if(img.dataset.observationKey!==photoIdentity(o)||!img.getAttribute('src')){
      img.hidden=true;img.removeAttribute('src');delete img.dataset.observationKey;
    }else img.hidden=false;
  }
  async function showPhoto(o){
    const result=await request('shared-photo',{excursionId:o.excursionId,id:o.id});
    if(!state.selectedItem||photoIdentity(state.selectedItem)!==photoIdentity(o))return;
    const img=$('#reviewPhoto');img.src='data:image/jpeg;base64,'+result.data;img.dataset.observationKey=photoIdentity(o);img.hidden=false;
  }
  async function change(action){
    const o=state.selectedItem;if(!o)throw new Error('Bitte eine Beobachtung auswählen.');
    if(action==='review-approve'&&!await window.FarbatlasDialogs.confirm('Beobachtung für alle Teams dieser Exkursion freigeben?'))return;
    if(action==='review-withdraw'&&!await window.FarbatlasDialogs.confirm('Gemeinsame Freigabe zurücknehmen?'))return;
    const t={level:$('#reviewLevel').value,...Object.fromEntries(taxFields.map(k=>[k,$('#review-'+k).value])),confidence:o.review?.taxonomy?.confidence||o.original.taxonomy.confidence||'unsicher'};
    const change={excursionId:o.excursionId,id:o.id,expectedRevision:o.revision,taxonomy:t,place:$('#reviewPlace').value,description:$('#reviewDescription').value,note:$('#reviewNote').value};
    const result=await request(action,change);state.selectedItem=result.observation;
    state.observations=state.observations.map(row=>row.id===result.observation.id?result.observation:row);
    renderReviews();status(`Aktion ${action} gespeichert, Revision ${result.observation.revision}.`);
    if($('#reviewPhoto').hidden)showPhoto(result.observation).catch(error=>status('Änderung gespeichert, Foto kann nicht geladen werden: '+error.message,true));
  }
  async function studentExcursion(){
    const token=studentToken();if(!token)throw new Error('Bitte als Schülerteam mit PIN anmelden.');
    const result=await api('/api/excursions','excursion-team-session',token);
    return {id:result.excursion.id,token};
  }
  async function loadShared(){
    const ctx=await studentExcursion();const response=await request('shared-list',{excursionId:ctx.id},ctx.token);
    state.shared=response.observations||[];state.selectedShared=ctx.id;state.photos.clear();state.photoTiles.clear();renderShared();
    const total=state.shared.length;if(!total){sharedStatus('Keine freigegebenen Beobachtungen.');return;}
    let next=0,loaded=0,failed=0,firstError='',stopped=false;
    sharedStatus(`Fotos werden geladen: 0 von ${total} …`);
    const worker=async()=>{
      while(!stopped){
        const index=next++;
        if(index>=total||state.selectedShared!==ctx.id)return;
        const row=state.shared[index];
        try{
          const result=await request('shared-photo',{excursionId:ctx.id,id:row.id},ctx.token);
          if(state.selectedShared!==ctx.id)return;
          const source='data:image/jpeg;base64,'+result.data;state.photos.set(row.id,source);
          const tile=state.photoTiles.get(row.id);
          if(tile){tile.image.src=source;tile.button.replaceChildren(tile.image);}
          loaded++;
        }catch(error){
          if(state.selectedShared!==ctx.id)return;
          failed++;firstError ||= error.message;
          const tile=state.photoTiles.get(row.id);
          if(tile){tile.placeholder.textContent='⚠';tile.button.setAttribute('aria-label',`Foto konnte nicht geladen werden: ${displayTitle(row)} · Team ${row.teamName}`);}
          if(error.status===401||error.status===403)stopped=true;
        }
        sharedStatus(`Fotos geprüft: ${loaded+failed} von ${total} …`);
      }
    };
    await Promise.all(Array.from({length:Math.min(3,total)},worker));
    if(state.selectedShared!==ctx.id)return;
    for(const row of state.shared){
      const tile=state.photoTiles.get(row.id);if(!tile)continue;
      const loaded=state.photos.has(row.id);tile.button.disabled=!loaded;
      if(loaded)tile.button.setAttribute('aria-label',`Großansicht öffnen: ${displayTitle(row)} · Team ${row.teamName}`);
    }
    const remaining=total-loaded-failed;
    sharedStatus(`${loaded} von ${total} Fotos geladen${failed?` · ${failed} fehlgeschlagen: ${firstError}`:''}${remaining?` · ${remaining} nicht versucht`:''}.`,Boolean(failed||remaining));
  }
  function sharedGalleryItem(row){
    const taxonomy=row.taxonomy||{},hasGermanName=Boolean(String(taxonomy.de||'').trim());
    return{id:row.id,src:state.photos.get(row.id),de:hasGermanName?taxonomy.de:displayTitle(row),teamName:row.teamName||'',
      group:taxonomy.group||'',family:taxonomy.family||'',genus:hasGermanName?taxonomy.genus||'':'',
      species:hasGermanName?taxonomy.species||'':'',en:taxonomy.en||'',place:row.place||'',
      date:row.createdAt||'',author:row.teamName||'',original:row.id};
  }
  function renderShared(){
    const list=$('#sharedList');if(!list)return;list.replaceChildren();state.photoTiles.clear();
    for(const row of state.shared){
      const title=displayTitle(row),button=document.createElement('button');button.type='button';button.className='shared-observation-card';
      button.disabled=true;button.setAttribute('aria-label',`Foto wird geladen: ${title} · Team ${row.teamName}`);
      const image=document.createElement('img');image.alt='';
      const placeholder=document.createElement('span');placeholder.className='shared-observation-loading';placeholder.textContent='…';placeholder.setAttribute('aria-hidden','true');
      const source=state.photos.get(row.id);if(source){image.src=source;button.append(image);button.disabled=false;}else button.append(placeholder);
      button.onclick=()=>{const gallery=state.shared.filter(item=>state.photos.has(item.id)).map(sharedGalleryItem);if(typeof window.FarbatlasOpenGallery!=='function'){sharedStatus('Bildgalerie ist derzeit nicht verfügbar.',true);return;}window.FarbatlasOpenGallery(gallery,row.id);};
      state.photoTiles.set(row.id,{button,image,placeholder});list.append(button);
    }
    if(!state.shared.length)list.textContent='Derzeit keine freigegebenen Teambeobachtungen.';
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
