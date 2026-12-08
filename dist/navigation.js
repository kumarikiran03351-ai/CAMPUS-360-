'use strict';
let walkingData, walkingRequest, walkMap, liveDot, accuracyCircle, destinationDot, routeLine;
let dockingRoute=false, routeResizeObserver;
const nearbyMarkers=new Map();
let sessionNumber=0, watchId=null, staleTimer=null, follow=true, fix=null;
let walkingPlaces=[], routeTree=null, startDot=null, routeViewKey=null;

// Register route geometry to the same university plan used by the home map.
// Exact network nodes use the plate registration; points along edges interpolate.
function planPoint(value){
  const p=Array.isArray(value)?value:[value.lat,value.lng];
  let closest=null;
  for(const [a,b] of walkingData.edges){
    const na=walkingData.nodes[a],nb=walkingData.nodes[b];
    if(p[0]===na[0]&&p[1]===na[1])return xy(walkingData.planNodes[a]);
    if(p[0]===nb[0]&&p[1]===nb[1])return xy(walkingData.planNodes[b]);
    const q=closestPoint(p,na,nb),gap=meters(p,q);
    if(!closest||gap<closest.gap)closest={a,b,q,gap};
  }
  const {a,b,q}=closest;
  const na=walkingData.nodes[a],nb=walkingData.nodes[b],pa=walkingData.planNodes[a],pb=walkingData.planNodes[b];
  const fraction=meters(na,q)/(meters(na,nb)||1);
  return xy([pa[0]+fraction*(pb[0]-pa[0]),pa[1]+fraction*(pb[1]-pa[1])]);
}
function planRoute(points,options){
  return L.polyline(points.map(planPoint),options);
}
function routeZoom(){return Math.min(walkMap.getMinZoom()+2,walkMap.getMaxZoom());}
function showNearbyNames(){
  if(!walkMap)return;
  const occupied=[];
  const placeById=new Map(data.places.map(place=>[place.id,place]));
  for(const [id,marker] of nearbyMarkers){
    const place=placeById.get(id);
    const visible=id===$('walk-to').value || walkMap.getZoom()>=walkMap.getMinZoom()+(place?.minZoomOffset||0)-.01;
    if(visible&&!walkMap.hasLayer(marker))marker.addTo(walkMap);
    else if(!visible&&walkMap.hasLayer(marker))marker.remove();
  }
  const viewport=walkMap.getContainer().getBoundingClientRect();
  const intersects=(a,b)=>a.left<b.right+5&&a.right>b.left-5&&a.top<b.bottom+5&&a.bottom>b.top-5;
  if(destinationDot?.getTooltip()?.isOpen()){
    const box=destinationDot.getTooltip().getElement()?.getBoundingClientRect();
    if(box)occupied.push(box);
  }
  const center=walkMap.getSize().divideBy(2);
  const markers=[...nearbyMarkers.entries()].filter(([,marker])=>walkMap.hasLayer(marker)).map(([id,marker])=>({
    id,marker,point:walkMap.latLngToContainerPoint(marker.getLatLng())
  })).sort((a,b)=>a.point.distanceTo(center)-b.point.distanceTo(center));
  for(const {marker} of markers)marker.closeTooltip();
  for(const {id,marker,point} of markers){
    if(id===$('walk-to').value&&destinationDot)continue;
    if(point.x<12||point.y<12||point.x>viewport.width-12||point.y>viewport.height-12)continue;
    for(const direction of ['right','left','top','bottom']){
      marker.getTooltip().options.direction=direction;
      marker.openTooltip();
      const box=marker.getTooltip().getElement().getBoundingClientRect();
      const fits=box.left>=viewport.left+8&&box.right<=viewport.right-8&&box.top>=viewport.top+8&&box.bottom<=viewport.bottom-8;
      if(fits&&!occupied.some(other=>intersects(box,other))){occupied.push(box);break;}
      marker.closeTooltip();
    }
  }
}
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
  routeResizeObserver?.disconnect();
  if(walkMap)walkMap.remove();
  nearbyMarkers.clear();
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
    walkMap.fitBounds(routeLine.getBounds(),{padding:[28,28],maxZoom:routeZoom(),animate:false});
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
  routeLine=planRoute(path,{color:'#176fc2',opacity:.95,weight:6,interactive:false}).addTo(walkMap);
  fitRoute('live-'+$('walk-to').value);
  walkingStatus(guidance(path),Math.round(length)+' m along the path · '+arrival.label);
}
function previewWalk(originId=$('walk-from').value, outside=false){
  const origin=walkingData.arrivals[originId];
  removeWalkRoute();
  startDot?.remove();startDot=null;
  if(!origin)return;
  const point=walkingData.nodes[origin.node];
  startDot=L.circleMarker(planPoint(point),{radius:6,color:'white',weight:2,fillColor:'#205db1',fillOpacity:1})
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
    walkMap.setView(planPoint(point),routeZoom());walkingStatus('Start and destination coincide','Both places use the same mapped approach.');return;
  }
  routeLine=planRoute(path,{color:'#176fc2',weight:6,interactive:false}).addTo(walkMap);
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
  destinationDot=null;
  $('approach-note').textContent=place?(arrival?'Mapped approach: '+arrival.label:'No mapped pedestrian approach for this destination.'):'';
  routeViewKey=null;
  routeTree=arrival?shortestPaths(arrival.node):null;
  if(arrival)destinationDot=L.marker(planPoint(walkingData.nodes[arrival.node]),{icon:L.divIcon({className:'walk-target',iconSize:[15,15]}),title:arrival.label}).bindTooltip(esc(place?.name||arrival.label),{permanent:true,direction:'top'}).addTo(walkMap);
  showNearbyNames();
  if($('walk-from').value){previewWalk();return;}
  if(arrival&&!fix)walkMap.setView(planPoint(walkingData.nodes[arrival.node]),routeZoom(),{animate:false});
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
        accuracyCircle=L.circleMarker(planPoint(point),{radius:14,stroke:false,fillColor:'#388ddd',fillOpacity:.16}).addTo(walkMap);
        liveDot=L.marker(planPoint(point),{title:'Your current location',zIndexOffset:1000,icon:L.divIcon({className:'walk-dot',iconSize:[20,20]})}).addTo(walkMap);
      }else{
        liveDot.setLatLng(planPoint(point));accuracyCircle.setLatLng(planPoint(point));
      }
      if(follow)walkMap.setView(planPoint(point),Math.max(walkMap.getZoom(),routeZoom()),{animate:false});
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
    const extent=L.latLngBounds([0,0],[data.height,data.width]);
    walkMap=L.map('walk-map',{crs:L.CRS.Simple,maxBounds:extent.pad(.06),maxBoundsViscosity:1,zoomSnap:0,zoomDelta:.5,zoomAnimation:false,attributionControl:true});
    walkMap.attributionControl.setPrefix(false);
    walkMap.attributionControl.addAttribution('CSJMU campus plan · Routes © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>');
    L.imageOverlay('assets/site-plan.webp',extent,{alt:'Official CSJMU campus site plan'}).addTo(walkMap);
    walkMap.fitBounds(extent,{padding:[8,8]});
    walkMap.setMinZoom(walkMap.getZoom());walkMap.setMaxZoom(walkMap.getZoom()+4);
    for(const road of data.editorRoads||[]){
      L.polyline(road.plan.map(xy),{color:'#83947c',weight:5,interactive:false}).addTo(walkMap);
      L.polyline(road.plan.map(xy),{color:'#faf9e9',weight:3,interactive:false}).addTo(walkMap);
    }
    for(const link of data.walkingLinks||[]){
      L.polyline(link.plan.map(xy),{color:'#168d61',weight:4,dashArray:'7 5',interactive:false}).addTo(walkMap);
    }
    for(const closed of data.closedRoads||[]){
      L.polyline(closed.plan.map(xy),{color:'#d92e36',weight:6,lineCap:'round',interactive:false}).addTo(walkMap);
    }
    for(const place of data.places){
      const marker=L.circleMarker(xy([place.x,place.y]),{radius:4,color:'#fff',weight:1,fillColor:'#356449',fillOpacity:1})
        .bindTooltip(esc(shortNames[place.id]||place.name),{permanent:true,direction:'right',className:'place-label nearby-label',opacity:1})
        .on('click',()=>{$('walk-to').value=place.id;selectWalkTarget();});
      if(!place.minZoomOffset)marker.addTo(walkMap);
      nearbyMarkers.set(place.id,marker);
    }
    walkMap.on('zoomend moveend resize',showNearbyNames);
    walkMap.on('dragstart',()=>{follow=false;$('recenter').hidden=!liveDot;});
    routeResizeObserver=new ResizeObserver(()=>{
      if(!walkMap)return;
      walkMap.invalidateSize({animate:false,pan:false});
      const size=walkMap.getSize();
      walkMap.setMinZoom(Math.log2(Math.min(size.x/data.width,size.y/data.height)));
      if(routeLine)walkMap.fitBounds(routeLine.getBounds(),{padding:[35,35],maxZoom:routeZoom(),animate:false});
      showNearbyNames();
    });
    routeResizeObserver.observe($('walk-map'));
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
$('recenter').onclick=()=>{follow=true;if(fix)walkMap.panTo(planPoint(fix.point));$('recenter').hidden=true;};
$('retry-gps').onclick=trackPosition;
window.addEventListener('pagehide',()=>{if($('navigation').open){closeWalking();$('navigation').close();}});
