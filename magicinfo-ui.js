/* 직원허브 원장 전용 — 매직인포 디오라마 통합 현황판(1+2+5안). 읽기 전용 스냅샷만 사용하며 서버 HTTP 직접 호출·쓰기 없음. */
(function(root){
'use strict';

const SNAPSHOT_URL='./data/magicinfo-snapshot.json?v=2026121901';
const STYLE_ID='magicinfo-ui-style';

const CSS=`
.mi-wrap{display:flex;flex-direction:column;gap:12px}
.mi-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px 12px}
.mi-head h2{margin:0;font-size:18px;color:var(--ink)}
.mi-head-meta{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11.5px;color:var(--gray)}
.mi-badge{display:inline-flex;align-items:center;gap:4px;border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:800;white-space:nowrap}
.mi-b-mint{background:var(--mint-dk);color:var(--mint);border:1px solid #2b8075}
.mi-b-gold{background:var(--gold-bg);color:var(--gold);border:1px solid #755b1e}
.mi-b-red{background:var(--red-bg);color:var(--red);border:1px solid #7a332e}
.mi-b-blue{background:var(--blue-bg);color:var(--blue);border:1px solid #2c5585}
.mi-b-gray{background:#1a2422;color:#b7c9c5;border:1px solid #354743}
.mi-chip{cursor:pointer;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:7px;padding:4px 9px;font-size:12px;font-weight:700;font-family:inherit;white-space:nowrap}
.mi-chip:hover{border-color:var(--mint);color:var(--mint)}
.mi-chip.on{background:var(--mint);color:#05201c;border-color:var(--mint)}
.mi-chip.gold-on{background:var(--gold);color:#1b1302;border-color:var(--gold)}
.mi-preset-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:8px 11px}
.mi-preset-lbl{font-size:12px;font-weight:800;color:var(--gray);margin-right:2px}
.mi-hero{display:grid;grid-template-columns:260px 245px minmax(0,1fr);gap:12px;align-items:stretch}
.mi-box{background:var(--panel);border:1px solid var(--line);border-radius:11px;padding:12px;display:flex;flex-direction:column;justify-content:space-between;gap:8px}
.mi-clock-row{display:flex;align-items:baseline;gap:6px;margin-top:4px}
.mi-clock{font-size:27px;font-weight:800;color:var(--ink);letter-spacing:-0.02em;line-height:1.1}
.mi-clock-tot{font-size:13px;color:var(--gray);font-weight:700}
.mi-title{font-size:13.5px;font-weight:800;color:var(--mint);margin-top:2px}
.mi-desc{font-size:11.5px;color:#b8ccc7;margin-top:2px;line-height:1.4}
.mi-day-row,.mi-transport{display:flex;gap:5px;flex-wrap:wrap}
.mi-range-lbl{display:block;font-size:11.5px;color:var(--gray);margin-top:4px}
.mi-range-lbl strong{color:var(--ink)}
.mi-range{width:100%;accent-color:#2fd9c4;margin-top:3px;cursor:pointer}
.mi-donut-card{background:var(--panel);border:1px solid var(--line);border-radius:11px;padding:10px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:5px;text-align:center}
.mi-donut-toggle{display:flex;gap:4px;width:100%;justify-content:center}
.mi-donut-toggle .mi-chip{padding:3px 8px;font-size:11px;flex:1}
.mi-donut-svg{width:204px;height:204px;display:block}
.mi-donut-cap{font-size:11px;color:var(--gray);line-height:1.3}
.mi-wall{background:#070e0c;border:1px solid #2b423c;border-radius:11px;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between}
.mi-wall-top{background:#101c19;border-bottom:1px solid var(--line);padding:6px 11px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px;font-size:11.5px;color:var(--gray)}
.mi-wall-img{position:relative;background:#0a1311;flex:1;display:flex;align-items:center;justify-content:center;padding:6px 0}
.mi-wall-img img{display:block;width:100%;height:auto}
.mi-dids{display:grid;grid-template-columns:repeat(4,1fr);background:#101c19;border-top:1px solid var(--line);font-size:11px;font-weight:700;color:#c2d8d3}
.mi-dids div{padding:5px 4px;text-align:center;border-right:1px solid var(--line)}
.mi-dids div:last-child{border-right:0}
.mi-dids div.err{background:var(--red-bg);color:var(--red)}
.mi-dids div.warn{background:var(--gold-bg);color:var(--gold)}
.mi-wall-cap{padding:8px 11px;background:#111d1a;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 10px;font-size:12px;color:var(--ink)}
.mi-muted{color:var(--gray)}
.mi-loop-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 12px;font-size:12px;color:var(--gray);margin-bottom:5px}
.mi-loop-bar{display:flex;width:100%;height:46px;border-radius:9px;overflow:hidden;border:1px solid #2f4640;background:#0a1311}
.mi-seg{border:0;border-right:1px solid #0d1715;padding:2px 3px;cursor:pointer;font-family:inherit;font-size:11px;font-weight:800;line-height:1.15;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap}
.mi-seg:last-child{border-right:0}
.mi-seg.dio{background:#146c64;color:#edfffb}
.mi-seg.dio.alt{background:#1a887c;color:#edfffb}
.mi-seg.ban{background:#233547;color:#dceafa}
.mi-seg.ban.alt{background:#2c4054;color:#dceafa}
.mi-seg.mis{background:#5a2220;color:#ffd4d2}
.mi-seg.active{outline:2.5px solid #fde68a;outline-offset:-2.5px;filter:brightness(1.16)}
.mi-seg small{font-size:9.5px;font-weight:700}
.mi-bottom{display:grid;grid-template-columns:1.35fr 1fr;gap:12px}
.mi-sub{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:11px 12px}
.mi-sub-ttl{font-size:12.5px;font-weight:800;color:#cde2dd;margin-bottom:6px}
.mi-tl-axis{position:relative;height:18px;margin-left:58px;font-size:10.5px;color:var(--gray)}
.mi-tl-axis span{position:absolute;transform:translateX(-50%)}
.mi-tl-row{display:flex;align-items:center;gap:8px;margin:6px 0}
.mi-tl-lbl{width:50px;flex-shrink:0;font-size:12px;font-weight:700;color:var(--ink)}
.mi-tl-track{position:relative;flex:1;height:26px;background:#0b1412;border:1px solid var(--line);border-radius:6px;overflow:hidden}
.mi-tl-blk{position:absolute;top:2px;bottom:2px;border-radius:4px;font-size:10.5px;font-weight:800;display:flex;align-items:center;justify-content:center;overflow:hidden;white-space:nowrap;cursor:pointer;border:0;font-family:inherit;padding:0 4px}
.mi-tl-dio{background:#14635c;color:#e8fffa}
.mi-tl-lunch{background:#a86c16;color:#fff8e6;z-index:4}
.mi-tl-eve{background:#5a43a8;color:#f5f0ff;z-index:3}
.mi-tl-future{background:repeating-linear-gradient(45deg,#3c2233,#3c2233 5px,#522943 5px,#522943 10px);color:#ffd3e1;border:1px dashed #d47093}
.mi-tl-cur{position:absolute;top:0;bottom:0;width:2.5px;background:#fde68a;z-index:9;pointer-events:none}
.mi-tl-outer{position:absolute;top:4px;font-size:10.5px;white-space:nowrap;pointer-events:none;font-weight:700}
.mi-tl-legend{display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:7px;margin-left:58px;font-size:11px;color:var(--gray)}
.mi-c-dio{color:var(--mint);font-weight:800}
.mi-c-lunch{color:var(--gold);font-weight:800}
.mi-c-eve{color:var(--purple);font-weight:800}
.mi-c-future{color:#ffa8c2;font-weight:700}
.mi-c-blue{color:var(--blue);font-weight:800}
.mi-alert{border:1px solid var(--line);border-left:4px solid #354c46;border-radius:8px;background:var(--panel);padding:7px 10px;font-size:12px;margin-bottom:6px}
.mi-alert:last-child{margin-bottom:0}
.mi-alert.crit{border-left-color:var(--red);background:#261615}
.mi-alert.warn{border-left-color:var(--gold);background:#241f12}
.mi-alert.info{border-left-color:var(--blue)}
.mi-alert strong{color:var(--ink)}
.mi-alert-d{color:#b8ccc7;margin-top:2px;font-size:11.5px}
.mi-lab{background:var(--panel);border:1.5px solid #2b6766;border-radius:12px;overflow:hidden}
.mi-lab-head{background:#102522;padding:10px 14px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid var(--line)}
.mi-lab-left{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.mi-lab-title{font-size:14px;font-weight:800;color:var(--mint)}
.mi-lab-body{padding:13px 14px}
.mi-lab-body.collapsed{display:none}
.mi-lab-grid{display:grid;grid-template-columns:1.35fr 310px;gap:14px;align-items:center}
.mi-lab-sliders{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px}
.mi-sbox{background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:9px 10px;font-size:12px}
.mi-sbox input{width:100%;accent-color:#2fd9c4;margin-top:5px;cursor:pointer}
.mi-lab-foot{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:var(--gray)}
.mi-cmp-donuts{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;grid-template-columns:1fr auto 1fr;gap:6px;align-items:center;text-align:center}
.mi-mini-lbl{font-size:11px;color:var(--gray);font-weight:700;margin-top:2px}
.mi-mini-arr{font-size:18px;color:var(--mint);font-weight:800}
.mi-toast{font-size:12px;color:var(--mint);font-weight:700}
@media(max-width:980px){
  .mi-hero,.mi-bottom,.mi-lab-grid{grid-template-columns:1fr}
  .mi-lab-sliders{grid-template-columns:1fr}
  .mi-donut-svg{width:210px;height:210px}
}
@media(max-width:600px){
  .mi-tl-lbl{width:42px;font-size:11px}
  .mi-tl-axis,.mi-tl-legend{margin-left:50px}
  .mi-seg span{display:none}
  .mi-seg small{font-size:9px}
}
@media print{
  .mi-preset-row,.mi-transport,.mi-donut-toggle,[data-mi-lab-toggle]{display:none!important}
  .mi-lab-body.collapsed{display:block!important}
}
`;

const esc=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const fmtSec=s=>{const t=Math.max(0,Math.floor(Number(s)||0));return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');};
const fmtMin=m=>{const t=Math.max(0,Math.floor(Number(m)||0));return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');};
const dayLabel=d=>d===0?'일요일':d===6?'토요일':'평일(월~금)';
const pctOfDay=m=>Number((Number(m||0)/1440*100).toFixed(2));
const safeImg=src=>{const v=String(src||'');return /^assets\/magicinfo\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(v)?v:'';};

function allowed(ctx){return ctx?.me?.role==='owner';}

function kstNow(nowMs){
  const ms=Number.isFinite(nowMs)?nowMs:Date.now();
  try{
    const f=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    const parts=f.formatToParts(new Date(ms));
    const g=t=>parts.find(p=>p.type===t)?.value||'';
    const wk={Sun:0,Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6}[g('weekday')]??1;
    const h=Number(g('hour'))%24,mi=Number(g('minute')),se=Number(g('second'));
    const day=wk===0?0:wk===6?6:1;
    return {day,minute:h*60+mi,secOfDay:h*3600+mi*60+se};
  }catch{
    return {day:1,minute:660,secOfDay:12};
  }
}

function activeEvent(events,day,minute){
  const list=Array.isArray(events)?events:[];
  const hits=list.filter(e=>e&&!e.inactive&&Array.isArray(e.days)&&e.days.includes(day)&&minute>=e.start&&minute<e.end);
  if(!hits.length)return null;
  hits.sort((a,b)=>(Number(b.prio)||0)-(Number(a.prio)||0));
  return hits[0];
}

function slotAt(slots,totalSec,sec){
  const list=Array.isArray(slots)?slots:[];
  if(!list.length)return null;
  const tot=Math.max(1,Number(totalSec)||236);
  const t=((Number(sec)||0)%tot+tot)%tot;
  return list.find(s=>t>=s.start&&t<s.end)||list[0];
}

function calcSim(rep,bdur,bcnt){
  const r=Math.min(3,Math.max(1,Math.round(Number(rep)||1)));
  const d=Math.min(30,Math.max(5,Math.round(Number(bdur)||30)));
  const c=Math.min(6,Math.max(0,Math.round(Number(bcnt)||0)));
  const dioSec=56*r,banSec=d*c,tot=Math.max(1,dioSec+banSec);
  return {rep:r,bdur:d,bcnt:c,dioSec,banSec,tot,ratio:dioSec/tot*100};
}

function validateSnapshot(obj){
  if(!obj||typeof obj!=='object'||Array.isArray(obj))return false;
  if(!Number.isFinite(Number(obj.version))||!Number.isFinite(Number(obj.totalSec))||Number(obj.totalSec)<=0)return false;
  if(!Array.isArray(obj.slots)||!obj.slots.length||!Array.isArray(obj.events)||!Array.isArray(obj.alerts))return false;
  return obj.slots.every(s=>s&&typeof s.title==='string'&&Number.isFinite(Number(s.dur))&&Number.isFinite(Number(s.start))&&Number.isFinite(Number(s.end)));
}

function ensureStyle(){
  if(typeof document==='undefined'||document.getElementById(STYLE_ID))return;
  const st=document.createElement('style');
  st.id=STYLE_ID;
  st.textContent=CSS;
  document.head.appendChild(st);
}

function syncedLabel(iso){
  if(!iso)return '미확인';
  const d=new Date(iso);
  if(Number.isNaN(d.getTime()))return String(iso);
  try{
    return new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(d);
  }catch{return String(iso);}
}

function wallInner(slot,ev,slotCount){
  const isOverride=ev&&ev.kind!=='dio';
  const isOff=!ev;
  const didStates=[
    {lbl:'DID_01',cls:'warn',note:'점유이력'},
    {lbl:'DID_02',cls:'',note:'정상'},
    {lbl:'DID_03',cls:slot.cat==='mismatch'?'err':'',note:slot.cat==='mismatch'?'불일치!':'정상'},
    {lbl:'DID_04',cls:'',note:'정상'},
  ];
  let badge='';
  if(isOff)badge='<span class="mi-badge mi-b-gray">송출 종료 시간</span>';
  else if(isOverride)badge=`<span class="mi-badge mi-b-gold">덮어쓰기: ${esc(ev.name)} (순위 ${esc(ev.prio)})</span>`;
  else if(slot.cat==='mismatch')badge='<span class="mi-badge mi-b-red">DID_03 이미지 불일치</span>';
  else if(slot.cat==='diorama')badge='<span class="mi-badge mi-b-mint">디오라마 송출 구간</span>';
  else badge='<span class="mi-badge mi-b-blue">정지 배너 구간</span>';
  const thumbNote=slot.isThumbSquare?'목록 정사각 썸네일 합성':'4×1 가로 원본';
  const src=safeImg(slot.img);
  const imgTag=src?`<img src="${esc(src)}" alt="${esc(slot.title)} 4x1 미리보기">`:'<div class="mi-muted" style="padding:24px">미리보기 이미지 없음</div>';
  return `<div class="mi-wall-top"><span><strong>접수대_4x1</strong> · QB43C 4대 동기화 설정</span><span>슬롯 ${slot.idx+1} / ${slotCount} · ${esc(thumbNote)}</span></div>
    <div class="mi-wall-img">${imgTag}</div>
    <div class="mi-dids">${didStates.map(d=>`<div class="${d.cls}">${esc(d.lbl)} · ${esc(d.note)}</div>`).join('')}</div>
    <div class="mi-wall-cap"><div><strong>${esc(slot.title)}</strong> <span class="mi-muted">(${fmtSec(slot.start)}~${fmtSec(slot.end)} · ${slot.dur}초)</span></div><div>${badge}</div></div>`;
}

function loopBarInner(slots,totalSec,activeIdx){
  return slots.map((s,i)=>{
    const pct=(s.dur/totalSec*100).toFixed(3);
    const cls=s.cat==='diorama'?('dio'+(i%2?' alt':'')):s.cat==='mismatch'?'mis':('ban'+(i%2?' alt':''));
    const on=activeIdx===s.idx?' active':'';
    return `<button type="button" class="mi-seg ${cls}${on}" style="width:${pct}%" data-mi-sidx="${s.idx}" title="${esc(s.title)} (${fmtSec(s.start)}~${fmtSec(s.end)}, ${s.dur}초)"><span>${esc(s.short||s.title)}</span><small>${s.dur}s</small></button>`;
  }).join('');
}

function donutInner(data,activeSlot,st,sim){
  const cx=120,cy=120,r=84,circ=2*Math.PI*r;
  let offset=0,segs='';
  if(st.donutMode==='now'){
    data.slots.forEach((s,i)=>{
      const len=(s.dur/data.totalSec)*circ;
      const col=s.cat==='diorama'?(i===0?'#2fd9c4':'#18a898'):s.cat==='mismatch'?'#ff7b76':(i%2?'#324961':'#24374a');
      const sw=activeSlot.idx===s.idx?35:27;
      segs+=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="${Math.max(1,len-2).toFixed(2)} ${(circ-len+2).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" data-mi-didx="${s.idx}" style="cursor:pointer"><title>${esc(s.title)} (${s.dur}초)</title></circle>`;
      offset+=len;
    });
    const angle=((st.sec/data.totalSec)*360-90)*Math.PI/180;
    const nx=cx+Math.cos(angle)*60,ny=cy+Math.sin(angle)*60;
    const dioSec=data.slots.filter(s=>s.cat==='diorama').reduce((a,s)=>a+s.dur,0);
    const banSec=data.totalSec-dioSec;
    const dioPct=(dioSec/data.totalSec*100).toFixed(1);
    const banPct=(100-Number(dioPct)).toFixed(1);
    return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#162420" stroke-width="27"/>${segs}
      <circle cx="${cx}" cy="${cy}" r="56" fill="#0d1715" stroke="#283a35" stroke-width="1.5"/>
      <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#fde68a" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="${cx}" cy="${cy}" r="4" fill="#fde68a"/>
      <text x="${cx}" y="${cy-9}" text-anchor="middle" fill="#5ef0dd" font-size="22" font-weight="800">${dioPct}%</text>
      <text x="${cx}" y="${cy+11}" text-anchor="middle" fill="#e8f4f1" font-size="11.5" font-weight="700">디오라마 ${dioSec}초</text>
      <text x="${cx}" y="${cy+26}" text-anchor="middle" fill="#9eb5af" font-size="10.5">배너 ${banSec}초 (${banPct}%)</text>`;
  }
  const items=[];
  for(let k=0;k<sim.rep;k++){items.push({dur:16,col:'#2fd9c4',lbl:'시안A 16초'});items.push({dur:40,col:'#18a898',lbl:'시안B 40초'});}
  for(let b=0;b<sim.bcnt;b++){items.push({dur:sim.bdur,col:b%2?'#324961':'#24374a',lbl:`배너${b+1} ${sim.bdur}초`});}
  items.forEach(it=>{
    const len=(it.dur/sim.tot)*circ;
    segs+=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.col}" stroke-width="29" stroke-dasharray="${Math.max(1,len-2).toFixed(2)} ${(circ-len+2).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(it.lbl)}</title></circle>`;
    offset+=len;
  });
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#162420" stroke-width="29"/>${segs}
    <circle cx="${cx}" cy="${cy}" r="56" fill="#0d1715" stroke="#2f8b80" stroke-width="1.5"/>
    <text x="${cx}" y="${cy-9}" text-anchor="middle" fill="#f6cf63" font-size="22" font-weight="800">${sim.ratio.toFixed(1)}%</text>
    <text x="${cx}" y="${cy+11}" text-anchor="middle" fill="#e8f4f1" font-size="11.5" font-weight="700">가상 ${sim.dioSec}초</text>
    <text x="${cx}" y="${cy+26}" text-anchor="middle" fill="#9eb5af" font-size="10.5">배너 ${sim.banSec}초 / 총 ${sim.tot}초</text>`;
}

function miniDonutInner(dioSec,totSec,color){
  const cx=60,cy=60,r=44,circ=2*Math.PI*r,len=(dioSec/totSec)*circ,pct=(dioSec/totSec*100).toFixed(1);
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#283d52" stroke-width="16"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="16" stroke-dasharray="${len.toFixed(2)} ${(circ-len).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>
    <circle cx="${cx}" cy="${cy}" r="32" fill="#0d1715"/>
    <text x="${cx}" y="${cy+5}" text-anchor="middle" fill="${color}" font-size="14" font-weight="800">${pct}%</text>`;
}

function timelineInner(events,day,minute){
  const byId=id=>events.find(e=>e.id===id);
  const rows=[
    {d:1,lbl:'월~금',items:[byId('monfri'),byId('eve'),byId('lunch')].filter(Boolean)},
    {d:6,lbl:'토요일',items:[byId('sat'),byId('lunch')].filter(Boolean)},
    {d:0,lbl:'일요일',items:[byId('sun'),byId('lunch')].filter(Boolean)},
    {d:-1,lbl:'2028~',items:[byId('future')].filter(Boolean)},
  ];
  const axis=[0,3,6,9,12,15,18,21,24].map(h=>`<span style="left:${(h/24*100).toFixed(2)}%">${String(h).padStart(2,'0')}</span>`).join('');
  const curLeft=pctOfDay(minute);
  return `<div class="mi-tl-axis">${axis}</div>`+rows.map(r=>{
    const blks=r.items.map(e=>{
      const cls=e.kind==='dio'?'mi-tl-dio':e.kind==='lunch'?'mi-tl-lunch':e.kind==='eve'?'mi-tl-eve':'mi-tl-future';
      const left=pctOfDay(e.start),width=Number(((e.end-e.start)/1440*100).toFixed(2));
      const titleTxt=`${esc(e.label)} · ${esc(e.name)} · 우선순위 ${esc(e.prio)} (${fmtMin(e.start)}~${fmtMin(e.end)})`;
      if(e.kind==='dio'){
        const outer=`<span class="mi-c-dio mi-tl-outer" style="left:${(left+width+0.9).toFixed(2)}%">${fmtMin(e.end)}</span>`;
        return `<button type="button" class="mi-tl-blk ${cls}" style="left:${left}%;width:${width}%;justify-content:flex-start;padding:0 5px" data-mi-jday="${r.d>=0?r.d:1}" data-mi-jmin="${Math.min(e.end-10,e.start+15)}" title="${titleTxt}"><span>${fmtMin(e.start)}</span></button>${outer}`;
      }
      if(e.kind==='future'){
        return `<button type="button" class="mi-tl-blk ${cls}" style="left:${left}%;width:${width}%" data-mi-jday="1" data-mi-jmin="600" title="${titleTxt}" aria-label="2028 잠복 일정"></button><span class="mi-c-future mi-tl-outer" style="left:${(left+width+1).toFixed(2)}%">2028-07-18~ 잠복 (09:30~11:30 · 순위1)</span>`;
      }
      return `<button type="button" class="mi-tl-blk ${cls}" style="left:${left}%;width:${width}%;padding:0" data-mi-jday="${r.d}" data-mi-jmin="${Math.min(e.end-10,e.start+10)}" title="${titleTxt}">${e.kind==='lunch'?'점':'저'}</button>`;
    }).join('');
    const cursor=r.d===day?`<div class="mi-tl-cur" style="left:${curLeft}%"></div>`:'';
    return `<div class="mi-tl-row"><div class="mi-tl-lbl">${esc(r.lbl)}</div><div class="mi-tl-track">${blks}${cursor}</div></div>`;
  }).join('')+`<div class="mi-tl-legend"><span><strong class="mi-c-dio">■</strong> 디오라마 합본</span><span><strong class="mi-c-lunch">점</strong> 점심 덮어쓰기(13:00~14:00 · 순위6)</span><span><strong class="mi-c-eve">저</strong> 저녁 덮어쓰기(18:00~18:30 · 순위4)</span></div>`;
}

function html(data,st){
  if(!validateSnapshot(data))return '<div class="card"><div class="empty">매직인포 스냅샷 형식이 올바르지 않습니다.</div></div>';
  const state=Object.assign({day:1,minute:660,sec:12,playing:false,donutMode:'now',labOpen:true,rep:1,bdur:30,bcnt:6,toast:''},st||{});
  const slot=slotAt(data.slots,data.totalSec,state.sec);
  const ev=activeEvent(data.events,state.day,state.minute);
  const sim=calcSim(state.rep,state.bdur,state.bcnt);
  const dioSec=data.slots.filter(s=>s.cat==='diorama').reduce((a,s)=>a+s.dur,0);
  const banSec=data.totalSec-dioSec;
  const dioPct=(dioSec/data.totalSec*100).toFixed(1);
  const banPct=(100-Number(dioPct)).toFixed(1);

  const badgeCls=!ev?'mi-b-gray':ev.kind!=='dio'?'mi-b-gold':slot.cat==='mismatch'?'mi-b-red':'mi-b-mint';
  const badgeTxt=!ev?'● 종료':ev.kind!=='dio'?'● 덮어쓰기':slot.cat==='mismatch'?'● 불일치 구간':'● ON AIR';
  const titleTxt=ev?(ev.kind==='dio'?slot.title:ev.name):'송출 종료 시간';
  const descTxt=ev?`${ev.label} · 우선순위 ${ev.prio} · ${slot.desc}`:'현재 요일 운영 시간 외 구간임 (재개: 다음날 09:30)';

  let labBar='';
  for(let r=0;r<sim.rep;r++){
    labBar+=`<div class="mi-seg dio" style="width:${(16/sim.tot*100).toFixed(2)}%"><span>시안A</span><small>16s</small></div>`;
    labBar+=`<div class="mi-seg dio alt" style="width:${(40/sim.tot*100).toFixed(2)}%"><span>시안B</span><small>40s</small></div>`;
  }
  for(let b=0;b<sim.bcnt;b++){
    labBar+=`<div class="mi-seg ban${b%2?' alt':''}" style="width:${(sim.bdur/sim.tot*100).toFixed(2)}%"><span>배너${b+1}</span><small>${sim.bdur}s</small></div>`;
  }

  return `<div class="card mi-wrap" data-magicinfo-panel>
    <div class="mi-head">
      <h2>📺 매직인포 디오라마 현황판 <span class="sub">원장 전용 · 1+2+5 통합안</span></h2>
      <div class="mi-head-meta">
        <span class="mi-badge mi-b-mint">서버 ${esc(data.version)}판</span>
        <span class="mi-badge mi-b-gray">읽기 전용 스냅샷 · 직접 연결 차단</span>
        <span>기준: ${esc(syncedLabel(data.syncedAt))}</span>
      </div>
    </div>

    <div class="mi-preset-row">
      <span class="mi-preset-lbl">빠른 시각 점프:</span>
      <button type="button" class="mi-chip" data-mi-now>지금 시각</button>
      <button type="button" class="mi-chip${state.day===1&&state.minute===660&&state.sec===12?' on':''}" data-mi-preset="1,660,12">11:00 기본(시안A)</button>
      <button type="button" class="mi-chip${state.day===1&&state.minute===660&&state.sec===34?' on':''}" data-mi-preset="1,660,34">11:00 시안B</button>
      <button type="button" class="mi-chip${state.day===1&&state.minute===800&&state.sec===20?' on':''}" data-mi-preset="1,800,20">13:20 점심</button>
      <button type="button" class="mi-chip${state.day===1&&state.minute===1090&&state.sec===20?' on':''}" data-mi-preset="1,1090,20">18:10 저녁</button>
      <button type="button" class="mi-chip${state.day===6&&state.minute===1050&&state.sec===0?' on':''}" data-mi-preset="6,1050,0">토 17:30 종료</button>
      <button type="button" class="mi-chip${state.day===1&&state.minute===660&&state.sec===100?' on':''}" data-mi-preset="1,660,100">슬롯4 불일치</button>
    </div>

    <div class="mi-hero">
      <div class="mi-box">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <span class="mi-badge ${badgeCls}">${badgeTxt}</span>
            <span class="mi-muted" style="font-size:11.5px;font-weight:700">${esc(dayLabel(state.day))} ${fmtMin(state.minute)}</span>
          </div>
          <div class="mi-clock-row"><span class="mi-clock">${fmtSec(state.sec)}</span><span class="mi-clock-tot">/ ${fmtSec(data.totalSec)}</span></div>
          <div class="mi-title">${esc(titleTxt)}</div>
          <div class="mi-desc">${esc(descTxt)}</div>
        </div>
        <div>
          <div class="mi-day-row">
            <button type="button" class="mi-chip${state.day===1?' on':''}" data-mi-day="1">평일</button>
            <button type="button" class="mi-chip${state.day===6?' on':''}" data-mi-day="6">토요일</button>
            <button type="button" class="mi-chip${state.day===0?' on':''}" data-mi-day="0">일요일</button>
          </div>
          <label class="mi-range-lbl">시각 슬라이더: <strong>${fmtMin(state.minute)}</strong>
            <input type="range" class="mi-range" data-mi-min min="480" max="1260" step="10" value="${state.minute}">
          </label>
        </div>
        <div class="mi-transport">
          <button type="button" class="mi-chip" data-mi-prev>◀ 이전</button>
          <button type="button" class="mi-chip on" data-mi-play>${state.playing?'⏸ 일시정지':'▶ 재생'}</button>
          <button type="button" class="mi-chip" data-mi-next>다음 ▶</button>
        </div>
      </div>

      <div class="mi-donut-card">
        <div class="mi-donut-toggle">
          <button type="button" class="mi-chip${state.donutMode==='now'?' on':''}" data-mi-donut="now">현재 ${dioPct}%</button>
          <button type="button" class="mi-chip${state.donutMode==='sim'?' gold-on':''}" data-mi-donut="sim">실험 ${sim.ratio.toFixed(1)}%</button>
        </div>
        <svg class="mi-donut-svg" viewBox="0 0 240 240" aria-label="236초 원형 루프 시계판">${donutInner(data,slot,state,sim)}</svg>
        <div class="mi-donut-cap">${state.donutMode==='now'?'구간을 누르면 오른쪽 4×1 화면과<br>아래 루프 바가 동시에 이동함':'실험실 슬라이더 조정 결과 미리보기<br>(서버에는 반영되지 않음)'}</div>
      </div>

      <div class="mi-wall">${wallInner(slot,ev,data.slots.length)}</div>
    </div>

    <div>
      <div class="mi-loop-head">
        <span><strong>${esc(data.playlistName)} · ${fmtSec(data.totalSec)} 루프</strong> (원형 시계·모니터와 양방향 연동)</span>
        <span>디오라마 <strong class="mi-c-dio">${dioSec}초 (${dioPct}%)</strong> · 정지 배너 <strong class="mi-c-blue">${banSec}초 (${banPct}%)</strong></span>
      </div>
      <div class="mi-loop-bar">${loopBarInner(data.slots,data.totalSec,slot.idx)}</div>
    </div>

    <div class="mi-bottom">
      <div class="mi-sub">
        <div class="mi-sub-ttl">24시간 요일별 편성표 (우선순위 겹침 · 클릭 시 시각 이동)</div>
        ${timelineInner(data.events,state.day,state.minute)}
      </div>
      <div class="mi-sub">
        <div class="mi-sub-ttl">이상 진단 경고 (확인된 4건 + 잠복 1건)</div>
        ${data.alerts.map(a=>`<div class="mi-alert ${esc(a.sev)}"><strong>[${esc(a.code)}] ${esc(a.title)}</strong><div class="mi-alert-d">${esc(a.detail)}</div></div>`).join('')}
      </div>
    </div>

    <div class="mi-lab">
      <div class="mi-lab-head">
        <div class="mi-lab-left">
          <span class="mi-lab-title">가상 비중 실험실 (5안 슬라이더 통합)</span>
          <span class="mi-badge mi-b-mint">가상 결과: 디오라마 ${sim.ratio.toFixed(1)}%</span>
          <span class="mi-badge mi-b-gray">로컬 가상 계산 · 서버 미반영</span>
        </div>
        <button type="button" class="mi-chip" data-mi-lab-toggle>${state.labOpen?'▲ 실험실 접기':'▼ 실험실 펼치기'}</button>
      </div>
      <div class="mi-lab-body${state.labOpen?'':' collapsed'}">
        <div class="mi-lab-grid">
          <div>
            <div class="mi-lab-sliders">
              <div class="mi-sbox">디오라마(A+B) 반복: <strong class="mi-c-dio">${sim.rep}회</strong><input type="range" data-mi-rep min="1" max="3" step="1" value="${sim.rep}"></div>
              <div class="mi-sbox">정지 배너 장당 시간: <strong class="mi-c-blue">${sim.bdur}초</strong><input type="range" data-mi-bdur min="5" max="30" step="5" value="${sim.bdur}"></div>
              <div class="mi-sbox">표시할 정지 배너 수: <strong class="mi-c-blue">${sim.bcnt}장</strong><input type="range" data-mi-bcnt min="0" max="6" step="1" value="${sim.bcnt}"></div>
            </div>
            <div class="mi-loop-bar" style="height:36px">${labBar}</div>
            <div class="mi-lab-foot">
              <span>총 ${fmtSec(sim.tot)} (${sim.tot}초) · 디오라마 ${sim.dioSec}초 / 배너 ${sim.banSec}초</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                ${state.toast?`<span class="mi-toast">✓ ${esc(state.toast)}</span>`:''}
                <button type="button" class="mi-chip" data-mi-reset>현재값 복원</button>
                <button type="button" class="mi-chip on" data-mi-copy>변경 요청 문구 복사</button>
              </div>
            </div>
          </div>
          <div class="mi-cmp-donuts">
            <div><svg width="110" height="110" viewBox="0 0 120 120" aria-label="현재 비율">${miniDonutInner(dioSec,data.totalSec,'#5ef0dd')}</svg><div class="mi-mini-lbl">현재 (${dioSec}/${data.totalSec}초)</div></div>
            <div class="mi-mini-arr">→</div>
            <div><svg width="110" height="110" viewBox="0 0 120 120" aria-label="가상 결과">${miniDonutInner(sim.dioSec,sim.tot,sim.ratio>=50?'#5ef0dd':'#f6cf63')}</svg><div class="mi-mini-lbl">가상 (${sim.dioSec}/${sim.tot}초)</div></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

async function load(ctx,fetchFn){
  if(!allowed(ctx))return {data:null,error:'owner_only'};
  const f=fetchFn||(typeof root.fetch==='function'?root.fetch.bind(root):null);
  if(!f)return {data:null,error:'fetch_unavailable'};
  let data=null,errMsg='';
  try{
    const res=await f(SNAPSHOT_URL,{cache:'no-store'});
    if(!res||!res.ok)throw new Error('HTTP '+(res?res.status:'error'));
    const json=await res.json();
    if(!validateSnapshot(json))throw new Error('스냅샷 형식 오류');
    data=json;
  }catch(e){
    errMsg=e?.message||'스냅샷 조회 실패';
  }
  if(ctx.sb&&typeof ctx.sb.from==='function'){
    try{
      const {data:ov,error}=await ctx.sb.from('app_settings').select('value').eq('key','magicinfo.snapshot_override').maybeSingle();
      if(!error&&ov&&ov.value){
        const parsed=typeof ov.value==='string'?JSON.parse(ov.value):ov.value;
        if(validateSnapshot(parsed))data=parsed;
      }
    }catch(_){}
  }
  return data?{data,error:null}:{data:null,error:errMsg||'스냅샷 없음'};
}

let activeTimer=null,renderSeq=0;
function stopTimer(){if(activeTimer){clearInterval(activeTimer);activeTimer=null;}}

async function render(target,ctx){
  stopTimer();
  const seq=++renderSeq;
  if(!allowed(ctx)){
    if(target)target.innerHTML='<div class="card"><div class="empty">원장 전용입니다.</div></div>';
    return;
  }
  ensureStyle();
  if(target)target.innerHTML='<div class="card"><div class="empty">매직인포 현황판을 불러오는 중입니다…</div></div>';
  const res=await load(ctx);
  if(seq!==renderSeq)return;
  if(typeof ctx.isActive==='function'&&!ctx.isActive())return;
  if(!res.data){
    if(target)target.innerHTML=`<div class="card"><div class="empty">매직인포 스냅샷을 불러오지 못했습니다: ${esc(res.error)}</div></div>`;
    return;
  }
  const data=res.data;
  const st={day:1,minute:660,sec:12,playing:false,donutMode:'now',labOpen:true,rep:1,bdur:30,bcnt:6,toast:''};
  const copyPlan=()=>{
    const sim=calcSim(st.rep,st.bdur,st.bcnt);
    const txt=`매직인포 디오라마 비중 변경 요청: 디오라마(A+B) ${sim.rep}회, 정지 배너 ${sim.bcnt}장 × ${sim.bdur}초 (가상 결과 ${sim.ratio.toFixed(1)}%)`;
    const done=()=>{st.toast='복사됨';draw();setTimeout(()=>{if(seq===renderSeq){st.toast='';draw();}},1600);};
    if(typeof navigator!=='undefined'&&navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(txt).then(done).catch(done);
    }else done();
  };
  const draw=()=>{
    if(seq!==renderSeq)return;
    if(typeof ctx.isActive==='function'&&!ctx.isActive()){stopTimer();return;}
    target.innerHTML=html(data,st);
    const panel=target.querySelector?target.querySelector('[data-magicinfo-panel]'):null;
    if(!panel||typeof panel.addEventListener!=='function')return;
    panel.addEventListener('click',e=>{
      const btn=e.target&&e.target.closest?e.target.closest('button,circle[data-mi-didx]'):null;
      if(!btn)return;
      if(btn.hasAttribute('data-mi-now')){const n=kstNow();st.day=n.day;st.minute=n.minute;st.sec=n.secOfDay%data.totalSec;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-preset')){const [d,m,s]=btn.getAttribute('data-mi-preset').split(',').map(Number);st.day=d;st.minute=m;st.sec=s;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-day')){st.day=Number(btn.getAttribute('data-mi-day'));draw();}
      else if(btn.hasAttribute('data-mi-prev')){const cur=slotAt(data.slots,data.totalSec,st.sec).idx;st.sec=data.slots[(cur+data.slots.length-1)%data.slots.length].start+2;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-next')){const cur=slotAt(data.slots,data.totalSec,st.sec).idx;st.sec=data.slots[(cur+1)%data.slots.length].start+2;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-play')){
        st.playing=!st.playing;
        if(st.playing){
          stopTimer();
          activeTimer=setInterval(()=>{
            const alive=seq===renderSeq&&(typeof ctx.isActive!=='function'||ctx.isActive())&&(!target.isConnected||target.querySelector('[data-magicinfo-panel]'));
            if(!alive){stopTimer();st.playing=false;return;}
            st.sec=(st.sec+1)%data.totalSec;
            draw();
          },1000);
        }else stopTimer();
        draw();
      }
      else if(btn.hasAttribute('data-mi-donut')){st.donutMode=btn.getAttribute('data-mi-donut');draw();}
      else if(btn.hasAttribute('data-mi-sidx')){st.sec=data.slots[Number(btn.getAttribute('data-mi-sidx'))].start+2;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-didx')){st.sec=data.slots[Number(btn.getAttribute('data-mi-didx'))].start+2;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-jday')){st.day=Number(btn.getAttribute('data-mi-jday'));st.minute=Number(btn.getAttribute('data-mi-jmin'));draw();}
      else if(btn.hasAttribute('data-mi-lab-toggle')){st.labOpen=!st.labOpen;draw();}
      else if(btn.hasAttribute('data-mi-reset')){st.rep=1;st.bdur=30;st.bcnt=6;st.donutMode='now';draw();}
      else if(btn.hasAttribute('data-mi-copy')){copyPlan();}
    });
    panel.addEventListener('input',e=>{
      const t=e.target;if(!t||!t.hasAttribute)return;
      if(t.hasAttribute('data-mi-min')){st.minute=Number(t.value);draw();}
      else if(t.hasAttribute('data-mi-rep')){st.rep=Number(t.value);st.donutMode='sim';draw();}
      else if(t.hasAttribute('data-mi-bdur')){st.bdur=Number(t.value);st.donutMode='sim';draw();}
      else if(t.hasAttribute('data-mi-bcnt')){st.bcnt=Number(t.value);st.donutMode='sim';draw();}
    });
  };
  draw();
}

const api={allowed,kstNow,activeEvent,slotAt,calcSim,validateSnapshot,html,load,render,stopTimer};
root.MagicInfoUi=api;
if(typeof module==='object'&&module&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
