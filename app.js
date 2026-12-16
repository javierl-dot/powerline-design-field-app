'use strict';
/* Powerline Design Field App — standalone code.
   Data lives on this device (IndexedDB + localStorage). It does not sync
   with any hosted copy. No external libraries; ZIP/KML/map are built here. */

const ASSEMBLIES = ['Single-phase tangent','Three-phase tangent','Double dead-end','Single dead-end','Crossarm','Guy wire / anchor','Corner / angle','Riser','Single-phase tap junction','Two-phase tap junction','Three-phase tap junction','Butt plate','Ground rod'];
const EQUIPMENT = ['Transformer','Recloser','Capacitor bank','Fuse cutout','Streetlight','Switch','Lightning arrester','Voltage regulator','Trip saver','Step-down transformer','GOABS','ABS','Router'];
const COMM_ATTACHMENTS = ['Fiber optic','Coaxial / cable TV','Telephone / copper','Wireless antenna','Small cell','Comm riser / conduit','Lashed cable','Comm guy / messenger'];
const DEFECTS = ['Woodpecker damage','Rot / decay','Cracked or broken insulator','Leaking transformer','Vegetation encroachment','Split / cracked pole top','Leaning pole','Damaged crossarm','Broken guy wire','Damaged anchor','Corrosion / rust','Burn marks','Missing pole tag','None observed'];
const UTILITIES = ['Primary electric','Secondary electric','Fiber / telecom','Cable TV','Gas','Water','Sewer','Storm drain'];
const PAINT_CONDITIONS = ['Paint & flags clear','Paint faded','Flags only — no paint','Paint only — no flags','Partially missing','No marks found','Discrepancy — see notes'];
const CONDITIONS = ['Not checked','Good','Fair','Poor','Critical'];
const POLE_STATUSES = ['In progress','Complete'];
const LOCATE_STATUSES = ['Marked','Clear','Incomplete'];
const TRANSFORMER_TYPES = ['Single-phase transformer','Two-phase transformer','Three-phase transformer'];
const ESRI_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_ATTRIBUTION = 'Imagery © Esri, Maxar, Earthstar Geographics';

const POLE_CSV_COLUMNS = ['Pole Number','Job Number','Pole Size','Pole Class','Pole Year','Latitude','Longitude','Condition','Assemblies','Equipment','Service Attachments','Guys (Qty)','Guy Wire Size','Guy Lead Length','Anchors (Qty)','Transformer Type','Transformer Size (kVA)','Transformer Details','Communication Attachments','Communication Contacts (Qty)','Communication Notes','Defects','Defect Notes','Notes','Status','Photo Files','Last Updated'];
const LOCATE_CSV_COLUMNS = ['Ticket / Locate ID','Location Description','Latitude','Longitude','Utilities Marked','Paint / Flag Condition','Status','Notes','Photo Files','Last Updated'];

/* ---------- pure helpers (unit-tested in Node) ---------- */
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function xmlEsc(s){return String(s==null?'':s).replace(/[<>&'"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&apos;','"':'&quot;'}[c]));}
function sanitizeId(s){return String(s||'').trim().replace(/[^A-Za-z0-9_-]+/g,'');}
function pad2(n){return String(n).padStart(2,'0');}
function polePhotoName(poleNumber,seq){return sanitizeId(poleNumber)+'_'+pad2(seq)+'.jpg';}
function locatePhotoName(locateId,seq){return sanitizeId(locateId)+'_UG_'+pad2(seq)+'.jpg';}
/* Rename a pole's photos in added order after a pole-number edit. */
function renamedPolePhotos(photos,newPoleNumber){
  return photos.slice().sort((a,b)=>(a.created||0)-(b.created||0))
    .map((p,i)=>Object.assign({},p,{name:polePhotoName(newPoleNumber,i+1)}));
}
function guyWireExport(v){
  const s=String(v==null?'':v).trim();
  return /^\d+\s*\/\s*\d+$/.test(s) ? s.replace(/\s+/g,'')+'"' : s;
}
function csvCell(v){
  const s=String(v==null?'':v);
  return /[",\n\r]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s;
}
function csvRow(vals){return vals.map(csvCell).join(',');}
function joinList(a){return (a||[]).join('; ');}
function polesCsv(poles,photosByPole){
  const lines=[csvRow(POLE_CSV_COLUMNS)];
  for(const p of poles){
    const photos=(photosByPole&&photosByPole[p.id])||[];
    lines.push(csvRow([p.poleNumber,p.jobNumber,p.poleSize,p.poleClass,p.poleYear,
      p.latitude,p.longitude,p.condition,joinList(p.assemblies),joinList(p.equipment),
      p.serviceAttachments,p.guyQty,guyWireExport(p.guyWireSize),p.guyLeadLength,p.anchorQty,
      p.transformerType,p.transformerSize,p.transformerDetails,joinList(p.commAttachments),
      p.commContacts,p.commNotes,joinList(p.defects),p.defectNotes,p.notes,p.status,
      photos.map(x=>x.name).join('; '),p.updatedAt]));
  }
  return lines.join('\r\n')+'\r\n';
}
function locatesCsv(locates,photosByLocate){
  const lines=[csvRow(LOCATE_CSV_COLUMNS)];
  for(const l of locates){
    const photos=(photosByLocate&&photosByLocate[l.id])||[];
    lines.push(csvRow([l.locateId,l.locationDescription,l.latitude,l.longitude,
      joinList(l.utilities),l.paintCondition,l.status,l.notes,
      photos.map(x=>x.name).join('; '),l.updatedAt]));
  }
  return lines.join('\r\n')+'\r\n';
}
function hasGps(r){return r&&r.latitude!==''&&r.latitude!=null&&r.longitude!==''&&r.longitude!=null&&isFinite(+r.latitude)&&isFinite(+r.longitude);}
function median(a){const s=a.slice().sort((x,y)=>x-y);return s.length?s[Math.floor(s.length/2)]:0;}
/* Far-off = > ~2 km from the median pin (and group has 3+ pins). */
function farOffIds(records){
  const pts=records.filter(hasGps);const out=new Set();
  if(pts.length<3)return out;
  const mLat=median(pts.map(p=>+p.latitude)),mLon=median(pts.map(p=>+p.longitude));
  for(const p of pts){
    const dLat=(+p.latitude-mLat)*111320,dLon=(+p.longitude-mLon)*111320*Math.cos(mLat*Math.PI/180);
    if(Math.hypot(dLat,dLon)>2000)out.add(p.id);
  }
  return out;
}
function poleDetailsText(p,photoNames){
  const rows=[['Job Number',p.jobNumber],['Pole Size',p.poleSize],['Pole Class',p.poleClass],
    ['Pole Year',p.poleYear],['Latitude',p.latitude],['Longitude',p.longitude],
    ['Condition',p.condition],['Assemblies',joinList(p.assemblies)],['Equipment',joinList(p.equipment)],
    ['Service Attachments',p.serviceAttachments],['Guys (Qty)',p.guyQty],
    ['Guy Wire Size',guyWireExport(p.guyWireSize)],['Guy Lead Length',p.guyLeadLength],
    ['Anchors (Qty)',p.anchorQty],['Transformer Type',p.transformerType],
    ['Transformer Size (kVA)',p.transformerSize],['Transformer Details',p.transformerDetails],
    ['Communication Attachments',joinList(p.commAttachments)],
    ['Communication contacts',p.commContacts],['Communication Notes',p.commNotes],
    ['Defects',joinList(p.defects)],['Defect Notes',p.defectNotes],['Notes',p.notes],['Status',p.status]];
  return rows.filter(r=>r[1]!==''&&r[1]!=null);
}
function buildKml(poles,locates,photoPathByPole){
  const far=farOffIds(poles);
  let s='<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>\n';
  s+='<name>Powerline Design Field App poles</name>\n';
  s+='<Style id="polePin"><IconStyle><color>ff00d4ff</color><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/ylw-blank.png</href></Icon></IconStyle></Style>\n';
  s+='<Style id="checkPin"><IconStyle><color>ff0000ff</color><scale>1.3</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/red-blank.png</href></Icon></IconStyle></Style>\n';
  s+='<Style id="locatePin"><IconStyle><color>ff00c853</color><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/paddle/grn-blank.png</href></Icon></IconStyle></Style>\n';
  for(const p of poles.filter(hasGps)){
    const check=far.has(p.id);
    const photos=(photoPathByPole&&photoPathByPole[p.id])||[];
    let desc=poleDetailsText(p).map(r=>'<b>'+xmlEsc(r[0])+':</b> '+xmlEsc(r[1])).join('<br/>');
    for(const ph of photos)desc+='<br/><img src="'+xmlEsc(ph)+'" width="480"/>';
    s+='<Placemark><name>'+xmlEsc(p.poleNumber)+(check?' — CHECK PIN':'')+'</name>'
      +'<styleUrl>#'+(check?'checkPin':'polePin')+'</styleUrl>'
      +'<description><![CDATA['+desc+']]></description>'
      +'<Point><coordinates>'+(+p.longitude)+','+(+p.latitude)+',0</coordinates></Point></Placemark>\n';
  }
  for(const l of (locates||[]).filter(hasGps)){
    const desc=[['Location',l.locationDescription],['Utilities Marked',joinList(l.utilities)],
      ['Paint / Flag Condition',l.paintCondition],['Status',l.status],['Notes',l.notes]]
      .filter(r=>r[1]).map(r=>'<b>'+xmlEsc(r[0])+':</b> '+xmlEsc(r[1])).join('<br/>');
    s+='<Placemark><name>'+xmlEsc(l.locateId)+'</name><styleUrl>#locatePin</styleUrl>'
      +'<description><![CDATA['+desc+']]></description>'
      +'<Point><coordinates>'+(+l.longitude)+','+(+l.latitude)+',0</coordinates></Point></Placemark>\n';
  }
  return s+'</Document></kml>\n';
}
/* Self-contained pole-map.html: satellite tiles online, plain plotted fallback offline. */
function buildPoleMapHtml(poles,locates){
  const far=farOffIds(poles);
  const data={
    poles:poles.map(p=>({label:String(p.poleNumber||''),lat:hasGps(p)?+p.latitude:null,lon:hasGps(p)?+p.longitude:null,check:far.has(p.id),job:p.jobNumber||''})),
    locates:(locates||[]).map(l=>({label:String(l.locateId||''),lat:hasGps(l)?+l.latitude:null,lon:hasGps(l)?+l.longitude:null}))
  };
  const json=JSON.stringify(data).replace(/</g,'\\u003c');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
  +'<meta name="viewport" content="width=device-width,initial-scale=1"><title>Pole Map</title>'
  +'<style>body{font-family:-apple-system,Roboto,Arial,sans-serif;margin:14px;color:#111}h1{font-size:26px}'
  +'button{font:inherit;font-weight:800;border:3px solid #111;border-radius:12px;padding:12px 18px;min-height:54px;background:#ffd400}'
  +'#map{position:relative;height:70vh;border:3px solid #111;border-radius:14px;overflow:hidden;background:#e8e4d8;margin:12px 0}'
  +'#map img.tile{position:absolute;width:256px;height:256px}.pin{position:absolute;transform:translate(-50%,-100%);background:#ffd400;border:2px solid #111;border-radius:999px;padding:2px 8px;font-weight:900;font-size:14px;white-space:nowrap;z-index:3}'
  +'.pin.check{background:#c40000;color:#fff}.pin.locate{background:#37c978}.attrib{position:absolute;right:4px;bottom:4px;background:rgba(255,255,255,.9);font-size:11px;padding:2px 6px;z-index:4}'
  +'</style></head><body><h1>Pole Map</h1>'
  +'<p>Satellite imagery needs internet. With no signal, use Plain — pins and the list still work offline.</p>'
  +'<button id="toggle" type="button">Plain</button><div id="map"></div><div id="list"></div>'
  +'<script>var DATA='+json+';var mode="satellite";'
  +'function pts(){return DATA.poles.filter(function(p){return p.lat!==null}).concat(DATA.locates.filter(function(p){return p.lat!==null}))}'
  +'function merc(lat,lon,z){var s=256*Math.pow(2,z);var x=(lon+180)/360*s;var sl=Math.sin(lat*Math.PI/180);var y=(0.5-Math.log((1+sl)/(1-sl))/(4*Math.PI))*s;return[x,y]}'
  +'function render(){var map=document.getElementById("map");map.innerHTML="";var all=pts();'
  +'document.getElementById("toggle").textContent=mode==="satellite"?"Plain":"Satellite";'
  +'if(!all.length){map.innerHTML="<p style=\\"padding:16px\\">No GPS pins.</p>";list();return}'
  +'var W=map.clientWidth||800,H=map.clientHeight||500,z=18;'
  +'while(z>3){var xs=all.map(function(p){return merc(p.lat,p.lon,z)[0]}),ys=all.map(function(p){return merc(p.lat,p.lon,z)[1]});'
  +'if(Math.max.apply(null,xs)-Math.min.apply(null,xs)<W-90&&Math.max.apply(null,ys)-Math.min.apply(null,ys)<H-90)break;z--}'
  +'var cx=all.reduce(function(a,p){return a+merc(p.lat,p.lon,z)[0]},0)/all.length,cy=all.reduce(function(a,p){return a+merc(p.lat,p.lon,z)[1]},0)/all.length;'
  +'var ox=W/2-cx,oy=H/2-cy;'
  +'if(mode==="satellite"){var x0=Math.floor((cx-W/2)/256),x1=Math.floor((cx+W/2)/256),y0=Math.floor((cy-H/2)/256),y1=Math.floor((cy+H/2)/256),loaded=0,failed=0,total=0;'
  +'for(var tx=x0;tx<=x1;tx++)for(var ty=y0;ty<=y1;ty++){total++;var img=document.createElement("img");img.className="tile";'
  +'img.style.left=(tx*256+ox)+"px";img.style.top=(ty*256+oy)+"px";'
  +'img.onload=function(){loaded++};img.onerror=function(){failed++;if(failed>=total&&!loaded){mode="plain";render()}};'
  +'img.src="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/"+z+"/"+ty+"/"+tx;map.appendChild(img)}'
  +'var at=document.createElement("div");at.className="attrib";at.textContent="'+ESRI_ATTRIBUTION+'";map.appendChild(at)}'
  +'else{var svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("width",W);svg.setAttribute("height",H);svg.style.position="absolute";'
  +'var line=DATA.poles.filter(function(p){return p.lat!==null}).map(function(p){var m=merc(p.lat,p.lon,z);return (m[0]+ox)+","+(m[1]+oy)}).join(" ");'
  +'if(line){var pl=document.createElementNS("http://www.w3.org/2000/svg","polyline");pl.setAttribute("points",line);pl.setAttribute("fill","none");pl.setAttribute("stroke","#111");pl.setAttribute("stroke-width","3");svg.appendChild(pl)}'
  +'map.appendChild(svg)}'
  +'DATA.poles.forEach(function(p){if(p.lat===null)return;var m=merc(p.lat,p.lon,z);var d=document.createElement("div");'
  +'d.className="pin"+(p.check?" check":"");d.style.left=(m[0]+ox)+"px";d.style.top=(m[1]+oy)+"px";'
  +'d.textContent=p.label+(p.check?" — CHECK PIN":"");map.appendChild(d)});'
  +'DATA.locates.forEach(function(p){if(p.lat===null)return;var m=merc(p.lat,p.lon,z);var d=document.createElement("div");'
  +'d.className="pin locate";d.style.left=(m[0]+ox)+"px";d.style.top=(m[1]+oy)+"px";d.textContent=p.label;map.appendChild(d)});'
  +'list()}'
  +'function list(){var h="<h2>Poles</h2><ol>";DATA.poles.forEach(function(p){h+="<li>"+p.label+(p.lat===null?" — no GPS (missing)":" — "+p.lat+", "+p.lon)+(p.check?" — CHECK PIN":"")+"</li>"});'
  +'h+="</ol>";if(DATA.locates.length){h+="<h2>Locates</h2><ol>";DATA.locates.forEach(function(p){h+="<li>"+p.label+(p.lat===null?" — no GPS":" — "+p.lat+", "+p.lon)+"</li>"});h+="</ol>"}'
  +'document.getElementById("list").innerHTML=h}'
  +'document.getElementById("toggle").onclick=function(){mode=mode==="satellite"?"plain":"satellite";render()};'
  +'window.onresize=render;render();<\/script></body></html>';
}
/* ZIP writer: store method (no compression), CRC32. entries: [{name,data:Uint8Array}] */
const CRC_TABLE=(()=>{const t=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;}return t;})();
function crc32(bytes){let c=0xFFFFFFFF;for(let i=0;i<bytes.length;i++)c=CRC_TABLE[(c^bytes[i])&0xFF]^(c>>>8);return (c^0xFFFFFFFF)>>>0;}
function zipStore(entries){
  const enc=new TextEncoder();const chunks=[];const central=[];let offset=0;
  const u16=v=>[v&255,(v>>8)&255],u32=v=>[v&255,(v>>8)&255,(v>>16)&255,(v>>24)&255];
  for(const e of entries){
    const name=enc.encode(e.name),data=e.data,crc=crc32(data);
    const local=new Uint8Array([].concat(u32(0x04034b50),u16(20),u16(0x0800),u16(0),u16(0),u16(0x21),
      u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0)));
    chunks.push(local,name,data);
    central.push(new Uint8Array([].concat(u32(0x02014b50),u16(20),u16(20),u16(0x0800),u16(0),u16(0),u16(0x21),
      u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(offset))),name);
    offset+=local.length+name.length+data.length;
  }
  let centralSize=0;for(const c of central)centralSize+=c.length;
  const end=new Uint8Array([].concat(u32(0x06054b50),u16(0),u16(0),u16(entries.length),u16(entries.length),
    u32(centralSize),u32(offset),u16(0)));
  const all=chunks.concat(central,[end]);
  const total=all.reduce((a,c)=>a+c.length,0);const out=new Uint8Array(total);let pos=0;
  for(const c of all){out.set(c,pos);pos+=c.length;}
  return out;
}
function exportZipName(scope,dateStr){
  const d=dateStr||new Date().toISOString().slice(0,10);
  if(scope&&scope.type==='job')return 'field-inspection-job-'+sanitizeId(scope.job)+'-'+d+'.zip';
  if(scope&&scope.type==='nojob')return 'field-inspection-no-job-'+d+'.zip';
  return 'field-inspection-'+d+'.zip';
}
if(typeof module!=='undefined'&&module.exports){
  module.exports={ASSEMBLIES,EQUIPMENT,COMM_ATTACHMENTS,DEFECTS,UTILITIES,PAINT_CONDITIONS,
    POLE_CSV_COLUMNS,LOCATE_CSV_COLUMNS,polePhotoName,locatePhotoName,renamedPolePhotos,
    guyWireExport,polesCsv,locatesCsv,buildKml,buildPoleMapHtml,crc32,zipStore,exportZipName,farOffIds};
}

/* ---------- browser app ---------- */
if(typeof document!=='undefined'){
const $=sel=>document.querySelector(sel);
const appEl=document.getElementById('app');
let poles=[],locates=[],photos=[]; // photos: metadata+blob
let view={name:'home'};let search='';let showFilter='all';let exportScope='all';
let mapMode='satellite';let lastMap=null;let lastExport=null;
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,9);
const nowIso=()=>new Date().toISOString();
function toast(msg){const t=document.getElementById('toast');t.textContent=msg;t.style.display='block';clearTimeout(t._h);t._h=setTimeout(()=>t.style.display='none',4200);}

/* IndexedDB */
function dbOpen(){return new Promise((res,rej)=>{
  const r=indexedDB.open('powerline-design-field-app',1);
  r.onupgradeneeded=()=>{const db=r.result;
    db.createObjectStore('poles',{keyPath:'id'});
    db.createObjectStore('locates',{keyPath:'id'});
    const ph=db.createObjectStore('photos',{keyPath:'id'});ph.createIndex('owner','ownerId');};
  r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);});}
async function dbAll(store){const db=await dbOpen();return new Promise((res,rej)=>{
  const rq=db.transaction(store).objectStore(store).getAll();
  rq.onsuccess=()=>res(rq.result||[]);rq.onerror=()=>rej(rq.error);});}
async function dbPut(store,val){const db=await dbOpen();return new Promise((res,rej)=>{
  const tx=db.transaction(store,'readwrite');tx.objectStore(store).put(val);
  tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);});}
async function dbDel(store,id){const db=await dbOpen();return new Promise((res,rej)=>{
  const tx=db.transaction(store,'readwrite');tx.objectStore(store).delete(id);
  tx.oncomplete=()=>res();tx.onerror=()=>rej(tx.error);});}
async function loadAll(){
  poles=(await dbAll('poles')).sort((a,b)=>String(a.poleNumber).localeCompare(String(b.poleNumber),undefined,{numeric:true}));
  locates=(await dbAll('locates')).sort((a,b)=>String(a.locateId).localeCompare(String(b.locateId),undefined,{numeric:true}));
  photos=(await dbAll('photos')).sort((a,b)=>(a.created||0)-(b.created||0));
}
const photosFor=(type,id)=>photos.filter(p=>p.ownerType===type&&p.ownerId===id);
const currentJob=()=>localStorage.getItem('currentJobNumber')||'';
function jobsList(){return [...new Set(poles.map(p=>p.jobNumber).filter(Boolean))].sort();}
function scopePoles(scopeVal){
  if(scopeVal==='all')return poles;
  if(scopeVal==='nojob')return poles.filter(p=>!p.jobNumber);
  return poles.filter(p=>p.jobNumber===scopeVal);
}
function scopeObj(scopeVal){
  if(scopeVal==='all')return{type:'all'};
  if(scopeVal==='nojob')return{type:'nojob'};
  return{type:'job',job:scopeVal};
}
function blankPole(){return{id:uid(),poleNumber:'',jobNumber:currentJob(),poleSize:'',poleClass:'',poleYear:'',
  latitude:'',longitude:'',assemblies:[],equipment:[],serviceAttachments:'',transformerType:'',
  transformerSize:'',transformerDetails:'',guyQty:'',guyWireSize:'',guyLeadLength:'',anchorQty:'',
  commAttachments:[],commContacts:'',commNotes:'',defects:[],defectNotes:'',condition:'Not checked',
  status:'In progress',notes:'',updatedAt:nowIso(),_isNew:true};}
function blankLocate(){return{id:uid(),locateId:'',locationDescription:'',latitude:'',longitude:'',
  utilities:[],paintCondition:'Paint & flags clear',status:'Marked',notes:'',updatedAt:nowIso(),_isNew:true};}

function chipsHtml(field,options,selected){
  return '<div class="chips">'+options.map(o=>
    '<button type="button" class="chip" data-chip="'+field+'" data-value="'+esc(o)+'" aria-pressed="'+(selected.includes(o))+'">'+esc(o)+'</button>').join('')+'</div>';
}
function fieldHtml(label,id,value,attrs){
  return '<label for="'+id+'">'+esc(label)+'</label><input id="'+id+'" value="'+esc(value==null?'':value)+'" '+(attrs||'')+'>';
}
function selectHtml(label,id,options,value){
  return '<label for="'+id+'">'+esc(label)+'</label><select id="'+id+'">'+
    options.map(o=>'<option'+(o===value?' selected':'')+'>'+esc(o)+'</option>').join('')+'</select>';
}
function gpsHtml(rec){
  return '<h3>GPS (decimal degrees)</h3><div class="row">'
    +'<div>'+fieldHtml('Latitude','f-latitude',rec.latitude,'inputmode="decimal" placeholder="29.424122"')+'</div>'
    +'<div>'+fieldHtml('Longitude','f-longitude',rec.longitude,'inputmode="decimal" placeholder="-98.493628"')+'</div></div>'
    +'<button type="button" class="btn-yellow btn-block" id="gps-btn">Get GPS / Refresh GPS</button>'
    +'<p class="muted small" id="gps-msg">Auto-capture, or type coordinates by hand.</p>';
}
function photosHtml(type,rec){
  const list=photosFor(type,rec.id);
  return '<h3>Photos ('+list.length+')</h3><div class="row">'
    +'<button type="button" class="btn-yellow" id="take-photo">Take photo</button>'
    +'<button type="button" class="btn-black" id="camera-roll">Camera roll</button></div>'
    +'<input type="file" id="photo-camera" accept="image/*" capture="environment" class="hidden">'
    +'<input type="file" id="photo-roll" accept="image/*" multiple class="hidden">'
    +'<div class="photos">'+list.map(p=>{
        const url=p._url||(p._url=URL.createObjectURL(p.blob));
        return '<div class="photo"><img src="'+url+'" alt="'+esc(p.name)+'"><div class="meta">'+esc(p.name)+'</div>'
          +'<button type="button" class="btn-red" data-del-photo="'+p.id+'">Delete photo</button></div>';}).join('')
    +'</div>';
}
function jobOptions(selected,allLabel){
  let h='<option value="all"'+(selected==='all'?' selected':'')+'>'+allLabel+'</option>';
  for(const j of jobsList())h+='<option value="'+esc(j)+'"'+(selected===j?' selected':'')+'>Job '+esc(j)+'</option>';
  h+='<option value="nojob"'+(selected==='nojob'?' selected':'')+'>No job number</option>';
  return h;
}

function renderHome(){
  view={name:'home'};
  const job=currentJob();
  const shown=scopePoles(showFilter).filter(p=>{
    if(!search)return true;
    const hay=JSON.stringify(p).toLowerCase();return hay.includes(search.toLowerCase());});
  const expPoles=scopePoles(exportScope);
  const mapReady=expPoles.some(hasGps);
  appEl.innerHTML=
  '<header class="top"><h1>Powerline Design Field App</h1><p>Power poles &amp; underground line locates</p></header>'
  +'<section class="card"><h2>Current job number</h2>'
  +(job?'<p><span class="badge">Job '+esc(job)+'</span></p>':'<p class="muted">No job number set. New poles will have no job number.</p>')
  +fieldHtml('Job number','job-input',job,'placeholder="Example JOB-1042" autocomplete="off"')
  +'<div class="row"><button type="button" class="btn-yellow" id="set-job">Set job</button>'
  +(job?'<button type="button" id="clear-job">Clear</button>':'')+'</div>'
  +'<button type="button" class="btn-yellow btn-block" id="new-pole">New Pole</button>'
  +'<button type="button" class="btn-black btn-block" id="new-locate">New Locate</button></section>'

  +'<section class="card"><h2>Poles ('+shown.length+')</h2>'
  +fieldHtml('Search poles','search',search,'placeholder="Pole, job, equipment, defect..."')
  +'<label for="show-filter">Show poles from</label><select id="show-filter">'+jobOptions(showFilter,'All jobs')+'</select>'
  +(shown.length?shown.map(p=>{
      const ph=photosFor('pole',p.id);
      return '<div class="pole-card"><h3>Pole '+esc(p.poleNumber||'(no number)')+'</h3>'
      +(p.jobNumber?'<span class="badge">Job '+esc(p.jobNumber)+'</span>':'')
      +'<span class="badge">'+esc(p.status)+'</span><span class="badge">'+esc(p.condition)+'</span>'
      +'<p class="muted">'+(hasGps(p)?esc(p.latitude)+', '+esc(p.longitude):'No GPS yet')
      +' · '+ph.length+' photo'+(ph.length===1?'':'s')+'</p>'
      +(p.equipment.length?'<p>'+esc(joinList(p.equipment))+'</p>':'')
      +(p.commAttachments.length||p.commContacts?'<p>Comm: '+esc(joinList(p.commAttachments))
        +(p.commContacts?' · '+esc(p.commContacts)+' contacts':'')+'</p>':'')
      +(p.defects.length?'<p>Defects: '+esc(joinList(p.defects))+'</p>':'')
      +'<div class="row"><button type="button" class="btn-yellow" data-open-pole="'+p.id+'">Open pole</button>'
      +'<button type="button" class="btn-red" data-delete-pole="'+p.id+'">Delete pole</button></div></div>';
    }).join(''):'<p class="muted">No poles here yet. Tap New Pole to start.</p>')
  +'</section>'

  +'<section class="card"><h2>Underground locates ('+locates.length+')</h2>'
  +(locates.length?locates.map(l=>{
      const ph=photosFor('locate',l.id);
      return '<div class="pole-card"><h3>'+esc(l.locateId||'(no ticket)')+'</h3>'
      +'<span class="badge">'+esc(l.status)+'</span>'
      +'<p class="muted">'+esc(l.locationDescription||'')+' · '+ph.length+' photos</p>'
      +'<button type="button" class="btn-yellow btn-block" data-open-locate="'+l.id+'">Open locate</button></div>';
    }).join(''):'<p class="muted">No locates yet. Tap New Locate to start.</p>')
  +'</section>'

  +'<section class="card"><h2>Export</h2>'
  +'<label for="export-scope">Export which job?</label><select id="export-scope">'+jobOptions(exportScope,'All jobs')+'</select>'
  +'<p class="muted">'+expPoles.length+' pole(s) in this export.</p>'
  +'<button type="button" class="btn-green btn-block" id="export-btn">Export &amp; email inspection (ZIP)</button>'
  +'<button type="button" class="btn-yellow btn-block" id="map-btn"'+(mapReady?'':' disabled')+'>Build Map / KML</button>'
  +(mapReady?'':'<p class="muted small">Build Map / KML turns on when a pole in this export has GPS.</p>')
  +'<div id="export-result"></div><div id="map-result"></div></section>'
  +'<p class="muted small">Standalone copy: your records and photos stay in this browser on this device. Export often to back them up.</p>';
  window.scrollTo(0,0);
  bindHome();
}
function bindHome(){
  $('#set-job').onclick=()=>{localStorage.setItem('currentJobNumber',$('#job-input').value.trim());toast('Job number set. New poles will use it.');renderHome();};
  const clear=$('#clear-job');if(clear)clear.onclick=()=>{localStorage.removeItem('currentJobNumber');renderHome();};
  $('#new-pole').onclick=()=>renderPoleForm(blankPole());
  $('#new-locate').onclick=()=>renderLocateForm(blankLocate());
  $('#search').oninput=e=>{search=e.target.value;const pos=e.target.selectionStart;renderHome();const s=$('#search');s.focus();s.setSelectionRange(pos,pos);};
  $('#show-filter').onchange=e=>{showFilter=e.target.value;renderHome();};
  $('#export-scope').onchange=e=>{exportScope=e.target.value;renderHome();};
  appEl.querySelectorAll('[data-open-pole]').forEach(b=>b.onclick=()=>{
    const p=poles.find(x=>x.id===b.dataset.openPole);if(p)renderPoleForm(JSON.parse(JSON.stringify(p)));});
  appEl.querySelectorAll('[data-delete-pole]').forEach(b=>b.onclick=()=>confirmDeletePole(b.dataset.deletePole));
  appEl.querySelectorAll('[data-open-locate]').forEach(b=>b.onclick=()=>{
    const l=locates.find(x=>x.id===b.dataset.openLocate);if(l)renderLocateForm(JSON.parse(JSON.stringify(l)));});
  $('#export-btn').onclick=()=>doExport().catch(err=>toast('Export failed: '+err.message));
  const mb=$('#map-btn');if(mb&&!mb.disabled)mb.onclick=()=>doBuildMap().catch(err=>toast('Map failed: '+err.message));
}

function confirmDialog(message,yesLabel){
  return new Promise(resolve=>{
    const overlay=document.createElement('div');
    overlay.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.65);z-index:60;display:flex;align-items:center;justify-content:center;padding:18px';
    overlay.innerHTML='<div class="card" style="max-width:480px;width:100%"><p style="font-size:20px;font-weight:700"></p>'
      +'<button type="button" class="btn-red btn-block" data-yes>'+yesLabel+'</button>'
      +'<button type="button" class="btn-block" data-no>Cancel</button></div>';
    overlay.querySelector('p').textContent=message;
    overlay.querySelector('[data-yes]').onclick=()=>{overlay.remove();resolve(true);};
    overlay.querySelector('[data-no]').onclick=()=>{overlay.remove();resolve(false);};
    document.body.appendChild(overlay);
  });
}
async function confirmDeletePole(id){
  const p=poles.find(x=>x.id===id);if(!p)return;
  const ph=photosFor('pole',id);
  if(!(await confirmDialog('Delete pole '+p.poleNumber+' and its '+ph.length+' photo(s)? This cannot be undone.','Yes, delete')))return;
  for(const photo of ph)await dbDel('photos',photo.id);
  await dbDel('poles',id);await loadAll();toast('Pole deleted.');renderHome();
}

function readChips(rec){
  appEl.querySelectorAll('[data-chip]').forEach(btn=>{
    btn.onclick=()=>{
      const f=btn.dataset.chip,v=btn.dataset.value;
      const arr=rec[f];const i=arr.indexOf(v);
      if(i>=0)arr.splice(i,1);else arr.push(v);
      btn.setAttribute('aria-pressed',String(i<0));
      if(f==='equipment')toggleTransformer(rec);
      autosaveDraft(rec);
    };});
}
function toggleTransformer(rec){
  const sec=document.getElementById('transformer-section');if(!sec)return;
  sec.classList.toggle('hidden',!(rec.equipment.includes('Transformer')||rec.equipment.includes('Step-down transformer')));
}
function autosaveDraft(rec){
  try{localStorage.setItem('draft-'+(view.name),JSON.stringify(rec));}catch(e){}
}
function bindGps(){
  const btn=document.getElementById('gps-btn');if(!btn)return;
  btn.onclick=()=>{
    const msg=document.getElementById('gps-msg');
    if(!navigator.geolocation){msg.textContent='GPS is not available here. Type coordinates by hand.';return;}
    msg.textContent='Getting GPS...';btn.disabled=true;
    navigator.geolocation.getCurrentPosition(pos=>{
      document.getElementById('f-latitude').value=pos.coords.latitude.toFixed(6);
      document.getElementById('f-longitude').value=pos.coords.longitude.toFixed(6);
      msg.textContent='GPS saved (±'+Math.round(pos.coords.accuracy)+' m). Tap again to refresh.';
      btn.disabled=false;
    },err=>{
      msg.textContent='GPS failed ('+err.message+'). Check location permission, or type coordinates by hand.';
      btn.disabled=false;
    },{enableHighAccuracy:true,timeout:20000,maximumAge:0});
  };
}
async function fileToJpeg(file){
  try{
    const bmp=await createImageBitmap(file);
    const scale=Math.min(1,2560/Math.max(bmp.width,bmp.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.round(bmp.width*scale);canvas.height=Math.round(bmp.height*scale);
    canvas.getContext('2d').drawImage(bmp,0,0,canvas.width,canvas.height);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/jpeg',0.88));
    if(blob)return blob;
  }catch(e){/* fall through to original file */}
  return file;
}
function bindPhotos(type,rec,rerender){
  const cam=document.getElementById('photo-camera'),roll=document.getElementById('photo-roll');
  document.getElementById('take-photo').onclick=()=>cam.click();
  document.getElementById('camera-roll').onclick=()=>roll.click();
  const add=async files=>{
    if(!files||!files.length)return;
    // Photos need the record saved first so they attach to a real pole/locate.
    const saved=await saveRecord(type,rec,{stay:true,silent:true});
    if(!saved)return;
    let seq=photosFor(type,rec.id).length;
    for(const file of files){
      seq+=1;
      const blob=await fileToJpeg(file);
      const name=type==='pole'?polePhotoName(rec.poleNumber,seq):locatePhotoName(rec.locateId,seq);
      await dbPut('photos',{id:uid(),ownerType:type,ownerId:rec.id,name,blob,created:Date.now()+seq});
    }
    await loadAll();toast(files.length+' photo(s) added.');rerender();
  };
  cam.onchange=()=>add([...cam.files]);
  roll.onchange=()=>add([...roll.files]);
  appEl.querySelectorAll('[data-del-photo]').forEach(b=>b.onclick=async()=>{
    if(!(await confirmDialog('Delete this photo?','Yes, delete')))return;
    await dbDel('photos',b.dataset.delPhoto);await loadAll();rerender();});
}
function collectPole(rec){
  const v=id=>{const el=document.getElementById(id);return el?el.value.trim():'';};
  Object.assign(rec,{poleNumber:v('f-poleNumber'),jobNumber:v('f-jobNumber'),poleSize:v('f-poleSize'),
    poleClass:v('f-poleClass'),poleYear:v('f-poleYear'),latitude:v('f-latitude'),longitude:v('f-longitude'),
    serviceAttachments:v('f-serviceAttachments'),transformerType:v('f-transformerType'),
    transformerSize:v('f-transformerSize'),transformerDetails:v('f-transformerDetails'),
    guyQty:v('f-guyQty'),guyWireSize:v('f-guyWireSize'),guyLeadLength:v('f-guyLeadLength'),
    anchorQty:v('f-anchorQty'),commContacts:v('f-commContacts'),commNotes:v('f-commNotes'),
    defectNotes:v('f-defectNotes'),condition:v('f-condition'),status:v('f-status'),notes:v('f-notes')});
  return rec;
}
function collectLocate(rec){
  const v=id=>{const el=document.getElementById(id);return el?el.value.trim():'';};
  Object.assign(rec,{locateId:v('f-locateId'),locationDescription:v('f-locationDescription'),
    latitude:v('f-latitude'),longitude:v('f-longitude'),paintCondition:v('f-paintCondition'),
    status:v('f-status'),notes:v('f-notes')});
  return rec;
}
async function saveRecord(type,rec,opts){
  opts=opts||{};
  if(type==='pole'){collectPole(rec);
    if(!rec.poleNumber){toast('Type the pole number first — photos are named by it.');return false;}
  }else{collectLocate(rec);
    if(!rec.locateId){toast('Type the Ticket / Locate ID first — photos are named by it.');return false;}
  }
  const wasNew=!!rec._isNew;delete rec._isNew;rec.updatedAt=nowIso();
  await dbPut(type==='pole'?'poles':'locates',rec);
  await loadAll();
  if(type==='pole'){
    // Editing a pole number renames its photos to match.
    const renamed=renamedPolePhotos(photosFor('pole',rec.id),rec.poleNumber);
    for(const p of renamed){const {_url,...stored}=p;await dbPut('photos',stored);}
    await loadAll();
  }
  localStorage.removeItem('draft-'+(type==='pole'?'pole':'locate'));
  if(!opts.silent)toast('Saved.');
  if(opts.stay)return true;
  if(wasNew){ // first save stays so photos can be added
    toast('Saved — now add photos, then Save pole & back to first screen.');
    if(type==='pole')renderPoleForm(rec);else renderLocateForm(rec);
  }else renderHome();
  return true;
}
function renderPoleForm(rec){
  view={name:'pole',id:rec.id};
  const isNew=!!rec._isNew;
  appEl.innerHTML='<header class="top"><h1>'+(isNew?'New Pole':'Pole '+esc(rec.poleNumber))+'</h1></header>'
  +'<button type="button" class="btn-block" id="back-btn">Back to first screen</button>'
  +'<section class="card">'
  +fieldHtml('Pole Number','f-poleNumber',rec.poleNumber,'placeholder="Example 10482" autocomplete="off"')
  +fieldHtml('Job Number','f-jobNumber',rec.jobNumber,'placeholder="Example JOB-1042" autocomplete="off"')
  +'<h3>Pole size, class &amp; year</h3><div class="row"><div>'
  +fieldHtml('Pole size','f-poleSize',rec.poleSize,'placeholder="45 ft"')+'</div><div>'
  +fieldHtml('Pole class','f-poleClass',rec.poleClass,'placeholder="2"')+'</div><div>'
  +fieldHtml('Pole year','f-poleYear',rec.poleYear,'inputmode="numeric" placeholder="2007"')+'</div></div>'
  +gpsHtml(rec)
  +'<h3>Assemblies</h3>'+chipsHtml('assemblies',ASSEMBLIES,rec.assemblies)
  +'<h3>Equipment</h3>'+chipsHtml('equipment',EQUIPMENT,rec.equipment)
  +fieldHtml('Number of service attachments','f-serviceAttachments',rec.serviceAttachments,'inputmode="numeric"')
  +'<div id="transformer-section"><h3>Transformer</h3>'
  +selectHtml('Transformer type','f-transformerType',[''].concat(TRANSFORMER_TYPES),rec.transformerType)
  +fieldHtml('Transformer size / kVA','f-transformerSize',rec.transformerSize,'placeholder="25"')
  +fieldHtml('Transformer details / tag','f-transformerDetails',rec.transformerDetails,'')
  +'</div>'
  +'<h3>Guys &amp; anchors</h3><div class="row"><div>'
  +fieldHtml('Number of guys','f-guyQty',rec.guyQty,'inputmode="numeric"')+'</div><div>'
  +fieldHtml('Guy wire size','f-guyWireSize',rec.guyWireSize,'placeholder="3/8"')+'</div></div><div class="row"><div>'
  +fieldHtml('Guy lead length','f-guyLeadLength',rec.guyLeadLength,'placeholder="20 ft"')+'</div><div>'
  +fieldHtml('Number of anchors','f-anchorQty',rec.anchorQty,'inputmode="numeric"')+'</div></div>'
  +'<h3>Communications</h3><p class="muted small">Identifying communication attachments</p>'
  +chipsHtml('commAttachments',COMM_ATTACHMENTS,rec.commAttachments)
  +fieldHtml('Number of communication contacts','f-commContacts',rec.commContacts,'inputmode="numeric"')
  +'<label for="f-commNotes">Communication notes</label><textarea id="f-commNotes">'+esc(rec.commNotes)+'</textarea>'
  +'<h3>Defects / condition</h3>'+chipsHtml('defects',DEFECTS,rec.defects)
  +'<label for="f-defectNotes">Defect notes</label><textarea id="f-defectNotes">'+esc(rec.defectNotes)+'</textarea>'
  +selectHtml('Overall condition','f-condition',CONDITIONS,rec.condition)
  +selectHtml('Status','f-status',POLE_STATUSES,rec.status)
  +'<label for="f-notes">Notes</label><textarea id="f-notes">'+esc(rec.notes)+'</textarea>'
  +photosHtml('pole',rec)
  +'<button type="button" class="btn-green btn-block" id="save-btn">'
  +(isNew?'Save pole — then add photos':'Save pole &amp; back to first screen')+'</button>'
  +(!isNew?'<button type="button" class="btn-red btn-block" id="delete-btn">Delete this pole inspection</button>':'')
  +'</section>';
  window.scrollTo(0,0);
  toggleTransformer(rec);readChips(rec);bindGps();
  bindPhotos('pole',rec,()=>renderPoleForm(rec));
  appEl.querySelectorAll('input,textarea,select').forEach(el=>el.addEventListener('input',()=>{collectPole(rec);autosaveDraft(rec);}));
  document.getElementById('back-btn').onclick=()=>renderHome();
  document.getElementById('save-btn').onclick=()=>saveRecord('pole',rec);
  const del=document.getElementById('delete-btn');
  if(del)del.onclick=()=>confirmDeletePole(rec.id);
}
function renderLocateForm(rec){
  view={name:'locate',id:rec.id};
  const isNew=!!rec._isNew;
  appEl.innerHTML='<header class="top"><h1>'+(isNew?'New Locate':'Locate '+esc(rec.locateId))+'</h1></header>'
  +'<button type="button" class="btn-block" id="back-btn">Back to first screen</button>'
  +'<section class="card">'
  +fieldHtml('Ticket / Locate ID','f-locateId',rec.locateId,'placeholder="Example LOC-88392" autocomplete="off"')
  +fieldHtml('Location description','f-locationDescription',rec.locationDescription,'placeholder="Street, nearest pole, landmark"')
  +gpsHtml(rec)
  +'<h3>Utilities marked</h3>'+chipsHtml('utilities',UTILITIES,rec.utilities)
  +selectHtml('Paint / flag condition','f-paintCondition',PAINT_CONDITIONS,rec.paintCondition)
  +selectHtml('Status','f-status',LOCATE_STATUSES,rec.status)
  +'<label for="f-notes">Notes</label><textarea id="f-notes">'+esc(rec.notes)+'</textarea>'
  +photosHtml('locate',rec)
  +'<button type="button" class="btn-green btn-block" id="save-btn">'
  +(isNew?'Save locate — then add photos':'Save locate &amp; back to first screen')+'</button>'
  +(!isNew?'<button type="button" class="btn-red btn-block" id="delete-btn">Delete this locate</button>':'')
  +'</section>';
  window.scrollTo(0,0);
  readChips(rec);bindGps();
  bindPhotos('locate',rec,()=>renderLocateForm(rec));
  appEl.querySelectorAll('input,textarea,select').forEach(el=>el.addEventListener('input',()=>{collectLocate(rec);autosaveDraft(rec);}));
  document.getElementById('back-btn').onclick=()=>renderHome();
  document.getElementById('save-btn').onclick=()=>saveRecord('locate',rec);
  const del=document.getElementById('delete-btn');
  if(del)del.onclick=async()=>{
    const ph=photosFor('locate',rec.id);
    if(!(await confirmDialog('Delete locate '+rec.locateId+' and its '+ph.length+' photo(s)?','Yes, delete')))return;
    for(const p of ph)await dbDel('photos',p.id);
    await dbDel('locates',rec.id);await loadAll();toast('Locate deleted.');renderHome();};
}

/* ---------- export & map ---------- */
async function photoBytes(photo){return new Uint8Array(await photo.blob.arrayBuffer());}
function photosMap(type,records){
  const m={};for(const r of records)m[r.id]=photosFor(type,r.id);return m;
}
async function buildExportZip(scopeVal){
  const expPoles=scopePoles(scopeVal);
  const expLocates=scopeVal==='all'?locates:[];
  const enc=new TextEncoder();const entries=[];
  entries.push({name:'poles.csv',data:enc.encode(polesCsv(expPoles,photosMap('pole',expPoles)))});
  if(scopeVal==='all')entries.push({name:'locates.csv',data:enc.encode(locatesCsv(expLocates,photosMap('locate',expLocates)))});
  const kmlPhotoPaths={};
  for(const p of expPoles){
    kmlPhotoPaths[p.id]=[];
    for(const ph of photosFor('pole',p.id)){
      entries.push({name:'photos/'+ph.name,data:await photoBytes(ph)});
      kmlPhotoPaths[p.id].push('photos/'+ph.name);
    }
  }
  for(const l of expLocates)
    for(const ph of photosFor('locate',l.id))
      entries.push({name:'photos/'+ph.name,data:await photoBytes(ph)});
  if(expPoles.some(hasGps)){
    entries.push({name:'poles.kml',data:enc.encode(buildKml(expPoles,expLocates,kmlPhotoPaths))});
    entries.push({name:'pole-map.html',data:enc.encode(buildPoleMapHtml(expPoles,expLocates))});
  }
  return{name:exportZipName(scopeObj(scopeVal)),bytes:zipStore(entries),poleCount:expPoles.length};
}
async function buildMapFiles(scopeVal){
  const expPoles=scopePoles(scopeVal);
  const expLocates=scopeVal==='all'?locates:[];
  const enc=new TextEncoder();
  const photoPaths={};const photoEntries=[];
  for(const p of expPoles){photoPaths[p.id]=[];
    for(const ph of photosFor('pole',p.id)){
      photoEntries.push({name:'photos/'+ph.name,data:await photoBytes(ph)});
      photoPaths[p.id].push('photos/'+ph.name);}}
  const kml=buildKml(expPoles,expLocates,photoPaths);
  const mapHtml=buildPoleMapHtml(expPoles,expLocates);
  const kmzBytes=zipStore([{name:'doc.kml',data:enc.encode(kml)}].concat(photoEntries));
  const date=new Date().toISOString().slice(0,10);
  const suffix=scopeVal==='all'?'':scopeVal==='nojob'?'-no-job':'-job-'+sanitizeId(scopeVal);
  const zipBytes=zipStore([
    {name:'poles.kmz',data:kmzBytes},
    {name:'poles.kml',data:enc.encode(kml)},
    {name:'pole-map.html',data:enc.encode(mapHtml)}
  ].concat(photoEntries));
  return{poles:expPoles,locates:expLocates,mapHtml,kmzBytes,zipBytes,
    kmzName:'poles'+suffix+'-'+date+'.kmz',
    zipName:'field-inspection-map'+suffix+'-'+date+'.zip'};
}
function downloadBytes(name,bytes,type){
  const blob=new Blob([bytes],{type:type||'application/zip'});
  const url=URL.createObjectURL(blob);const a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),4000);
}
async function shareBytes(name,bytes,type){
  const file=new File([bytes],name,{type:type||'application/zip'});
  if(navigator.canShare&&navigator.canShare({files:[file]})){
    await navigator.share({files:[file],title:name});
    return true;
  }
  return false;
}
async function doExport(){
  const out=await buildExportZip(exportScope);
  lastExport=out;
  const result=document.getElementById('export-result');
  let shared=false;
  try{shared=await shareBytes(out.name,out.bytes);}catch(e){if(e.name==='AbortError')shared=true;}
  if(!shared)downloadBytes(out.name,out.bytes);
  result.innerHTML='<div class="notice">Export ready: '+esc(out.name)+' ('+out.poleCount+' poles). '
    +(shared?'Pick Mail in the share sheet to email it.':'Downloaded — attach it to an email.')
    +'</div><div class="row"><button type="button" id="share-again">Share / email ZIP again</button>'
    +'<button type="button" id="download-again">Download ZIP</button>'
    +'<a href="mailto:?subject='+encodeURIComponent('Field inspection export')+'"><button type="button">Open email draft</button></a></div>';
  document.getElementById('share-again').onclick=async()=>{
    if(!(await shareBytes(lastExport.name,lastExport.bytes).catch(()=>false)))
      downloadBytes(lastExport.name,lastExport.bytes);};
  document.getElementById('download-again').onclick=()=>downloadBytes(lastExport.name,lastExport.bytes);
}
function merc(lat,lon,z){const s=256*Math.pow(2,z);const x=(lon+180)/360*s;
  const sl=Math.sin(lat*Math.PI/180);const y=(0.5-Math.log((1+sl)/(1-sl))/(4*Math.PI))*s;return[x,y];}
function renderMapPreview(container,expPoles,expLocates){
  const far=farOffIds(expPoles);
  const missing=expPoles.filter(p=>!hasGps(p));
  container.innerHTML='<h3>Pole map</h3>'
    +'<p class="muted small">Satellite imagery needs internet. Plain works offline.</p>'
    +'<div class="row"><button type="button" id="map-satellite">Satellite</button>'
    +'<button type="button" id="map-plain">Plain</button>'
    +'<button type="button" id="map-hide">Hide map</button></div>'
    +'<div class="mapwrap" id="mapwrap"></div>'
    +(missing.length?'<p class="notice">No GPS (missing from map): '+esc(missing.map(p=>p.poleNumber).join(', '))+'</p>':'')
    +'<ol class="pinlist">'+expPoles.map(p=>'<li>Pole '+esc(p.poleNumber)
      +(hasGps(p)?' — '+esc(p.latitude)+', '+esc(p.longitude):' — no GPS')
      +(far.has(p.id)?' — <b>CHECK PIN</b>':'')+'</li>').join('')+'</ol>'
    +'<div class="row"><button type="button" class="btn-yellow" id="share-map-zip">Share map ZIP again</button>'
    +'<button type="button" class="btn-black" id="share-kmz">KMZ only (with photos)</button>'
    +'<button type="button" id="share-map-html">Map HTML only</button></div>';
  const draw=()=>{
    const wrap=document.getElementById('mapwrap');if(!wrap)return;
    wrap.innerHTML='';
    const pts=expPoles.filter(hasGps).concat(expLocates.filter(hasGps));
    if(!pts.length){wrap.innerHTML='<p style="padding:16px">No GPS pins.</p>';return;}
    const W=wrap.clientWidth||700,H=wrap.clientHeight||420;let z=18;
    while(z>3){
      const xs=pts.map(p=>merc(+p.latitude,+p.longitude,z)[0]);
      const ys=pts.map(p=>merc(+p.latitude,+p.longitude,z)[1]);
      if(Math.max(...xs)-Math.min(...xs)<W-90&&Math.max(...ys)-Math.min(...ys)<H-90)break;z--;}
    const cx=pts.reduce((a,p)=>a+merc(+p.latitude,+p.longitude,z)[0],0)/pts.length;
    const cy=pts.reduce((a,p)=>a+merc(+p.latitude,+p.longitude,z)[1],0)/pts.length;
    const ox=W/2-cx,oy=H/2-cy;
    if(mapMode==='satellite'){
      let loaded=0,failed=0,total=0;
      for(let tx=Math.floor((cx-W/2)/256);tx<=Math.floor((cx+W/2)/256);tx++)
        for(let ty=Math.floor((cy-H/2)/256);ty<=Math.floor((cy+H/2)/256);ty++){
          total++;const img=document.createElement('img');img.className='tile';img.alt='';
          img.style.left=(tx*256+ox)+'px';img.style.top=(ty*256+oy)+'px';
          img.onload=()=>loaded++;
          img.onerror=()=>{failed++;if(failed>=total&&!loaded){mapMode='plain';toast('Satellite imagery needs internet — showing plain map.');draw();}};
          img.src=ESRI_TILES.replace('{z}',z).replace('{y}',ty).replace('{x}',tx);
          wrap.appendChild(img);}
      const at=document.createElement('div');at.className='attrib';at.textContent=ESRI_ATTRIBUTION;wrap.appendChild(at);
    }else{
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('width',W);svg.setAttribute('height',H);svg.style.position='absolute';
      const line=expPoles.filter(hasGps).map(p=>{const m=merc(+p.latitude,+p.longitude,z);return(m[0]+ox)+','+(m[1]+oy);}).join(' ');
      if(line){const pl=document.createElementNS('http://www.w3.org/2000/svg','polyline');
        pl.setAttribute('points',line);pl.setAttribute('fill','none');
        pl.setAttribute('stroke','#111');pl.setAttribute('stroke-width','3');svg.appendChild(pl);}
      wrap.appendChild(svg);
    }
    for(const p of expPoles.filter(hasGps)){
      const m=merc(+p.latitude,+p.longitude,z);const d=document.createElement('div');
      d.className='pin'+(far.has(p.id)?' check':'');
      d.style.left=(m[0]+ox)+'px';d.style.top=(m[1]+oy)+'px';
      d.textContent=p.poleNumber+(far.has(p.id)?' — CHECK PIN':'');wrap.appendChild(d);}
    for(const l of expLocates.filter(hasGps)){
      const m=merc(+l.latitude,+l.longitude,z);const d=document.createElement('div');
      d.className='pin locate';d.style.left=(m[0]+ox)+'px';d.style.top=(m[1]+oy)+'px';
      d.textContent=l.locateId;wrap.appendChild(d);}
  };
  draw();
  document.getElementById('map-satellite').onclick=()=>{mapMode='satellite';draw();};
  document.getElementById('map-plain').onclick=()=>{mapMode='plain';draw();};
  document.getElementById('map-hide').onclick=()=>{container.innerHTML='';};
  document.getElementById('share-map-zip').onclick=async()=>{
    if(!(await shareBytes(lastMap.zipName,lastMap.zipBytes).catch(()=>false)))
      downloadBytes(lastMap.zipName,lastMap.zipBytes);};
  document.getElementById('share-kmz').onclick=async()=>{
    if(!(await shareBytes(lastMap.kmzName,lastMap.kmzBytes,'application/vnd.google-earth.kmz').catch(()=>false)))
      downloadBytes(lastMap.kmzName,lastMap.kmzBytes,'application/vnd.google-earth.kmz');};
  document.getElementById('share-map-html').onclick=()=>{
    downloadBytes('pole-map.html',new TextEncoder().encode(lastMap.mapHtml),'text/html');};
}
async function doBuildMap(){
  lastMap=await buildMapFiles(exportScope);
  renderMapPreview(document.getElementById('map-result'),lastMap.poles,lastMap.locates);
  let shared=false;
  try{shared=await shareBytes(lastMap.zipName,lastMap.zipBytes);}catch(e){if(e.name==='AbortError')shared=true;}
  if(!shared)toast('Map built — preview below. Use Share map ZIP again to send it.');
}
async function init(){
  await loadAll();renderHome();
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('sw.js').catch(()=>{});
  }
}
init().catch(err=>{appEl.innerHTML='<section class="card"><h2>Could not start</h2><p>'+esc(err.message)+'</p></section>';});
}
