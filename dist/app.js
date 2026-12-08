'use strict';
const $ = id => document.getElementById(id);
const icon = name => '<i data-lucide="' + name + '"></i>';
const drawIcons = () => lucide.createIcons();
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const groups = {
  All: ['layout-grid','#3c6550','#e5eee2'], Academics: ['graduation-cap','#447957','#e4efe4'],
  Facilities: ['landmark','#a7683d','#f6eadd'], Sports: ['trophy','#387e85','#e1eeee'],
  Residences: ['bed-double','#81649a','#eee9f3'], Administration: ['building-2','#506e94','#e5ebf4']
};
const symbols = {library:'book-open',auditorium:'theater',pool:'waves',stadium:'trophy',pharmacy:'pill','fine-art':'palette',bioscience:'microscope',multipurpose:'landmark','guest-house':'house','sbi-bank':'landmark','bank-of-baroda':'landmark','union-bank':'landmark','campus-post-office':'mail','girls-hostel':'bed-double'};
const shortNames = {library:'Central Library',auditorium:'University Auditorium',pool:'Swimming Pool',bioscience:'Bioscience & Biotechnology',stadium:'University Stadium'};
const styleFor = group => '--ink:'+groups[group][1]+';--pale:'+groups[group][2];
let data, map, base, bounds, layer, category='All', savedOnly=false, selected=null, outline, timer;
let roads, roadLayer, editorRoadLayer;
const pins = new Map();
let bookmarks = new Set();
let recent = [];
let recentOnly = false;
try {
  const stored = JSON.parse(localStorage.getItem('campus360.recent') || '[]');
  if (Array.isArray(stored)) recent = stored.filter(id => typeof id === 'string').slice(0, 8);
} catch {}
function remember(id) {
  recent = [id, ...recent.filter(previous => previous !== id)].slice(0, 8);
  try { localStorage.setItem('campus360.recent', JSON.stringify(recent)); } catch {}
}
function sharePlace(place) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = new URLSearchParams({ place: place.id, view: layer }).toString();
  const field = $('place-url');
  field.value = url.href;
  $('share-dialog').showModal();
  field.select();
}
function openSharedPlace() {
  const params = new URLSearchParams(location.hash.slice(1));
  const place = data.places.find(candidate => candidate.id === params.get('place'));
  if (!place) return;
  if ($('share-dialog').open) $('share-dialog').close();
  directoryView('explore');
  setLayer(params.get('view') === 'aerial' ? 'aerial' : 'plan');
  selectPlace(place);
}
function directoryView(id) {
  savedOnly = id === 'saved';
  recentOnly = id === 'recent';
  category = 'All';
  $('query').value = '';
  for (const tab of ['explore','saved','recent']) {
    $(tab).classList.toggle('nav-active', tab === id);
    $(tab).setAttribute('aria-pressed', String(tab === id));
  }
  clearSelection();
  renderDirectory();
}
try {bookmarks = new Set(JSON.parse(localStorage.getItem('campus360.saved')||'[]'));} catch {}
const xy = ([x,y]) => [data.height-y,x];
function notify(message) {
  clearTimeout(timer); $('notice').textContent=message; $('notice').hidden=false;
  timer=setTimeout(()=> $('notice').hidden=true,6500);
}
function filtered() {
  const q=$('query').value.toLowerCase().trim();
  const candidates=recentOnly ? recent.map(id=>data.places.find(p=>p.id===id)).filter(Boolean) : data.places;
  return candidates.filter(p=>(!savedOnly||bookmarks.has(p.id))&&(category==='All'||p.category===category)&&([p.name,p.category,...p.aliases].join(' ').toLowerCase().includes(q)||String(p.planNumber)===q.replace(/^#/,'')));
}
function renderDirectory() {
  const places=filtered();
  $('filters').innerHTML=Object.keys(groups).map(c=>'<button class="'+(category===c?'active':'')+'" aria-pressed="'+(category===c)+'" data-group="'+c+'">'+icon(groups[c][0])+c+'</button>').join('');
  $('list-title').textContent=recentOnly?'Recently viewed':savedOnly?'Saved places':'Campus places'; $('count').textContent=places.length+' '+(places.length===1?'place':'places');
  $('places').innerHTML=places.map(p=>'<button class="row '+(selected?.id===p.id?'selected':'')+'" data-id="'+p.id+'"><span class="cat-icon" style="'+styleFor(p.category)+'">'+icon(symbols[p.id]||groups[p.category][0])+'</span><span><strong>'+esc(shortNames[p.id]||p.name)+'</strong><small>'+esc(p.category)+'</small></span>'+icon('chevron-right')+'</button>').join('') || '<p class="empty">'+(recentOnly&&!recent.length?'Places you open on this device will appear here.':savedOnly&&!bookmarks.size?'Save a campus place to find it here.':'No matching campus places. Try another name or category.')+'</p>';
  $('saved-count').textContent=bookmarks.size;
  syncPins(places);
}
function syncPins(places=filtered()) {
  const shown=new Set(places.map(p=>p.id));
  for (const p of data.places) {
    const marker=pins.get(p.id);
    const visible=shown.has(p.id) && (layer==='plan'||p.orthophotoPoint) &&
      (selected?.id===p.id || map.getZoom()>=map.getMinZoom()+(p.minZoomOffset||0)-.01);
    if(visible && !map.hasLayer(marker))marker.addTo(map);
    else if(!visible && map.hasLayer(marker))marker.remove();
  }
  layoutLabels();
  drawIcons();
}
function layoutLabels() {
  if (!map) return;
  const occupied=[];
  const visible=[...pins.entries()].filter(([,m])=>map.hasLayer(m));
  for (const [,m] of visible) m.closeTooltip();
  visible.sort(([a],[b])=>Number(b===selected?.id)-Number(a===selected?.id));
  for (const [id,marker] of visible) {
    const p=map.latLngToContainerPoint(marker.getLatLng()),size=map.getSize();
    if(p.x<0||p.y<0||p.x>size.x||p.y>size.y) continue;
    const label=marker.getTooltip().getContent(), width=label.length*7+18;
    const right = p.x+width+20 < size.x;
    const x=right?p.x+16:p.x-16-width, y=p.y-30;
    const rect=[x,y,x+width,y+22];
    if (occupied.some(r=>r[0]<rect[2]&&r[2]>rect[0]&&r[1]<rect[3]&&r[3]>rect[1])) continue;
    if (id!==selected?.id && visible.some(([other,m])=>{if(other===id) return false; const a=map.latLngToContainerPoint(m.getLatLng());return a.x+13>rect[0]&&a.x-13<rect[2]&&a.y>rect[1]&&a.y-31<rect[3];})) continue;
    marker.getTooltip().options.direction=right?'right':'left';marker.getTooltip().options.offset=[right?14:-14,-18];marker.openTooltip(); occupied.push(rect);
  }
}
function zoomLimits(fit=true) {
  const view=map.getSize(), w=bounds.getEast()-bounds.getWest(),h=bounds.getNorth()-bounds.getSouth();
  const min=Math.log2(Math.min(view.x/w,view.y/h))-.02;
  map.setMinZoom(min);map.setMaxZoom(min+4);
  if(fit) map.setView(bounds.getCenter(),min,{animate:false});
}
function setLayer(next) {
  const previousSelection=selected;
  clearSelection(); $('notice').hidden=true;
  if(base)base.remove();
  if(editorRoadLayer)editorRoadLayer.remove();
  layer=next; const datum=next==='plan'?data:data.orthophoto;
  const imageBounds=L.latLngBounds([0,0],[datum.height,datum.width]);
  const context=roads[next==='plan'?'layout':'orthophoto'];
  const [left,top,right,bottom]=context.bounds;
  const point=([x,y])=>[datum.height-y,x];
  bounds=L.latLngBounds(point([left,bottom]),point([right,top]));
  map.setMaxBounds(bounds);
  if(roadLayer)roadLayer.remove();
  roadLayer=L.layerGroup().addTo(map);
  L.rectangle(bounds,{pane:'roadContext',color:'#bcc5b7',weight:1,fillColor:'#eef0e9',fillOpacity:1,interactive:false}).addTo(roadLayer);
  for(const path of context.paths){
    const points=path.points.map(point);
    const width=path.kind==='main'?5:2.5;
    const style={pane:'roadContext',lineCap:'round',lineJoin:'round',interactive:false};
    L.polyline(points,{...style,color:'#c6cbbb',weight:width+2}).addTo(roadLayer);
    L.polyline(points,{...style,color:'#fafbf6',weight:width}).addTo(roadLayer);
  }
  base=L.imageOverlay(next==='plan'?'assets/site-plan.webp':datum.image,imageBounds,{alt:next==='plan'?'Official CSJMU campus site plan':'CSJMU campus orthophoto'}).addTo(map);
  editorRoadLayer=L.layerGroup().addTo(map);
  for(const road of data.editorRoads||[]){
    const geometry=road[next].map(point);
    for(const [weight,color] of [[5,'#83947c'],[3,'#faf9e9']]){
      L.polyline(geometry,{weight,color,interactive:false,pane:'mappedRoad'}).addTo(editorRoadLayer);
    }
  }
  for(const p of data.places){
    if(next==='aerial'&&!p.orthophotoPoint)continue;
    const pos=next==='plan'?xy([p.x,p.y]):[datum.height-p.orthophotoPoint[1],p.orthophotoPoint[0]];
    pins.get(p.id).setLatLng(pos);
  }
  zoomLimits();
  $('plan').classList.toggle('active',next==='plan'); $('aerial').classList.toggle('active',next==='aerial');
  $('credit').textContent=next==='plan'?'CSJMU · Green Audit Report':'CSJMU · Sustainability Report 2024–25';
  renderDirectory(); updateZoom();
  if(previousSelection && (next==='plan'||previousSelection.orthophotoPoint)) selectPlace(previousSelection);
}
function clearSelection(){
  selected=null; if(outline)outline.remove(); 
  document.querySelectorAll('.pin-selected').forEach(el=>el.classList.remove('pin-selected'));
  $('detail').hidden=true;
}
function showDetail(){
  const p=selected;
  $('detail').innerHTML='<button class="dismiss" aria-label="Close place details">'+icon('x')+'</button><small>'+p.category+' · '+(p.locationNote||'Site plan '+p.planNumber)+'</small><h2>'+esc(p.name)+'</h2>' +'<div class="place-actions"><button id="directions" class="action primary-action" aria-haspopup="dialog">'+icon('signpost')+'Directions</button><button id="save-place" class="action">'+icon(bookmarks.has(p.id)?'bookmark-check':'bookmark')+(bookmarks.has(p.id)?'Saved':'Save')+'</button><button id="share-place" class="action">'+icon('share-2')+'Share</button></div>';
  $('detail').hidden=false; drawIcons();
  $('share-place').onclick=()=>sharePlace(p);
  $('directions').onclick=()=>openNavigation(p.id);
  $('detail').querySelector('.dismiss').onclick=()=>{clearSelection();renderDirectory()};
  $('save-place').onclick=async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    const removing=bookmarks.has(p.id);
    try {
      if(accountUser){
        const table=campusAccount.from('saved_places');
        const {error}=removing?await table.delete().eq('user_id',accountUser).eq('place_id',p.id):await table.upsert({user_id:accountUser,place_id:p.id},{ignoreDuplicates:true});
        if(error)throw error;
      }
      if(removing)bookmarks.delete(p.id);else bookmarks.add(p.id);
      if(!accountUser)localStorage.setItem('campus360.saved',JSON.stringify([...bookmarks]));
      if(savedOnly&&removing)clearSelection();else if(selected?.id===p.id)showDetail();
      renderDirectory();
    }catch{notify('Could not update saved places. Please try again.')}
    finally{button.disabled=false}
  };
}
function selectPlace(p) {
  if(layer==='aerial'&&!p.orthophotoPoint)setLayer('plan');
  clearSelection();selected=p;remember(p.id);
  if(layer==='plan'&&p.polygon)outline=L.polygon(p.polygon.map(xy),{color:'#26573c',weight:3,fillColor:'#b9d672',fillOpacity:.55,interactive:false}).addTo(map);
  map.setView(pins.get(p.id).getLatLng(),Math.max(map.getZoom(),map.getMinZoom()+Math.max(1.5,(p.minZoomOffset||0)+.5)),{animate:false});
  renderDirectory();pins.get(p.id).getElement()?.querySelector('.pin').classList.add('pin-selected');showDetail();
}
const mapFrame=document.querySelector('.map-frame');
function syncFullscreen(){
  const active=Boolean(document.fullscreenElement || mapFrame.classList.contains('expanded-map'));
  $('fit').setAttribute('aria-pressed',String(active));
  $('fit').setAttribute('aria-label',active?'Exit fullscreen':'Enter fullscreen');
  $('fit').title=$('fit').getAttribute('aria-label');
  requestAnimationFrame(()=>map.invalidateSize());
}
async function toggleFullscreen(){
  if(document.fullscreenElement) await document.exitFullscreen();
  else if(mapFrame.classList.contains('expanded-map')) mapFrame.classList.remove('expanded-map');
  else {
    try { await mapFrame.requestFullscreen(); }
    catch { mapFrame.classList.add('expanded-map'); }
  }
  syncFullscreen();
}
document.addEventListener('fullscreenchange',syncFullscreen);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && mapFrame.classList.contains('expanded-map'))toggleFullscreen();
});
function updateZoom(){ $('zoom-out').disabled=map.getZoom()<=map.getMinZoom()+.01; $('zoom-in').disabled=map.getZoom()>=map.getMaxZoom()-.01;}
function initDirectoryScrollbar(){
  const directory=$('campus-directory'), track=$('directory-scrollbar'), thumb=track.querySelector('.directory-scrollbar-thumb');
  const maxScroll=()=>Math.max(0,directory.scrollHeight-directory.clientHeight);
  const thumbHeight=()=>Math.min(track.clientHeight,Math.max(42,track.clientHeight*directory.clientHeight/directory.scrollHeight));
  function sync(){
    const max=maxScroll();track.hidden=max<2;
    if(!max)return;
    const height=thumbHeight();thumb.style.height=height+'px';
    thumb.style.top=(directory.scrollTop/max)*(track.clientHeight-height)+'px';
    track.setAttribute('aria-valuemax',Math.round(max));
    track.setAttribute('aria-valuenow',Math.round(directory.scrollTop));
  }
  let grab=null;
  track.addEventListener('pointerdown',event=>{
    event.preventDefault();track.focus();
    const rect=track.getBoundingClientRect(),top=thumb.offsetTop;
    grab=event.target===thumb?event.clientY-rect.top-top:thumbHeight()/2;
    track.setPointerCapture(event.pointerId);
    move(event);
  });
  function move(event){
    if(grab===null)return;
    const rect=track.getBoundingClientRect(),range=track.clientHeight-thumbHeight();
    directory.scrollTop=range?Math.max(0,Math.min(range,event.clientY-rect.top-grab))/range*maxScroll():0;
  }
  track.addEventListener('pointermove',move);
  track.addEventListener('pointerup',()=>grab=null);
  track.addEventListener('pointercancel',()=>grab=null);
  track.addEventListener('keydown',event=>{
    const steps={ArrowDown:64,ArrowUp:-64,PageDown:directory.clientHeight*.85,PageUp:-directory.clientHeight*.85};
    if(event.key==='Home')directory.scrollTop=0;
    else if(event.key==='End')directory.scrollTop=maxScroll();
    else if(event.key in steps)directory.scrollTop+=steps[event.key];
    else return;
    event.preventDefault();
  });
  directory.addEventListener('scroll',sync,{passive:true});
  new ResizeObserver(sync).observe(directory);
  new ResizeObserver(sync).observe($('places'));
  requestAnimationFrame(sync);
}
let accountUser=null;
async function init(){
  const {data:{session}}=await campusAccount.auth.getSession();
  if(session){
    accountUser=session.user.id;
    const {data:rows,error}=await campusAccount.from('saved_places').select('place_id').eq('user_id',accountUser);
    bookmarks=new Set((rows||[]).map(row=>row.place_id));
    if(error)notify('Could not load saved places. Refresh to retry.');
  }
  campusAccount.auth.onAuthStateChange((event,current)=>{
    if((current?.user.id||null)!==accountUser)location.reload();
  });
  drawIcons();
  initDirectoryScrollbar();
  [data, roads]=await Promise.all(['campus','roads'].map(async name=>{
    const response=await fetch('data/'+name+'.json');
    if(!response.ok) throw Error('Campus data unavailable');
    return response.json();
  }));
  map=L.map('map',{crs:L.CRS.Simple,attributionControl:false,zoomControl:false,zoomAnimation:false,zoomSnap:0,zoomDelta:.5,maxBoundsViscosity:1,bounceAtZoomLimits:false});
  map.createPane('mappedRoad').style.zIndex=410;
  map.createPane('roadContext').style.zIndex=220;
  for(const p of data.places){
    const marker=L.marker(xy([p.x,p.y]),{title:p.name,alt:p.name,icon:L.divIcon({className:'map-marker',iconSize:[32,36],iconAnchor:[16,34],html:'<span class="pin" style="'+styleFor(p.category)+'">'+icon(symbols[p.id]||groups[p.category][0])+'</span>'})});
    marker.bindTooltip(esc(shortNames[p.id]||p.name),{permanent:true,className:'place-label',direction:'right',opacity:1}).on('click',()=>selectPlace(p));
    pins.set(p.id,marker);
  }
  setLayer('plan');map.on('zoomend',()=>{syncPins();updateZoom()});map.on('moveend',layoutLabels);map.on('resize',()=>{zoomLimits(false);map.setView(map.getCenter(),Math.max(map.getZoom(),map.getMinZoom()));});
  $('plan').onclick=()=>setLayer('plan');$('aerial').onclick=()=>setLayer('aerial');$('fit').onclick=toggleFullscreen;$('zoom-in').onclick=()=>map.zoomIn();$('zoom-out').onclick=()=>map.zoomOut();
  $('places').onclick=e=>{const id=e.target.closest('[data-id]')?.dataset.id;if(id)selectPlace(data.places.find(p=>p.id===id));};
  $('filters').onclick=e=>{const group=e.target.closest('[data-group]')?.dataset.group;if(group){category=group;clearSelection();renderDirectory();}};
  $('query').oninput=()=>{clearSelection();renderDirectory();};
  for(const id of ['explore','saved','recent']) $(id).onclick=()=>directoryView(id);
  $('query').onkeydown=e=>{
    if(e.key==='Enter' && filtered().length){e.preventDefault();selectPlace(filtered()[0]);$('query').blur();}
  };
  $('close-share').onclick=()=>$('share-dialog').close();
  $('copy-link').onclick=async()=>{
    try {
      await navigator.clipboard.writeText($('place-url').value);
      $('share-dialog').close();notify('Place link copied.');
    } catch {
      $('place-url').focus();$('place-url').select();
      $('copy-hint').textContent='Select and copy the link above.';
    }
  };
  window.addEventListener('hashchange',openSharedPlace);
  openSharedPlace();
  $('locate').onclick=()=>openNavigation(selected?.id || '');
  for(const id of ['about','sources'])$(id).onclick=()=>$('info').showModal();
  $('close').onclick=()=>$('info').close();
  document.addEventListener('keydown',e=>{if(e.key==='/'&&!document.querySelector('dialog[open]')&&document.activeElement!==$('query')){e.preventDefault();$('query').focus();}});
}
init().catch(()=>notify('The campus map could not load. Refresh to try again.'));
