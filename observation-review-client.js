/* Farbatlas des Meeres – Ausbaupaket 3: Kursleiterprüfung und freigegebene Teamgalerie */
(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[c]));
  const leaderToken = () => sessionStorage.getItem('farbatlasAdminTokenV09') || sessionStorage.getItem('farbatlasCourseTokenV1') || '';
  const studentToken = () => sessionStorage.getItem('farbatlasStudentTeamV1') || '';
  const taxFields = ['group','family','genus','species','de','en'];
  const state = { excursions: [], selected:'', observations:[], selectedItem:null, reviewPage:0, reviewPhotos:new Map(), reviewPhotoRequests:new Map(), reviewPhotoTiles:new Map(), shared:[], sharedPage:0, selectedShared:'', photos:new Map(), photoTiles:new Map() };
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
      <div class="review-actions"><label>Sortieren nach <select id="reviewSort" class="btn" aria-label="Teambeobachtungen sortieren"><option value="release">Zuletzt geprüft</option><option value="team">Nach Team</option><option value="day">Nach Erstellungstag</option></select></label><label id="reviewTeamControl" hidden>Team <select id="reviewTeam"><option value="">Alle Teams</option></select></label><label>Suchbegriff <input id="reviewSearch" type="search" autocomplete="off"></label><label>Prüfstatus <select id="reviewStatusFilter" class="btn" aria-label="Teambeobachtungen nach Prüfstatus filtern"><option value="all">Alle Prüfstände</option><option value="released">Freigegeben</option><option value="in_revision">In Revision</option><option value="uncorrected">Noch nicht korrigiert</option></select></label></div>
      <p id="reviewStatus" role="status" aria-live="polite">Bitte als Kursleitung oder Administrator anmelden.</p>
      <div class="review-columns"><div id="reviewList" class="review-list" aria-label="Teambeobachtungen"></div><div id="reviewPaging" class="review-paging"><button id="reviewPrev" class="btn" type="button">Zurück</button><span id="reviewPageInfo"></span><button id="reviewNext" class="btn" type="button">Weiter</button></div><div id="reviewDetail" hidden>
      <h4 id="reviewTitle"></h4><p id="reviewMeta"></p><img id="reviewPhoto" class="review-photo" alt="Foto der Teambeobachtung" hidden>
      <p id="reviewOriginal"></p><label>Bestimmungsstufe <select id="reviewLevel"><option value="unbestimmt">Unbestimmt</option><option value="gruppe">Gruppe</option><option value="familie">Familie</option><option value="gattung">Gattung</option><option value="art">Art</option></select></label>
      <div id="reviewFields" class="review-fields"></div><label>Fundort <input id="reviewPlace" maxlength="100"></label>
      <label>Beobachtungsnotiz <textarea id="reviewDescription" maxlength="500" rows="2"></textarea></label>
      <label>Prüfnotiz <textarea id="reviewNote" maxlength="500" rows="2" placeholder="Begründung / Korrekturhinweis"></textarea></label>
      <div class="review-actions"><span class="review-save-action" style="display:grid;gap:4px"><button id="reviewSave" class="btn">Korrektur speichern</button><span id="reviewSaveStatus" role="status" aria-live="polite"></span></span><button id="reviewApprove" class="btn good">Freigeben</button><button id="reviewWithdraw" class="btn bad">Freigabe zurücknehmen</button></div><p id="reviewHistory"></p></div></div></div>`;
    const sharedButton=document.createElement('button');sharedButton.id='sharedToggle';sharedButton.type='button';sharedButton.className='access-toggle';sharedButton.style.background='#257b70';sharedButton.textContent='🌊 Freigegebene Teambeobachtungen';
    const sharedPanel=document.createElement('section');sharedPanel.id='sharedPanel';sharedPanel.className='access-panel hidden';
    sharedPanel.innerHTML=`<div class="access-card review-workspace"><h3>Gemeinsame Teambeobachtungen</h3><p>Nur von der Kursleitung freigegebene Beobachtungen derselben Exkursion. Keine Änderung am Referenzatlas.</p>
      <div class="review-actions"><button id="sharedLoad" class="btn primary">Freigaben laden</button><label id="sharedExcursionControl">Exkursion <select id="sharedExcursion"></select></label><label>Sortieren nach <select id="sharedSort" class="btn" aria-label="Freigegebene Teambeobachtungen sortieren"><option value="release">Zuletzt freigegeben</option><option value="team">Nach Team</option><option value="day">Nach Erstellungstag</option></select></label><label id="sharedTeamControl" hidden>Team <select id="sharedTeam"><option value="">Alle Teams</option></select></label><label>Suchbegriff <input id="sharedSearch" type="search" autocomplete="off"></label><span id="sharedStatus" role="status" aria-live="polite"></span></div><div id="sharedList" class="review-gallery"></div><div id="sharedPaging" class="review-paging"><button id="sharedPrev" class="btn" type="button">Zurück</button><span id="sharedPageInfo"></span><button id="sharedNext" class="btn" type="button">Weiter</button></div></div>`;
    $('.access-stack').prepend(sharedPanel);$('.access-stack').prepend(sharedButton);$('.access-stack').prepend(section);$('.access-stack').prepend(button);
    const courseToggle=$('#courseToggle');if(courseToggle)courseToggle.before(button,section);
    const style=document.createElement('style');style.textContent=`.review-workspace{display:grid;gap:12px;min-width:0}.review-workspace label{display:grid;gap:4px;min-width:0}.review-workspace input,.review-workspace select,.review-workspace textarea{box-sizing:border-box;min-width:0;width:100%;padding:9px;border:1px solid #aeced0;border-radius:8px}.review-actions{display:flex;align-items:end;gap:8px;flex-wrap:wrap}.review-actions label{flex:1 1 210px}.review-columns{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}.review-list{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px;align-content:start}.review-observation-card{position:relative;display:block;width:100%;aspect-ratio:1;padding:0;overflow:hidden;border:1px solid #a9ced4;border-radius:10px;min-width:0;background:#e4f0f2;cursor:pointer}.review-observation-card img{display:block;width:100%;height:100%;object-fit:cover}.review-observation-card[aria-pressed="true"]{outline:3px solid #119b9b;outline-offset:1px}.review-observation-placeholder{display:grid;place-items:center;width:100%;height:100%;color:#56727a;font-size:32px}.review-observation-badge{position:absolute;top:6px;right:6px;display:grid;place-items:center;width:36px;height:36px;border:2px solid #fff;border-radius:50%;color:#fff;font-size:12px;font-weight:700;line-height:1;box-shadow:0 2px 6px #0006}.review-observation-badge.released{background:#198754}.review-observation-badge.in-review{background:#c62828}.review-paging{display:flex;justify-content:center;align-items:center;gap:12px}.review-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}.review-photo{display:block;max-width:100%;max-height:320px;object-fit:contain}.review-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px}.review-gallery article{position:relative;aspect-ratio:1;padding:0;border:1px solid #a9ced4;border-radius:10px;min-width:0;overflow:hidden;background:#e4f0f2}.review-gallery article img{display:block;width:100%;height:100%;object-fit:cover}.shared-observation-placeholder{display:grid;place-items:center;width:100%;height:100%;color:#56727a;font-size:38px}.shared-observation-view{position:absolute;right:5px;bottom:5px;display:grid;place-items:center;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:#087f9c;color:#fff;font-size:22px;line-height:1;cursor:pointer;box-shadow:0 3px 10px #0005}.shared-observation-view:disabled{opacity:.55;cursor:wait}@media(max-width:800px){.review-list{grid-template-columns:repeat(3,minmax(0,1fr))}}@media(max-width:460px){.review-list{grid-template-columns:repeat(2,minmax(0,1fr))}}`;style.textContent+=`.review-gallery .shared-observation-card{position:relative;display:block;width:100%;aspect-ratio:1;padding:0;overflow:hidden;border:1px solid #a9ced4;border-radius:10px;background:#e4f0f2;cursor:pointer}.review-gallery .shared-observation-card img{display:block;width:100%;height:100%;object-fit:cover}.review-gallery .shared-observation-card:disabled{cursor:wait}.shared-observation-loading{display:grid;place-items:center;width:100%;height:100%;color:#56727a;font-size:28px}.shared-observation-card:focus-visible,.review-observation-card:focus-visible{outline:3px solid #087f9c;outline-offset:2px}`;style.textContent+=`.review-observation-certainty{position:absolute;bottom:7px;left:7px;display:flex;gap:4px;padding:4px 5px;border-radius:20px;background:#0008}.review-certainty-dot{width:8px;height:8px;border:1px solid #fff;border-radius:50%;box-sizing:border-box}.review-certainty-dot.filled{background:#fff}.shared-gallery-group{grid-column:1/-1;display:grid;gap:8px}.shared-gallery-group h4{margin:0;color:#24505e}.shared-gallery-group-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px}`;document.head.append(style);
    $('#reviewFields').innerHTML=taxFields.map(k=>`<label>${({group:'Gruppe',family:'Familie',genus:'Gattung',species:'Art',de:'Deutscher Name',en:'Englischer Name'})[k]}<input id="review-${k}" maxlength="100"></label>`).join('');
    button.onclick=()=>section.classList.toggle('hidden');sharedButton.onclick=()=>sharedPanel.classList.toggle('hidden');
    $('#reviewLoadExc').onclick=()=>safe(loadExcursions);$('#reviewLoad').onclick=()=>safe(loadReviews);
    $('#reviewPrev').onclick=()=>changeReviewPage(-1);$('#reviewNext').onclick=()=>changeReviewPage(1);
    $('#reviewExc').onchange=()=>{state.selected=$('#reviewExc').value;state.observations=[];state.selectedItem=null;state.reviewPage=0;state.reviewPhotos.clear();$('#reviewPhoto').removeAttribute('src');delete $('#reviewPhoto').dataset.observationKey;renderReviews();};
    $('#reviewSave').onclick=saveCorrection;$('#reviewApprove').onclick=()=>safe(()=>change('review-approve'));
    $('#reviewWithdraw').onclick=()=>safe(()=>change('review-withdraw'));$('#sharedLoad').onclick=()=>safe(loadShared,true);
    $('#reviewSort').value='release';$('#reviewTeamControl').hidden=true;$('#reviewStatusFilter').value='all';
    updateReviewTeamOptions();
    $('#reviewSort').onchange=()=>{const teamMode=$('#reviewSort').value==='team';$('#reviewTeamControl').hidden=!teamMode;if(teamMode)updateReviewTeamOptions();resetReviewFilters();};
    $('#reviewTeam').onchange=resetReviewFilters;
    $('#reviewSearch').oninput=resetReviewFilters;
    $('#reviewStatusFilter').onchange=resetReviewFilters;
    $('#sharedExcursionControl').hidden=Boolean(studentToken());
    $('#sharedSort').value='release';$('#sharedTeamControl').hidden=true;$('#sharedSearch').value='';updateSharedTeamOptions();
    $('#sharedPrev').onclick=()=>changeSharedPage(-1);$('#sharedNext').onclick=()=>changeSharedPage(1);
    $('#sharedSort').onchange=()=>{const teamMode=$('#sharedSort').value==='team';$('#sharedTeamControl').hidden=!teamMode;if(teamMode)updateSharedTeamOptions();state.sharedPage=0;renderShared();};
    $('#sharedTeam').onchange=()=>{state.sharedPage=0;renderShared();};
    $('#sharedSearch').oninput=()=>{state.sharedPage=0;renderShared();};
    $('#sharedExcursion').onchange=()=>{state.shared=[];state.sharedPage=0;state.selectedShared='';state.photos.clear();state.photoTiles.clear();updateSharedTeamOptions();renderShared();};
    window.addEventListener('farbatlas:student-team-session',event=>{const authenticated=Boolean(event.detail?.authenticated);$('#sharedExcursionControl').hidden=authenticated;state.shared=[];state.sharedPage=0;state.selectedShared='';state.photos.clear();state.photoTiles.clear();updateSharedTeamOptions();renderShared();});
  }
  const safe=async fn=>{try{await fn();}catch(error){status(error.message,true);sharedStatus(error.message,true);}};
  const correctionStatus=(message,error=false)=>{const el=$('#reviewSaveStatus');if(el){el.textContent=message;el.style.color=error?'#aa2b2b':'#176646';}};
  async function saveCorrection(){
    correctionStatus('');
    try{await change('review-save');}catch(error){correctionStatus(error.message,true);}
  }
  async function loadExcursions(){
    const token=leaderToken();if(!token)throw new Error('Kursleiter- oder Admin-Anmeldung erforderlich.');
    const response=await api('/api/excursions','excursion-list',token);
    state.excursions=response.excursions||[];const select=$('#reviewExc');select.replaceChildren();
    for(const e of state.excursions){const option=document.createElement('option');option.value=e.id;option.textContent=e.title+' · '+e.datasetName;select.append(option);}
    select.value=state.excursions.some(e=>e.id===state.selected)?state.selected:state.excursions[0]?.id||'';
    state.selected=select.value;state.selectedItem=null;state.observations=[];state.reviewPage=0;state.reviewPhotos.clear();$('#reviewPhoto').removeAttribute('src');delete $('#reviewPhoto').dataset.observationKey;renderReviews();
    status(`${state.excursions.length} Exkursion(en) verfügbar.`);
  }
  async function loadReviews(){
    if(!state.selected)throw new Error('Bitte eine Exkursion auswählen.');
    const result=await request('review-list',{excursionId:state.selected});state.observations=result.observations||[];updateReviewTeamOptions();
    state.reviewPhotos.clear();
    const visibleRows=reviewRowsForDisplay();
    const selectedIndex=visibleRows.findIndex(o=>o.id===state.selectedItem?.id);
    state.selectedItem=selectedIndex<0?null:visibleRows[selectedIndex];
    state.reviewPage=selectedIndex<0?0:Math.floor(selectedIndex/6);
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
  function changeReviewPage(offset){
    const pageCount=Math.max(1,Math.ceil(reviewRowsForDisplay().length/6));
    const next=state.reviewPage+offset;
    if(next<0||next>=pageCount)return;
    state.reviewPage=next;state.reviewPhotos.clear();state.selectedItem=null;renderReviews();
  }
  function loadReviewPhoto(o){
    const key=photoIdentity(o),cached=state.reviewPhotos.get(key);
    if(cached)return Promise.resolve(cached);
    if(!state.reviewPhotoRequests.has(key)){
      const page=state.reviewPage,excursionId=state.selected;
      const pending=request('shared-photo',{excursionId:o.excursionId,id:o.id}).then(result=>{
        const source='data:image/jpeg;base64,'+result.data;
        if(state.selected===excursionId&&state.reviewPage===page)state.reviewPhotos.set(key,source);
        return source;
      }).finally(()=>state.reviewPhotoRequests.delete(key));
      state.reviewPhotoRequests.set(key,pending);
    }
    return state.reviewPhotoRequests.get(key);
  }
  function renderReviewTilePhoto(o){
    const key=photoIdentity(o),tile=state.reviewPhotoTiles.get(key);
    if(!tile)return;
    const cached=state.reviewPhotos.get(key);
    if(cached){tile.image.src=cached;tile.button.replaceChildren(tile.image,tile.badge,tile.certainty);return;}
    loadReviewPhoto(o).then(source=>{
      const current=state.reviewPhotoTiles.get(key);
      if(!current)return;
      current.image.src=source;current.button.replaceChildren(current.image,current.badge,current.certainty);
    }).catch(error=>{
      const current=state.reviewPhotoTiles.get(key);
      if(!current)return;
      current.placeholder.textContent='⚠';current.placeholder.title=error.message;
      current.button.setAttribute('aria-label',`Foto konnte nicht geladen werden: ${displayTitle(o)} · Team ${o.teamName}`);
    });
  }
  function renderReviews(){
    const rows=reviewRowsForDisplay();
    if(state.selectedItem&&!rows.some(row=>row.id===state.selectedItem.id))state.selectedItem=null;
    const list=$('#reviewList');list.replaceChildren();state.reviewPhotoTiles.clear();$('#reviewDetail').hidden=!state.selectedItem;
    const pageCount=Math.max(1,Math.ceil(rows.length/6));
    state.reviewPage=Math.min(state.reviewPage,pageCount-1);
    const start=state.reviewPage*6;
    for(const o of rows.slice(start,start+6)){
      const button=document.createElement('button');button.className='review-observation-card';button.type='button';
      button.setAttribute('aria-pressed',String(o.id===state.selectedItem?.id));
      const released=o.reviewStatus==='freigegeben';
      button.setAttribute('aria-label',`Team ${o.teamName}: ${displayTitle(o)} · ${released?'freigegeben':'in Prüfung'}, Revision ${o.revision}`);
      const image=document.createElement('img');image.alt='';
      const placeholder=document.createElement('span');placeholder.className='review-observation-placeholder';placeholder.textContent='…';placeholder.setAttribute('aria-hidden','true');
      const badge=document.createElement('span');badge.className=`review-observation-badge ${released?'released':'in-review'}`;badge.textContent=released?'F':`R${o.revision}`;badge.setAttribute('aria-hidden','true');
      const taxonomy=o.review?.taxonomy||o.original?.taxonomy||o.taxonomy||{};
      const confidence=['wahrscheinlich','sicher'].includes(taxonomy.confidence)?taxonomy.confidence:'unsicher';
      const certainty=document.createElement('span');certainty.className='review-observation-certainty';certainty.setAttribute('aria-label',`Sicherheit: ${confidence}`);
      const firstDot=document.createElement('span');firstDot.className=`review-certainty-dot${confidence==='sicher'?' filled':''}`;
      const secondDot=document.createElement('span');secondDot.className=`review-certainty-dot${confidence!=='unsicher'?' filled':''}`;
      firstDot.setAttribute('aria-hidden','true');secondDot.setAttribute('aria-hidden','true');certainty.append(firstDot,secondDot);
      button.append(placeholder,badge,certainty);
      button.onclick=()=>safe(async()=>{state.selectedItem=o;renderReviews();await showPhoto(o);});
      list.append(button);state.reviewPhotoTiles.set(photoIdentity(o),{button,image,placeholder,badge,certainty});renderReviewTilePhoto(o);
    }
    $('#reviewPaging').hidden=pageCount<=1;
    $('#reviewPrev').disabled=state.reviewPage===0;
    $('#reviewNext').disabled=state.reviewPage>=pageCount-1;
    $('#reviewPageInfo').textContent=`Seite ${state.reviewPage+1} von ${pageCount}`;
    if(!rows.length)list.textContent=state.observations.length?'Keine Beobachtungen passen zu den Filtern.':'Keine Beobachtungen vorhanden.';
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
    const source=await loadReviewPhoto(o);
    if(!state.selectedItem||photoIdentity(state.selectedItem)!==photoIdentity(o))return;
    const img=$('#reviewPhoto');img.src=source;img.dataset.observationKey=photoIdentity(o);img.hidden=false;
  }
  async function change(action){
    const o=state.selectedItem;if(!o)throw new Error('Bitte eine Beobachtung auswählen.');
    if(action==='review-approve'&&!await window.FarbatlasDialogs.confirm('Beobachtung für alle Teams dieser Exkursion freigeben?'))return;
    if(action==='review-withdraw'&&!await window.FarbatlasDialogs.confirm('Gemeinsame Freigabe zurücknehmen?'))return;
    const t={level:$('#reviewLevel').value,...Object.fromEntries(taxFields.map(k=>[k,$('#review-'+k).value])),confidence:o.review?.taxonomy?.confidence||o.original.taxonomy.confidence||'unsicher'};
    const change={excursionId:o.excursionId,id:o.id,expectedRevision:o.revision,taxonomy:t,place:$('#reviewPlace').value,description:$('#reviewDescription').value,note:$('#reviewNote').value};
    const result=await request(action,change);state.selectedItem=result.observation;
    state.observations=state.observations.map(row=>row.id===result.observation.id?result.observation:row);
    renderReviews();
    if(action==='review-save')correctionStatus(`Korrektur gespeichert (Revision ${result.observation.revision}).`);
    else status(`Aktion ${action} gespeichert, Revision ${result.observation.revision}.`);
    if($('#reviewPhoto').hidden)showPhoto(result.observation).catch(error=>status('Änderung gespeichert, Foto kann nicht geladen werden: '+error.message,true));
  }
  async function studentExcursion(){
    const token=studentToken();if(!token)throw new Error('Bitte als Schülerteam mit PIN anmelden.');
    const result=await api('/api/excursions','excursion-team-session',token);
    return {id:result.excursion.id,token};
  }
  async function loadShared(){
    let ctx;
    if(studentToken())ctx=await studentExcursion();
    else{
      const token=leaderToken();if(!token)throw new Error('Bitte als Kursleiter oder Administrator anmelden.');
      const result=await api('/api/excursions','excursion-list',token);
      const select=$('#sharedExcursion'),current=select.value,excursions=result.excursions||[];
      select.replaceChildren();
      for(const excursion of excursions){const option=document.createElement('option');option.value=excursion.id;option.textContent=`${excursion.title} · ${excursion.datasetName}`;select.append(option);}
      const selected=excursions.find(excursion=>excursion.id===current)||excursions[0];
      if(!selected)throw new Error('Keine zugewiesenen Exkursionen verfügbar.');
      select.value=selected.id;ctx={id:selected.id,token};
    }
    const response=await request('shared-list',{excursionId:ctx.id},ctx.token);
    state.shared=response.observations||[];state.sharedPage=0;state.selectedShared=ctx.id;state.photos.clear();state.photoTiles.clear();$('#sharedTeam').value='';updateSharedTeamOptions();renderShared();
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
      date:row.photoDate||'',author:row.teamName||'',original:row.id};
  }
  function releaseTime(row){
    const time=Date.parse(row.reviewedAt||row.updatedAt||row.createdAt||'');
    return Number.isFinite(time)?time:0;
  }
  function creationDay(row){
    const value=String(row.photoDate||'').slice(0,10);
    return /^\d{4}-\d{2}-\d{2}$/.test(value)?value:'';
  }
  function creationDayLabel(key){
    return key?`${key.slice(8,10)}.${key.slice(5,7)}.${key.slice(0,4)}`:'Datum unbekannt';
  }
  function normalizeSearch(value){
    return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('de');
  }
  function sharedTeamName(row){return row.teamName||'Unbekanntes Team';}
  function filterObservationRows(source,mode,team,search){
    let rows=[...source];
    const terms=normalizeSearch(search).trim().split(/\s+/).filter(Boolean);
    if(terms.length){
      rows=rows.filter(row=>{
        const taxonomy=row.taxonomy||{},originalTaxonomy=row.original?.taxonomy||{},reviewTaxonomy=row.review?.taxonomy||{};
        const text=normalizeSearch([row.teamName,...Object.values(taxonomy),...Object.values(originalTaxonomy),...Object.values(reviewTaxonomy),
          row.place,row.description,row.original?.place,row.original?.description,row.review?.place,row.review?.description,row.review?.note].filter(Boolean).join(' '));
        return terms.every(term=>text.includes(term));
      });
    }
    if(mode==='team'){
      if(team)rows=rows.filter(row=>sharedTeamName(row)===team);
      rows.sort((a,b)=>sharedTeamName(a).localeCompare(sharedTeamName(b),'de')||releaseTime(b)-releaseTime(a));
    }else if(mode==='day'){
      rows.sort((a,b)=>creationDay(b).localeCompare(creationDay(a))||releaseTime(b)-releaseTime(a));
    }else{
      rows.sort((a,b)=>releaseTime(b)-releaseTime(a));
    }
    return rows;
  }
  function reviewRowsForDisplay(){
    const filter=$('#reviewStatusFilter').value;
    const rows=state.observations.filter(row=>{
      if(filter==='released')return row.reviewStatus==='freigegeben';
      if(filter==='in_revision')return ['korrigiert','in_pruefung'].includes(row.reviewStatus);
      if(filter==='uncorrected')return !row.reviewStatus||row.reviewStatus==='offen';
      return true;
    });
    return filterObservationRows(rows,$('#reviewSort').value,$('#reviewTeam').value,$('#reviewSearch').value);
  }
  function updateReviewTeamOptions(){
    const select=$('#reviewTeam'),selected=select.value;
    select.replaceChildren();
    const all=document.createElement('option');all.value='';all.textContent='Alle Teams';select.append(all);
    const teams=[...new Set(state.observations.map(sharedTeamName))].sort((a,b)=>a.localeCompare(b,'de'));
    for(const team of teams){const option=document.createElement('option');option.value=team;option.textContent=team;select.append(option);}
    select.value=teams.includes(selected)?selected:'';
  }
  function resetReviewFilters(){
    state.reviewPage=0;
    if(state.selectedItem&&!reviewRowsForDisplay().some(row=>row.id===state.selectedItem.id))state.selectedItem=null;
    renderReviews();
  }
  function updateSharedTeamOptions(){
    const select=$('#sharedTeam'),selected=select.value;
    select.replaceChildren();
    const all=document.createElement('option');all.value='';all.textContent='Alle Teams';select.append(all);
    const teams=[...new Set(state.shared.map(sharedTeamName))].sort((a,b)=>a.localeCompare(b,'de'));
    for(const team of teams){const option=document.createElement('option');option.value=team;option.textContent=team;select.append(option);}
    select.value=teams.includes(selected)?selected:'';
  }
  function sharedRowsForDisplay(){
    return filterObservationRows(state.shared,$('#sharedSort').value,$('#sharedTeam').value,$('#sharedSearch').value);
  }
  function changeSharedPage(offset){
    const pageCount=Math.max(1,Math.ceil(sharedRowsForDisplay().length/6));
    const next=state.sharedPage+offset;
    if(next<0||next>=pageCount)return;
    state.sharedPage=next;renderShared();
  }
  function renderShared(){
    const list=$('#sharedList');if(!list)return;list.replaceChildren();state.photoTiles.clear();
    const rows=sharedRowsForDisplay(),mode=$('#sharedSort').value;
    const pageCount=Math.max(1,Math.ceil(rows.length/6));
    state.sharedPage=Math.min(state.sharedPage,pageCount-1);
    const visible=rows.slice(state.sharedPage*6,state.sharedPage*6+6);
    if(mode==='team'||mode==='day'){
      const groups=new Map();
      for(const row of visible){
        const key=mode==='team'?(row.teamName||'Unbekanntes Team'):creationDay(row);
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key).push(row);
      }
      for(const [key,items] of groups){
        const group=document.createElement('section');group.className='shared-gallery-group';
        const heading=document.createElement('h4');heading.textContent=mode==='team'?key:creationDayLabel(key);
        const grid=document.createElement('div');grid.className='shared-gallery-group-grid';
        for(const row of items)appendSharedTile(row,grid);
        group.append(heading,grid);list.append(group);
      }
    }else{
      for(const row of visible)appendSharedTile(row,list);
    }
    $('#sharedPaging').hidden=pageCount<=1;
    $('#sharedPrev').disabled=state.sharedPage===0;
    $('#sharedNext').disabled=state.sharedPage>=pageCount-1;
    $('#sharedPageInfo').textContent=`Seite ${state.sharedPage+1} von ${pageCount}`;
    if(!state.shared.length)list.textContent='Derzeit keine freigegebenen Teambeobachtungen.';
    else if(!rows.length)list.textContent='Keine Beobachtungen zum Suchbegriff gefunden.';
  }
  function appendSharedTile(row,list){
    const title=displayTitle(row),button=document.createElement('button');button.type='button';button.className='shared-observation-card';
    button.disabled=true;button.setAttribute('aria-label',`Foto wird geladen: ${title} · Team ${row.teamName}`);
    const image=document.createElement('img');image.alt='';
    const placeholder=document.createElement('span');placeholder.className='shared-observation-loading';placeholder.textContent='…';placeholder.setAttribute('aria-hidden','true');
    const source=state.photos.get(row.id);if(source){image.src=source;button.append(image);button.disabled=false;}else button.append(placeholder);
    button.onclick=()=>{const gallery=state.shared.filter(item=>state.photos.has(item.id)).map(sharedGalleryItem);if(typeof window.FarbatlasOpenGallery!=='function'){sharedStatus('Bildgalerie ist derzeit nicht verfügbar.',true);return;}window.FarbatlasOpenGallery(gallery,row.id);};
    state.photoTiles.set(row.id,{button,image,placeholder});list.append(button);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
