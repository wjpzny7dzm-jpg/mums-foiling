'use strict';
// Fixed read-only public endpoints: no user-supplied URL, keys or coordinates.
const BASE='https://safeswim.org.nz/api/locations';
const SPOTS=[['big-manly','Big Manly'],['lake-pupuke','Lake Pupuke'],['point-chevalier','Point Chevalier']];
const HOUR=3600000, MAXAGE=45*60000;
const known=new Set(['GREEN','RED','RED+','BLACK','AMBER','GREY']);
const quality=x=>typeof x==='string'&&known.has(x)?x:null;
const number=x=>typeof x==='number'&&Number.isFinite(x)?x:typeof x==='string'&&x.trim()!==''&&Number.isFinite(Number(x))?Number(x):null;
function decodeTides(values,base){
  if(!Array.isArray(values)||values.length!==72||!Number.isFinite(base))return [];
  let events=[];
  for(let i=0;i<values.length;i++){
    const raw=values[i];
    if(raw==null||raw==='')continue;
    if(typeof raw!=='string'||!/^(-?\d+(?:\.\d+)?):(\d{1,2})$/.test(raw))return [];
    let [h,m]=raw.split(':').map(Number);
    if(!Number.isFinite(h)||h< -2||h>8||!Number.isInteger(m)||m>59)return [];
    events.push({ms:base+i*HOUR+m*60000,height:h});
  }
  if(events.length<2)return [];
  // Tide series alternates local extrema. Validate intervals and neighbours.
  for(let i=0;i<events.length;i++){
    const e=events[i],p=events[i-1],n=events[i+1];
    if(p&&(e.ms-p.ms<3*HOUR||e.ms-p.ms>10*HOUR))return [];
    const delta=n?n.height-e.height:p.height-e.height;
    if(Math.abs(delta)<0.03)return [];
    const type=delta>0?'low':'high';
    if(p&&p.type===type)return [];
    if(p&&n&&(type==='low'?!(e.height<p.height&&e.height<n.height):!(e.height>p.height&&e.height>n.height)))return [];
    e.type=type;
  }
  return events.map(e=>({time:new Date(e.ms).toISOString(),height:e.height,type:e.type}));
}
function normalize(list,details,now=Date.now()){
  const bySlug=new Map(Array.isArray(list?.locations)?list.locations.map(x=>[x.slug,x]):[]);
  const out={};
  for(let i=0;i<SPOTS.length;i++){
    const [slug,name]=SPOTS[i],d=details[i],state=bySlug.get(slug),updated=Date.parse(d?.forecastUpdatedAt||'');
    const fresh=d?.name===name&&Number.isFinite(updated)&&now-updated<=MAXAGE&&updated-now<=5*60000;
    let q=null,temp=null,tides=[],date=null,alert=null, forecastQuality=[];
    if(fresh){
      date=new Date(updated).toISOString();
      const f=d.forecasts||{},base=Math.floor(updated/HOUR)*HOUR,index=Math.floor((now-base)/HOUR);
      // Current live map pin includes manual warnings. Do not turn missing/conflicting readings into green.
      const current=state?.name===name?quality(state?.state?.quality):null;
      const predicted=quality(Array.isArray(f.WATER_QUALITY)?f.WATER_QUALITY[index]:null);
      if(current==='GREEN')q=predicted==='GREEN'?'GREEN':null;
      else q=current;
      if(Array.isArray(d.alerts))alert=d.alerts.length>0;
      // Missing alert metadata is unknown: suppress green, never hide a known warning.
      if(alert===null&&q==='GREEN')q=null;
      temp=number(Array.isArray(f.WATER_TEMPERATURE)?f.WATER_TEMPERATURE[index]:null);
      if(temp==null||temp<0||temp>40)temp=null;
      // Lake Pupuke is freshwater; the marine tide field supplied by provider is not lake water depth.
      if(i!==1)tides=decodeTides(f.TIDE,base);
    }
    out[slug]={name,quality:q,waterTempC:temp,sourceUpdatedAt:date,hasAlerts:alert,tides,source:'https://safeswim.org.nz/locations/'+slug};
  }
  return {fetchedAt:new Date(now).toISOString(),spots:out};
}
async function get(url){
  try {
    const r=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(7000),redirect:'error'});
    if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))return null;
    return await r.json();
  }catch{return null}
}
async function handler(req,res){
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'GET required'})}
  const [list,...details]=await Promise.all([get(BASE),...SPOTS.map(([s])=>get(BASE+'/'+s))]);
  const result=normalize(list,details);
  // Short cache only; no stale-while-revalidate. UI separately rejects old timestamps.
  res.setHeader('Cache-Control','public, max-age=0, s-maxage=60, must-revalidate');
  return res.status(200).json(result);
}
module.exports=handler;
module.exports.normalize=normalize;
module.exports.decodeTides=decodeTides;
