/* 직원허브 「업데이트 내역」 — 원장·매니저만. 글은 DB hub_updates(권한도 DB가 막음), 화면 글은 hub-texts.js updates.* */
(function(root){
'use strict';
const PAGE=30;
let S={sb:null,me:null,rows:[],more:false,busy:false,seenBefore:0};
const el=id=>document.getElementById(id);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const T=(k,d,v)=>typeof root.hubT==='function'?root.hubT(k,d,v):(v?String(d).replace(/\{([a-z_]+)\}/g,(m,n)=>n in v?v[n]:m):d);
const allowed=me=>!!me&&['owner','manager'].includes(me.role);
const seenKey=()=>'hubUpdates.seen.'+(S.me&&S.me.id||'me');
function seen(){try{return Number(localStorage.getItem(seenKey()))||0;}catch(e){return 0;}}
function saveSeen(n){try{localStorage.setItem(seenKey(),String(n));}catch(e){}}
function kst(v,opt){return new Intl.DateTimeFormat('ko-KR',Object.assign({timeZone:'Asia/Seoul'},opt)).format(new Date(v));}
const dayOf=v=>kst(v,{year:'numeric',month:'long',day:'numeric',weekday:'short'});
const timeOf=v=>kst(v,{hour:'numeric',minute:'2-digit'});
function kindLabel(k){return k==='새 기능'?T('updates.kind_new','새 기능'):k==='고침'?T('updates.kind_fix','고침'):T('updates.kind_change','바뀜');}
function listHtml(rows,owner,seenId){
  if(!rows.length)return '<div class="empty">'+esc(T('updates.empty','아직 업데이트 내역이 없습니다.'))+'</div>';
  let day='',out='';
  for(const r of rows){
    const d=dayOf(r.released_at);if(d!==day){day=d;out+='<h4 class="hu-day">'+esc(d)+'</h4>';}
    out+='<article class="hu-item'+(r.hidden?' hu-hidden':'')+'"><div class="hu-head"><span class="b '+(r.kind==='새 기능'?'ok':r.kind==='고침'?'no':'wait')+'">'+esc(kindLabel(r.kind))+'</span>'+(r.area?' <span class="sub">'+esc(r.area)+'</span>':'')+' <span class="sub">'+esc(timeOf(r.released_at))+'</span>'+(Number(r.id)>seenId?' <span class="hu-new">'+esc(T('updates.new','안 본 것'))+'</span>':'')+'</div><b>'+esc(r.title)+'</b>'+(r.body?'<div class="hu-body">'+esc(r.body)+'</div>':'')+
      (owner?'<div class="rowflex"><button class="mini" onclick="HubUpdates.edit('+Number(r.id)+')">'+esc(T('updates.edit','글 고치기'))+'</button><button class="mini" onclick="HubUpdates.toggle('+Number(r.id)+')">'+esc(r.hidden?T('updates.show','다시 보이기'):T('updates.hide','매니저에게 숨기기'))+'</button></div>':'')+'</article>';
  }
  return out;
}
function draw(error){
  const box=el('hubUpdatesBody');if(!box)return;
  box.innerHTML='<p class="hint">'+esc(T('updates.hint','직원허브에서 새로 생기거나 바뀐 것을 최근 순서로 보여 줍니다. 원장과 매니저만 볼 수 있습니다.'))+'</p>'+
    (error?'<div class="cal-error">'+esc(T('updates.fail','불러오지 못했습니다: {msg}',{msg:error}))+'</div>':'')+(error&&!S.rows.length?'':listHtml(S.rows,S.me.role==='owner',S.seenBefore))+
    (S.more?'<div class="rowflex"><button class="mini" onclick="HubUpdates.more()">'+esc(T('updates.more','더 보기'))+'</button></div>':'');
}
async function fetchPage(from){
  const r=await S.sb.from('hub_updates').select('id,released_at,kind,area,title,body,hidden').order('released_at',{ascending:false}).order('id',{ascending:false}).range(from,from+PAGE);
  if(r.error)throw new Error(r.error.message||String(r.error));
  const rows=r.data||[];S.more=rows.length>PAGE;return rows.slice(0,PAGE);
}
function markDot(on){const b=el('hubUpdatesBtn');if(!b)return;b.classList.toggle('hu-dot',on);}
/* 로그인 뒤 한 번: 볼 수 있는 사람이면 단추를 보이고, 안 본 글이 있으면 빨간 점 */
async function start(opt){
  S={sb:opt.sb,me:opt.me,rows:[],more:false,busy:false,seenBefore:0};
  const b=el('hubUpdatesBtn');if(!b)return;
  const ok=allowed(S.me);b.hidden=!ok;if(!ok)return;
  b.textContent=T('updates.btn','🆕 업데이트');
  const me=S.me;
  try{const r=await S.sb.from('hub_updates').select('id').order('id',{ascending:false}).limit(1);if(S.me===me&&!r.error)markDot(!!(r.data&&r.data[0]&&Number(r.data[0].id)>seen()));}catch(e){}
}
async function open(){
  if(!allowed(S.me)||S.busy)return;
  S.busy=true;S.rows=[];S.more=false;S.seenBefore=seen();
  el('hubUpdatesTitle').textContent=T('updates.title','🆕 업데이트 내역');
  el('hubUpdatesBody').innerHTML='<div class="empty">'+esc(T('updates.loading','불러오는 중…'))+'</div>';el('hubUpdatesMask').classList.add('show');
  try{S.rows=await fetchPage(0);draw();if(S.rows.length)saveSeen(Math.max(seen(),...S.rows.map(r=>Number(r.id))));markDot(false);}
  catch(e){draw(e.message||String(e));}finally{S.busy=false;}
}
async function more(){
  if(S.busy)return;S.busy=true;
  try{const add=await fetchPage(S.rows.length),ids=new Set(S.rows.map(r=>r.id));S.rows=S.rows.concat(add.filter(r=>!ids.has(r.id)));draw();}
  catch(e){draw(e.message||String(e));}finally{S.busy=false;}
}
async function save(id,patch){
  if(!S.me||S.me.role!=='owner'||S.busy)return;S.busy=true;
  try{const r=await S.sb.from('hub_updates').update(patch).eq('id',id).select('id');if(r.error)throw new Error(r.error.message);if(!(r.data&&r.data.length))throw new Error('0');Object.assign(S.rows.find(x=>Number(x.id)===id),patch);draw();}
  catch(e){alert(T('updates.save_fail','저장하지 못했습니다: {msg}',{msg:e.message||String(e)}));}finally{S.busy=false;}
}
async function edit(id){
  const r=S.rows.find(x=>Number(x.id)===id);if(!r||!S.me||S.me.role!=='owner')return;
  const title=prompt(T('updates.ask_title','제목'),r.title);if(title==null||!title.trim())return;
  const body=prompt(T('updates.ask_body','설명'),r.body||'');if(body==null)return;
  await save(id,{title:title.trim(),body:body.trim()});
}
async function toggle(id){const r=S.rows.find(x=>Number(x.id)===id);if(r)await save(id,{hidden:!r.hidden});}
root.HubUpdates={start,open,more,edit,toggle,_allowed:allowed,_listHtml:listHtml};
})(typeof window!=='undefined'?window:globalThis);
