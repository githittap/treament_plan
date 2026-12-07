/* 수기 출퇴근 검토: 체크해서 한 번에 승인 */
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const hr=fs.readFileSync(path.join(__dirname,'..','hr.html'),'utf8').replace(/\r\n/g,'\n');
const block=hr.match(/\/\* manual-bulk:test-start \*\/[\s\S]*?\/\* manual-bulk:test-end \*\//)[0];
function make({fail={},throws={},ok=true,reviewer=true}={}){
  const boxes=[1,2,3].map(id=>({value:String(id),checked:false,disabled:false,dataset:{label:'직원'+id}})),nodes={'#manualBulkBtn':{disabled:true,textContent:''},'#manualBulkAll':{checked:false,indeterminate:false}};
  const c={calls:[],alerts:[],status:[],renders:0,confirms:0,boxes,nodes,document:{querySelectorAll:()=>boxes},$:s=>nodes[s],hubT:(k,d,v)=>v?d.replace(/\{([a-z]+)\}/g,(m,n)=>v[n]):d,
    confirm:()=>{c.confirms++;return ok;},alert:s=>c.alerts.push(s),setStatus:s=>c.status.push(s),render:()=>{c.renders++;},manualAttendanceReviewer:()=>reviewer,
    sb:{rpc:async(fn,a)=>{c.calls.push([fn,a.p_id,a.p_action]);if(throws[a.p_id])throw new Error('끊김');return {error:fail[a.p_id]?{message:fail[a.p_id]}:null};}}};
  vm.createContext(c);vm.runInContext(block,c);return c;
}
test('전체 체크·일부 체크에 따라 단추 글과 켜짐이 바뀐다',()=>{
  const c=make();c.manualBulkToggle(true);
  assert.ok(c.boxes.every(b=>b.checked));assert.equal(c.nodes['#manualBulkBtn'].textContent,'체크한 3건 승인');assert.equal(c.nodes['#manualBulkBtn'].disabled,false);assert.equal(c.nodes['#manualBulkAll'].checked,true);
  c.boxes[0].checked=false;c.manualBulkSync();assert.equal(c.nodes['#manualBulkAll'].indeterminate,true);
  c.manualBulkToggle(false);assert.equal(c.nodes['#manualBulkBtn'].disabled,true);
});
test('체크한 것만 한 번 확인하고 승인한다',async()=>{
  const c=make();c.boxes[0].checked=c.boxes[2].checked=true;await c.approveManualChecked();
  assert.deepEqual(c.calls,[['review_manual_attendance',1,'approve'],['review_manual_attendance',3,'approve']]);assert.equal(c.confirms,1);assert.equal(c.alerts.length,0);assert.equal(c.status.at(-1),'saved');assert.equal(c.renders,1);
});
test('하나가 실패하거나 끊겨도 나머지는 계속하고 실패한 건만 알린다',async()=>{
  const c=make({fail:{1:'막힘'},throws:{2:true}});c.manualBulkToggle(true);await c.approveManualChecked();
  assert.equal(c.calls.length,3);assert.match(c.alerts[0],/1건 승인, 2건 실패[\s\S]*직원1 — 막힘[\s\S]*직원2 — 끊김/);assert.equal(c.status.at(-1),'error');assert.equal(c.renders,1);
});
test('취소·권한 없음·체크 없음이면 아무것도 안 하고, 두 번 눌러도 한 번만 돈다',async()=>{
  for(const o of [{ok:false},{reviewer:false}]){const c=make(o);c.manualBulkToggle(true);await c.approveManualChecked();assert.equal(c.calls.length,0);}
  const none=make();await none.approveManualChecked();assert.equal(none.confirms,0);
  const c=make();c.manualBulkToggle(true);await Promise.all([c.approveManualChecked(),c.approveManualChecked()]);assert.equal(c.calls.length,3);
});
test('체크 칸은 승인할 수 있는 남의 건에만 있다',()=>{
  assert.match(hr,/<td class="manual-bulk">\$\{r\.user_id!==ME\.id&&\(r\.status==='대기'\|\|r\.status==='실장승인'\)\?`<input type="checkbox" class="manual-bulk-check"/);
});
test('검토표는 승인 안 한 것을 개수 제한 없이 모두 먼저 보이고 처리된 최근 것을 뒤에 붙인다',()=>{
  const assert=require('node:assert/strict'),vm=require('node:vm'),src=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','hr.html'),'utf8'),c={};vm.createContext(c);vm.runInContext(src.match(/^function manualReviewRows.*$/m)[0],c);
  const wait=Array.from({length:268},(_,i)=>({id:i+1,status:'대기'})),out=c.manualReviewRows(wait,[{id:268,status:'대기'},{id:300,status:'원장확정'},{id:301,status:'실장승인'}]);
  assert.equal(out.length,269);assert.equal(out[0].id,1);assert.equal(out.at(-1).id,300);
  assert.match(src,/fetchAttendancePages\(\(\)=>sb\.from\('attendance_manual_entries'\)\.select\('\*'\)\.in\('status',\['대기','실장승인'\]\)/);
});
