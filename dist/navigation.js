'use strict';
let walkingData, walkingRequest, walkMap, liveDot, accuracyCircle, destinationDot, routeLine;
let dockingRoute=false;
let sessionNumber=0, watchId=null, staleTimer=null, follow=true, fix=null;
let walkingPlaces=[], routeTree=null, startDot=null, routeViewKey=null;

function walkingStatus(instruction, detail='') {
  $('view-route').disabled=!routeLine;
  $('walk-step').textContent=instruction;
  $('walk-distance').textContent=detail;
}
function removeWalkRoute(){
  if(routeLine) routeLine.remove();
  routeLine=null;
}
function clearLivePosition(){
  clearTimeout(staleTimer);
  if(liveDot) liveDot.remove();
  if(accuracyCircle) accuracyCircle.remove();
  fix=null;liveDot=null;accuracyCircle=null;
  removeWalkRoute();
  $('recenter').hidden=true;
}
function endWatch(){
  if(watchId!==null) navigator.geolocation.clearWatch(watchId);
  watchId=null;
  clearLivePosition();
}
function closeWalking(){
  if(dockingRoute){dockingRoute=false;return;}
  $('navigation').classList.remove('main-route');
  document.body.append($('navigation'));
  sessionNumber++;
  endWatch();
  if(walkMap)walkMap.remove();
  walkMap=null;destinationDot=null;routeTree=null;startDot=null;routeViewKey=null;
}
function isInside(point,ring){
  const [y,x]=point;let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [ay,ax]=ring[i],[by,bx]=ring[j];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}
const meters=(a,b)=>L.latLng(a).distanceTo(b);
function closestPoint(p,a,b){
  const scale=Math.cos(p[0]*Math.PI/180);
  const dx=(b[1]-a[1])*scale,dy=b[0]-a[0];
  const t=Math.min(1,Math.max(0,(((p[1]-a[1])*scale)*dx+(p[0]-a[0])*dy)/(dx*dx+dy*dy||1)));
  return [a[0]+t*dy,a[1]+t*(b[1]-a[1])];
}
// Work backwards from the selected approach. Only source edges enter the graph.
function shortestPaths(end){
  const {nodes,edges}=walkingData;
  const adjacent=new Map();
  for(const [u,v] of edges){
    if(!adjacent.has(u))adjacent.set(u,[]);
    if(!adjacent.has(v))adjacent.set(v,[]);
    const length=meters(nodes[u],nodes[v]);
    adjacent.get(u).push([v,length]);adjacent.get(v).push([u,length]);
  }
  const cost=new Map([[end,0]]),next=new Map(),pending=new Set([end]);
  while(pending.size){
    let u;
    for(const id of pending)if(u===undefined||cost.get(id)<cost.get(u))u=id;
    pending.delete(u);
    for(const [v,length] of adjacent.get(u)||[]){
      const distance=cost.get(u)+length;
      if(distance<(cost.get(v)??Infinity)){
        cost.set(v,distance);next.set(v,u);pending.add(v);
      }
    }
  }
  return {cost,next};
}
function pathFrom(p){
  const {nodes,edges}=walkingData;
  let nearest=null;
  for(const [u,v] of edges){
    const match=closestPoint(p,nodes[u],nodes[v]),gap=meters(p,match);
    if(!nearest||gap<nearest.gap)nearest={u,v,match,gap};
  }
  if(!nearest||nearest.gap>18)return null;
  const {u,v,match}=nearest;
  const via=id=>(routeTree.cost.get(id)??Infinity)+meters(match,nodes[id]);
  let id=via(u)<via(v)?u:v;
  if(!routeTree.cost.has(id))return null;
  const points=[match];
  while(id!==undefined){points.push(nodes[id]);id=routeTree.next.get(id);}
  return points;
}
function bearing(a,b){
  return (Math.atan2((b[1]-a[1])*Math.cos(a[0]*Math.PI/180),b[0]-a[0])*180/Math.PI+360)%360;
}
function guidance(path){
  const usable=[path[0]];
  for(const p of path.slice(1))if(meters(usable.at(-1),p)>=3)usable.push(p);
  let traveled=0;
  for(let i=1;i<usable.length-1;i++){
    traveled+=meters(usable[i-1],usable[i]);
    const change=(bearing(usable[i],usable[i+1])-bearing(usable[i-1],usable[i])+540)%360-180;
    if(Math.abs(change)>=45)return 'Turn '+(change>0?'right':'left')+' in '+Math.max(1,Math.round(traveled))+' m';
  }
  return 'Follow the highlighted path';
}
function fitRoute(key){
  if(routeLine && key!==routeViewKey){
    walkMap.fitBounds(routeLine.getBounds(),{padding:[28,28],maxZoom:18,animate:false});
    routeViewKey=key;
  }
}
function updateWalk(){
  const arrival=walkingData.arrivals[$('walk-to').value];
  removeWalkRoute();
  if(!fix)return;
  const {point,accuracy}=fix;
  if(!isInside(point,walkingData.boundary)){
    previewWalk('main-gate',true);
    return;
  }
  if(accuracy>25){
    walkingStatus('Waiting for a more accurate location','Move outdoors with a clear view of the sky.');return;
  }
  if(!$('walk-to').value){walkingStatus('Your location is live','Choose a destination to start walking.');return;}
  if(!arrival){walkingStatus('Campus route unavailable','This destination has no confirmed walking approach.');return;}
  startDot?.remove();startDot=null;
  const path=pathFrom(point);
  if(!path){walkingStatus('No connected walking route here','Guidance resumes on a mapped path connected to the destination.');return;}
  const length=path.slice(1).reduce((s,p,i)=>s+meters(path[i],p),0);
  if(length<=10&&accuracy<=12&&meters(point,walkingData.nodes[arrival.node])<=14){
    walkingStatus('You have reached the mapped approach',arrival.label);return;
  }
  routeLine=L.polyline(path,{color:'#176fc2',opacity:.95,weight:6,interactive:false}).addTo(walkMap);
  fitRoute('live-'+$('walk-to').value);
  walkingStatus(guidance(path),Math.round(length)+' m along the path · '+arrival.label);
}
function previewWalk(originId=$('walk-from').value, outside=false){
  const origin=walkingData.arrivals[originId];
  removeWalkRoute();
  startDot?.remove();startDot=null;
  if(!origin)return;
  const point=walkingData.nodes[origin.node];
  startDot=L.circleMarker(point,{radius:6,color:'white',weight:2,fillColor:'#205db1',fillOpacity:1})
    .bindTooltip('Start · '+esc(origin.label)).addTo(walkMap);
  if(!routeTree){
    const hasTarget=Boolean($('walk-to').value);
    walkingStatus(hasTarget?'Walking approach unavailable':'Choose a destination',
      hasTarget?'View the building on the campus plan.':'Select a destination to preview the route.');
    return;
  }
  if(!routeTree.cost.has(origin.node)){
    walkingStatus('No connected walking route','Choose another starting place.');return;
  }
  const path=[];
  let node=origin.node;
  while(node!==undefined){path.push(walkingData.nodes[node]);node=routeTree.next.get(node);}
  if(path.length===1){
    walkMap.setView(point,18);walkingStatus('Start and destination coincide','Both places use the same mapped approach.');return;
  }
  routeLine=L.polyline(path,{color:'#176fc2',weight:6,interactive:false}).addTo(walkMap);
  fitRoute('preview-'+originId+'-'+$('walk-to').value);
  walkingStatus(outside?'Route from Main Gate':'Walking route preview',Math.round(routeTree.cost.get(origin.node))+' m · '+guidance(path));
  if(outside)$('fix-quality').textContent='You are outside campus. This route starts just inside Main Gate.';
}
function changeWalkOrigin(){
  sessionNumber++;routeViewKey=null;
  endWatch();startDot?.remove();startDot=null;
  $('fix-quality').textContent='';$('retry-gps').hidden=true;$('standalone-walk').hidden=true;
  if($('walk-from').value)previewWalk();
  else trackPosition();
}
function selectWalkTarget(){
  const id=$('walk-to').value, place=walkingPlaces.find(p=>p.id===id);
  const arrival=walkingData.arrivals[id];
  if(destinationDot)destinationDot.remove();
  $('approach-note').textContent=place?(arrival?'Mapped approach: '+arrival.label:'No mapped pedestrian approach for this destination.'):'';
  routeViewKey=null;
  routeTree=arrival?shortestPaths(arrival.node):null;
  if(arrival)destinationDot=L.marker(walkingData.nodes[arrival.node],{icon:L.divIcon({className:'walk-target',iconSize:[15,15]}),title:arrival.label}).bindTooltip(esc(arrival.label)).addTo(walkMap);
  if($('walk-from').value){previewWalk();return;}
  if(arrival&&!fix)walkMap.setView(walkingData.nodes[arrival.node],17,{animate:false});
  if(!fix&&place&&!arrival)walkingStatus('Campus route unavailable','No confirmed walking approach for this destination.');
  updateWalk();
}
function gpsFailure(message,temporary=false){
  clearLivePosition();
  $('fix-quality').textContent='';
  const embedded=window.self!==window.top;
  $('standalone-walk').hidden=temporary||!embedded;
  const help=embedded?'Open the campus map in your browser and allow location, or choose a starting place above.':'In Chrome, open site settings, set Location to Allow, then retry. Or choose a campus place under Start from.';
  walkingStatus(message,temporary?'Listening for the next GPS update. You can also choose a starting place.':help);
  $('retry-gps').hidden=false;
  if(!temporary && walkingData.arrivals[$('walk-to').value]){
    $('walk-from').value='main-gate';
    previewWalk();
    $('fix-quality').textContent=message+'. Showing the route from Main Gate. Enable location and retry for live guidance.';
  }
}
function trackPosition(){
  $('walk-from').value='';
  startDot?.remove();startDot=null;
  routeViewKey=null;
  endWatch();
  const policy=document.permissionsPolicy||document.featurePolicy;
  if(policy?.allowsFeature && !policy.allowsFeature('geolocation')){
    gpsFailure('Live location is blocked in this view');
    $('retry-gps').hidden=true;return;
  }
  if(!navigator.geolocation||!window.isSecureContext){
    walkingStatus('Location is unavailable','Use an HTTPS browser with location services enabled.');return;
  }
  const generation=++sessionNumber;
  follow=true;
  $('retry-gps').hidden=true;$('fix-quality').textContent='';
  walkingStatus('Finding your location…','Allow location access on this device.');
  watchId=navigator.geolocation.watchPosition(position=>{
    if(generation!==sessionNumber||!walkMap)return;
    const {latitude,longitude,accuracy}=position.coords;
    if(![latitude,longitude,accuracy].every(Number.isFinite)||accuracy<=0||Date.now()-position.timestamp>20000){
      gpsFailure('Waiting for a fresh GPS fix',true);return;
    }
    clearTimeout(staleTimer);
    staleTimer=setTimeout(()=>gpsFailure('Location signal lost',true),Math.max(1,30000-(Date.now()-position.timestamp)));
    const point=[latitude,longitude];
    fix={point,accuracy};
    $('retry-gps').hidden=true;
    $('fix-quality').textContent='Live GPS · accuracy ±'+Math.ceil(accuracy)+' m';
    if(isInside(point,walkingData.boundary)){
      if(!liveDot){
        accuracyCircle=L.circle(point,{radius:accuracy,stroke:false,fillColor:'#388ddd',fillOpacity:.16}).addTo(walkMap);
        liveDot=L.marker(point,{title:'Your current location',zIndexOffset:1000,icon:L.divIcon({className:'walk-dot',iconSize:[20,20]})}).addTo(walkMap);
      }else{
        liveDot.setLatLng(point);accuracyCircle.setLatLng(point).setRadius(accuracy);
      }
      if(follow)walkMap.setView(point,Math.max(walkMap.getZoom(),17),{animate:false});
      $('recenter').hidden=follow;
    }else{
      liveDot?.remove();accuracyCircle?.remove();liveDot=null;accuracyCircle=null;$('recenter').hidden=true;
    }
    updateWalk();
  },error=>{
    if(generation!==sessionNumber)return;
    const denied=error.code===1;
    if(denied)endWatch();
    gpsFailure(denied?'Location permission is off':error.code===3?'GPS is taking longer than expected':'Location signal unavailable',!denied);
  },{enableHighAccuracy:true,maximumAge:0,timeout:15000});
}
async function openNavigation(id){
  const dialog=$('navigation');
  if(dialog.open){
    if(dialog.classList.contains('main-route')){
      if(id){$('walk-to').value=id;selectWalkTarget();}
      return;
    }
    return;
  }
  dialog.showModal();
  const attempt=++sessionNumber;
  $('walk-from').disabled=true;$('standalone-walk').hidden=true;
  $('approach-note').textContent='';$('walk-to').disabled=true;$('retry-gps').hidden=true;$('recenter').hidden=true;$('fix-quality').textContent='';
  walkingStatus('Loading the campus walking map…');
  try{
    walkingRequest??=fetch('data/walking.json').then(r=>{if(!r.ok)throw Error();return r.json();}).catch(error=>{walkingRequest=null;throw error;});
    walkingData=await walkingRequest;
    if(attempt!==sessionNumber||!dialog.open)return;
    walkingPlaces=[...data.places,...(walkingData.extraPlaces||[]).filter(p=>!data.places.some(q=>q.id===p.id))];
    const supported=document.createElement('optgroup'),other=document.createElement('optgroup');
    supported.label='Campus walking routes';other.label='Other campus places';
    for(const place of walkingPlaces){
      const group=walkingData.arrivals[place.id]?supported:other;
      group.append(new Option(place.name,place.id));
    }
    $('walk-to').replaceChildren(new Option('Choose a place',''),supported,other);
    $('walk-to').value=id;$('walk-to').disabled=false;
    $('walk-from').replaceChildren(new Option('My live location',''),...walkingPlaces.filter(p=>walkingData.arrivals[p.id]).map(p=>new Option(p.name,p.id)));
    $('walk-from').disabled=false;$('walk-from').value='';
    const extent=L.latLngBounds(walkingData.boundary);
    walkMap=L.map('walk-map',{maxBounds:extent.pad(.06),maxBoundsViscosity:1,maxZoom:20,zoomSnap:0.25,attributionControl:true,scrollWheelZoom:true});
    walkMap.attributionControl.setPrefix(false);
    walkMap.attributionControl.addAttribution('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>');
    walkMap.fitBounds(extent,{padding:[8,8]});walkMap.setMinZoom(walkMap.getZoom());
    L.polygon(walkingData.boundary,{color:'#788b69',weight:1.5,fillColor:'#dce7cd',fillOpacity:.9,interactive:false}).addTo(walkMap);
    for(const building of walkingData.buildings||[])L.polygon(building.points,{color:'#aaa993',weight:1,fillColor:'#c9c7af',fillOpacity:1,interactive:false}).addTo(walkMap);
    L.polyline(walkingData.edges.map(([a,b])=>[walkingData.nodes[a],walkingData.nodes[b]]),{color:'#fffdf6',weight:4,interactive:false}).addTo(walkMap);
    walkMap.on('dragstart',()=>{follow=false;$('recenter').hidden=!liveDot;});
    for(const [id,arrival] of Object.entries(walkingData.arrivals)){
      const place=walkingPlaces.find(p=>p.id===id);
      L.circleMarker(walkingData.nodes[arrival.node],{radius:3,color:'#48684d',weight:1,fillOpacity:1})
        .bindTooltip(esc(place?.name||arrival.label),{direction:'top'}).addTo(walkMap);
    }
    selectWalkTarget();trackPosition();
  }catch{
    if(attempt!==sessionNumber)return;
    walkingStatus('The walking map could not load','Close this view and try again.');
  }
}
$('navigation').addEventListener('close',closeWalking);
$('end-walk').onclick=()=>$('navigation').close();
$('view-route').onclick=()=>{
  if(!routeLine||!walkMap)return;
  const dialog=$('navigation');
  dockingRoute=true;
  dialog.close();
  document.querySelector('.map-frame').append(dialog);
  dialog.classList.add('main-route');
  dialog.show();
  walkMap.invalidateSize({animate:false});
  routeViewKey=null;
  fitRoute('main-'+$('walk-to').value);
};
$('walk-to').onchange=selectWalkTarget;
$('walk-from').onchange=changeWalkOrigin;
$('recenter').onclick=()=>{follow=true;if(fix)walkMap.panTo(fix.point);$('recenter').hidden=true;};
$('retry-gps').onclick=trackPosition;
window.addEventListener('pagehide',()=>{if($('navigation').open){closeWalking();$('navigation').close();}});
