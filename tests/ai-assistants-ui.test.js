const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const js=read('ai-assistants.js');
function helpers(){
  const block=js.match(/\/\* ai-assistants:test-start \*\/[\s\S]*?\/\* ai-assistants:test-end \*\//)?.[0];
  assert.ok(block,'ai-assistants.js에 순수 helper 블록이 없습니다.');
  const c={};
  vm.createContext(c);
  vm.runInContext(block+';this.h={escAi,aiHasUsageGuide,aiParseUsageGuide,aiUsageGuideHtml,aiInsertGuideTemplate,AI_GUIDE_SPLIT_DEFAULT,AI_GUIDE_SPLIT_MIN,AI_GUIDE_SPLIT_MAX,aiClampGuideSplitPct,aiRoleLabel,aiProviderLabel,aiWon,aiWonLabel,aiModelPriceLabel,aiGroupModelsByProvider,aiAssistantFormErrors,aiChatInputError,aiDisplayContent,aiTranscriptPreview,aiErrorMessage,aiAdminAssistantReady,aiUsageSummarize,aiNormalizeInvokeError,aiUnwrapInvoke,aiWriteErrorMessage,aiIsStaleResponse,aiUserChanged,aiHistoryForRequest,aiConversationTooLong,aiCostSummaryLabel,aiHelpSectionsFor,aiHelpErrorRows,AI_HELP_SECTIONS,AI_HELP_EXAMPLES,AI_ERROR_MESSAGES,aiCsvFileName,aiCsvBlocks,aiPhotoNotice,aiProviderKeyBadge,AI_MAX_IMAGES,aiIsImageFile,aiExtractClipboardImages,aiDataTransferHasFiles,aiExtractDroppedImages};',c);
  return c.h;
}

test('v2 화면은 대화록·웹검색·사진·시작 문장·회사 관리·CSV를 제공하고 저장 안내를 표시하지 않는다',()=>{
  assert.match(js,/key:'transcripts',label:/);
  assert.match(js,/id="aiFWebSearch"/);
  assert.match(js,/id="aiPhotos"/);
  assert.match(js,/data-ai-starter-input/);
  assert.match(js,/회사 목록/);
  assert.match(js,/data-ai-csv/);
  assert.doesNotMatch(js,/대화는 저장되지 않아요|대화 내용은 업무 확인을 위해 저장되며 원장만 볼 수 있어요/);
  assert.doesNotMatch(js,/업무 확인을 위해 저장되며 원장만 볼 수 있어요/);
  assert.doesNotMatch(js,/사용 기록으로 남고|원장이 볼 수 있어요/); // 원장 지시 10-01 — 직원 화면에 기록·열람 안내 문구 없음
});

test('역할 이름 바꾸기: 4개 역할을 한국어로, 모르는 값은 그대로 돌려준다',()=>{
  const h=helpers();
  assert.equal(h.aiRoleLabel('staff'),'직원');
  assert.equal(h.aiRoleLabel('manager'),'매니저');
  assert.equal(h.aiRoleLabel('chief'),'실장');
  assert.equal(h.aiRoleLabel('owner'),'원장');
  assert.equal(h.aiRoleLabel('weird'),'weird');
  assert.equal(h.aiRoleLabel(''),'');
});

test('원화 가격 표시: 1달러=1,500원 고정 환산이고 모르면 "모름"이다',()=>{
  const h=helpers();
  assert.equal(h.aiWon(1),1500);
  assert.equal(h.aiWon(2.5),3750);
  assert.equal(h.aiWon(null),null);
  assert.equal(h.aiWon(undefined),null);
  assert.equal(h.aiWon('abc'),null);
  assert.equal(h.aiWonLabel(4),'₩6,000');
  assert.equal(h.aiWonLabel(null),'모름');
  const label=h.aiModelPriceLabel({price_in_usd_per_mtok:2,price_out_usd_per_mtok:10});
  assert.equal(label,'입력 ₩3,000/출력 ₩15,000 (100만 토큰당)');
  assert.equal(h.aiModelPriceLabel({price_in_usd_per_mtok:null,price_out_usd_per_mtok:null}),'입력 모름/출력 모름 (100만 토큰당)');
});

test('모델 회사별 묶기: 설계서 회사 순서대로 묶고 꺼진 모델은 기본으로 뺀다',()=>{
  const h=helpers();
  const models=[
    {id:'m1',provider:'openai',model_id:'gpt-6-sol',label:'GPT-6 Sol',enabled:true},
    {id:'m2',provider:'anthropic',model_id:'claude-opus-5-5',label:'Claude Opus 5.5',enabled:true},
    {id:'m3',provider:'anthropic',model_id:'claude-haiku-4-5',label:'Claude Haiku 4.5',enabled:false},
    {id:'m4',provider:'deepseek',model_id:'deepseek-flash',label:'DeepSeek Flash',enabled:true},
  ];
  const onlyEnabled=[...h.aiGroupModelsByProvider(models)];
  assert.deepEqual(onlyEnabled.map(g=>g.provider),['anthropic','openai','deepseek']);
  assert.equal(onlyEnabled[0].models.length,1);
  assert.equal(onlyEnabled[0].models[0].id,'m2');
  const all=[...h.aiGroupModelsByProvider(models,{onlyEnabled:false})];
  const anthropicGroup=all.find(g=>g.provider==='anthropic');
  assert.equal(anthropicGroup.models.length,2);
  const unknown=[...h.aiGroupModelsByProvider([{id:'m5',provider:'xai',model_id:'grok',label:'Grok',enabled:true}])];
  assert.equal(unknown[0].provider,'xai');
  assert.equal(unknown[0].label,'xai');
});

test('양식 검사: 이름·참고자료·답 길이·생각 깊이·보이는 역할을 확인한다',()=>{
  const h=helpers();
  assert.deepEqual([...h.aiAssistantFormErrors({name:'리뷰 답글',visible_roles:['staff']})],[]);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'',visible_roles:['staff']})],['이름을 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'a'.repeat(41),visible_roles:['staff']})],['이름은 40자 이하로 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',knowledge:'a'.repeat(60001),visible_roles:['staff']})],['참고자료는 60,000자 이하로 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',max_output_tokens:100,visible_roles:['staff']})],['답 최대 길이는 256~32,000 사이로 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',max_output_tokens:40000,visible_roles:['staff']})],['답 최대 길이는 256~32,000 사이로 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',effort:'extreme',visible_roles:['staff']})],['생각 깊이 값이 올바르지 않습니다.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',visible_roles:[]})],['보이는 역할을 하나 이상 고르세요.']);
  const many=[...h.aiAssistantFormErrors({name:'',max_output_tokens:1,visible_roles:[]})];
  assert.equal(many.length,3);
});

test('채팅 입력 검사: 빈 값·너무 긴 값을 걸러낸다',()=>{
  const h=helpers();
  assert.equal(h.aiChatInputError('  '),'보낼 말을 입력하세요.');
  assert.equal(h.aiChatInputError('안녕하세요'),'');
  assert.equal(h.aiChatInputError('a'.repeat(8001)),'한 번에 8,000자까지 보낼 수 있어요. 나눠서 보내 주세요.');
  assert.equal(h.aiChatInputError('a'.repeat(8000)),'');
});

test('오류 문장 고르기: error_kind마다 쉬운 한국어 문장, 모르는 값은 기본 문장',()=>{
  const h=helpers();
  assert.equal(h.aiErrorMessage('model_not_set'),'원장이 아직 이 도우미의 AI를 고르지 않았어요.');
  assert.equal(h.aiErrorMessage('rate_limited'),'짧은 시간에 너무 많이 요청했어요. 잠시 후 다시 시도해 주세요.');
  assert.equal(h.aiErrorMessage('provider_not_configured'),'이 AI 회사 연결이 아직 준비되지 않았어요.');
  assert.equal(h.aiErrorMessage('never_seen_before'),'오류가 있었어요. 잠시 후 다시 시도해 주세요.');
  assert.equal(h.aiErrorMessage(undefined),'오류가 있었어요. 잠시 후 다시 시도해 주세요.');
});

test('도우미 준비 여부: 모델이 없거나 꺼져 있으면 false',()=>{
  const h=helpers();
  const modelsById={m1:{id:'m1',enabled:true},m2:{id:'m2',enabled:false}};
  assert.equal(h.aiAdminAssistantReady({model_ref:'m1'},modelsById),true);
  assert.equal(h.aiAdminAssistantReady({model_ref:'m2'},modelsById),false);
  assert.equal(h.aiAdminAssistantReady({model_ref:null},modelsById),false);
  assert.equal(h.aiAdminAssistantReady({model_ref:'m9'},modelsById),false);
  assert.equal(h.aiAdminAssistantReady(null,modelsById),false);
});

test('사용 기록 합산: 날짜·도우미·직원·모델별로 건수·토큰·금액을 더한다',()=>{
  const h=helpers();
  const rows=[
    {created_at:'2026-09-28T01:00:00+00:00',assistant_name:'리뷰 답글',user_name:'김직원',provider:'anthropic',model_id:'claude-sonnet-5-5',input_tokens:100,output_tokens:50,est_cost_usd:0.01},
    {created_at:'2026-09-28T02:00:00+00:00',assistant_name:'리뷰 답글',user_name:'김직원',provider:'anthropic',model_id:'claude-sonnet-5-5',input_tokens:200,output_tokens:80,est_cost_usd:0.02},
    {created_at:'2026-09-27T09:00:00+00:00',assistant_name:'공지 요약',user_name:'박실장',provider:'openai',model_id:'gpt-6-sol',input_tokens:50,output_tokens:20,est_cost_usd:null},
  ];
  const s=h.aiUsageSummarize(rows);
  assert.equal(s.totalCount,3);
  assert.equal(s.totalInput,350);
  assert.equal(s.totalOutput,150);
  assert.ok(Math.abs(s.totalCostUsd-0.03)<1e-9);
  assert.equal(s.totalCostWon,45);
  assert.deepEqual([...s.byDate].map(r=>r.key),['2026-09-28','2026-09-27']);
  assert.equal(s.byDate[0].count,2);
  const byAssistant=Object.fromEntries([...s.byAssistant].map(r=>[r.key,r]));
  assert.equal(byAssistant['리뷰 답글'].count,2);
  assert.equal(byAssistant['리뷰 답글'].input_tokens,300);
  assert.equal(byAssistant['공지 요약'].count,1);
  const byUser=Object.fromEntries([...s.byUser].map(r=>[r.key,r]));
  assert.equal(byUser['김직원'].count,2);
  const byModel=Object.fromEntries([...s.byModel].map(r=>[r.key,r]));
  assert.equal(byModel['anthropic / claude-sonnet-5-5'].count,2);
  assert.equal(h.aiUsageSummarize([]).totalCount,0);
  assert.equal(h.aiUsageSummarize(null).totalCount,0);
});

test('hr.html 연결: TABS·MENU에 ai 탭이 있고 render()가 window.AIAssistants.render를 부른다',()=>{
  const html=read('hr.html');
  assert.match(html,/\{key:'ai',\s*label:'🤖 AI 도우미',roles:\['staff','manager','chief','owner'\]\}/);
  assert.match(html,/\{kind:'tab',\s*key:'ai',\s*children:\[\]\}/);
  assert.match(html,/TAB==='ai'\)\{if\(window\.AIAssistants\)await window\.AIAssistants\.render\(m,\{sb,me:ME\}\)/);
  assert.match(html,/<script src="ai-assistants\.js\?v=\d+"><\/script>/);
});

test('functions.invoke 오류: 2xx가 아니면 error.context 본문에서 error_kind를 꺼내 한국어 문장으로 이어진다',async()=>{
  const h=helpers();
  const httpErr=(status,body)=>({name:'FunctionsHttpError',context:{status,json:async()=>{if(body===undefined)throw new Error('not json');return body;}}});
  const a=await h.aiUnwrapInvoke({data:null,error:httpErr(409,{ok:false,error_kind:'model_not_set',message:'x'})});
  assert.equal(a.ok,false);assert.equal(a.error_kind,'model_not_set');
  assert.equal(h.aiErrorMessage(a.error_kind),'원장이 아직 이 도우미의 AI를 고르지 않았어요.');
  const b=await h.aiUnwrapInvoke({data:null,error:httpErr(429,{ok:false,error_kind:'rate_limited'})});
  assert.equal(b.error_kind,'rate_limited');
  // 게이트웨이가 준 본문(error_kind 없음)은 HTTP 상태로 짐작한다
  assert.equal((await h.aiUnwrapInvoke({data:null,error:httpErr(401,{code:401,message:'Invalid JWT'})})).error_kind,'unauthenticated');
  assert.equal((await h.aiUnwrapInvoke({data:null,error:httpErr(502,undefined)})).error_kind,'upstream_error');
  assert.equal((await h.aiUnwrapInvoke({data:null,error:{name:'FunctionsFetchError'}})).error_kind,'network_error');
  assert.equal((await h.aiUnwrapInvoke({data:null,error:{name:'FunctionsRelayError'}})).error_kind,'upstream_error');
  const ok=await h.aiUnwrapInvoke({data:{ok:true,text:'OK'},error:null});
  assert.equal(ok.ok,true);assert.equal(ok.text,'OK');
  assert.equal((await h.aiUnwrapInvoke({data:null,error:null})).error_kind,'unknown');
});

test('백엔드 error_kind 전부가 화면 문장표에 있다(core.mjs ERROR_MESSAGES_KO와 같은 키)',()=>{
  const core=read('supabase/functions/ai-assistant-chat/core.mjs');
  const block=core.match(/export const ERROR_MESSAGES_KO = \{([\s\S]*?)\r?\n\};/)[1];
  const kinds=[...block.matchAll(/^\s+(\w+):/gm)].map(m=>m[1]).filter(k=>k!=='unknown');
  assert.ok(kinds.length>=10);
  const h=helpers();
  const generic=h.aiErrorMessage('never_seen_before');
  kinds.forEach(k=>assert.notEqual(h.aiErrorMessage(k),generic,k+' 문장이 화면에 없음'));
});

test('양식 검사: 설명 200자·지침서 20,000자 제한(DB check와 맞춤)',()=>{
  const h=helpers();
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',description:'a'.repeat(201),visible_roles:['staff']})],['설명은 200자 이하로 입력하세요.']);
  assert.deepEqual([...h.aiAssistantFormErrors({name:'ok',instructions:'a'.repeat(20001),visible_roles:['staff']})],['지침서는 20,000자 이하로 입력하세요.']);
});

test('저장·삭제·토글 실패 알림: 동작 이름과 이유를 짧은 한국어로 알려 준다',()=>{
  const h=helpers();
  assert.equal(h.aiWriteErrorMessage('저장',{code:'23505'}),'저장하지 못했어요 — 같은 이름이 이미 있어요.');
  assert.equal(h.aiWriteErrorMessage('삭제',{code:'23503'}),'삭제하지 못했어요 — 다른 곳에서 쓰고 있어서 처리할 수 없어요.');
  assert.equal(h.aiWriteErrorMessage('켜기·끄기',{code:'42501'}),'켜기·끄기하지 못했어요 — 권한이 없어요.');
  assert.equal(h.aiWriteErrorMessage('복제',{message:'new row violates row-level security policy'}),'복제하지 못했어요 — 권한이 없어요.');
  assert.equal(h.aiWriteErrorMessage('저장',{code:'23514'}),'저장하지 못했어요 — 입력한 값이 허용 범위를 벗어났어요.');
  assert.equal(h.aiWriteErrorMessage('저장',{message:'TypeError: Failed to fetch'}),'저장하지 못했어요 — 인터넷 연결을 확인해 주세요.');
  assert.equal(h.aiWriteErrorMessage('저장',null),'저장하지 못했어요 — 다시 시도해 주세요.');
  assert.equal(h.aiWriteErrorMessage(undefined,{}),'저장하지 못했어요 — 다시 시도해 주세요.');
});

test('원장 화면의 저장·삭제·토글은 실패를 삼키지 않고 알림을 세운다',()=>{
  assert.ok(!/catch\(e\)\{\}/.test(js),'빈 catch가 남아 있음');
  const uses=(js.match(/AI_NOTICE=aiWriteErrorMessage\(/g)||[]).length;
  assert.ok(uses>=5,'토글·복제·삭제 5곳에 알림 필요: '+uses);
  assert.ok((js.match(/msgEl\.textContent=aiWriteErrorMessage\('저장',e\)/g)||[]).length>=2,'두 저장 양식도 알림 사용');
});

test('대화 섞임 방지 helper: 대화·요청 번호가 다르면 오래된 응답, 사용자가 바뀌면 초기화, 오류 문장은 서버로 안 보낸다',()=>{
  const h=helpers();
  assert.equal(h.aiIsStaleResponse({conv:1,req:2},{conv:1,req:2}),false);
  assert.equal(h.aiIsStaleResponse({conv:1,req:2},{conv:2,req:2}),true);
  assert.equal(h.aiIsStaleResponse({conv:1,req:2},{conv:1,req:3}),true);
  assert.equal(h.aiIsStaleResponse(null,{conv:1,req:1}),true);
  assert.equal(h.aiUserChanged(null,'u1'),false);
  assert.equal(h.aiUserChanged('u1','u1'),false);
  assert.equal(h.aiUserChanged('u1','u2'),true);
  assert.equal(h.aiUserChanged('u1',undefined),true);
  const hist=h.aiHistoryForRequest([{role:'user',content:'a'},{role:'assistant',content:'오류',isError:true,modelLabel:'x'},{role:'assistant',content:'b',modelLabel:'m'}]);
  assert.deepEqual(JSON.parse(JSON.stringify(hist)),[{role:'user',content:'a'},{role:'assistant',content:'b'}]);
});

test('대화 길이 한도: 메시지 20개·개별 8,000자·합계 40,000자에 닿으면 새 대화가 필요하다',()=>{
  const h=helpers();
  const msg=(n,c='a')=>Array.from({length:n},(_,i)=>({role:i%2?'assistant':'user',content:c}));
  assert.equal(h.aiConversationTooLong(msg(0)),false);
  assert.equal(h.aiConversationTooLong(msg(19)),false);
  assert.equal(h.aiConversationTooLong(msg(20)),true,'20개가 차면 다음 전송(21번째)이 막힘');
  assert.equal(h.aiConversationTooLong([{role:'assistant',content:'a'.repeat(8001)}]),true,'긴 답 뒤엔 다음 전송이 막힘');
  assert.equal(h.aiConversationTooLong([{role:'assistant',content:'a'.repeat(8000)}]),false);
  assert.equal(h.aiConversationTooLong(msg(6,'a'.repeat(7000)),100),true,'합계 40,000자 초과');
  assert.equal(h.aiConversationTooLong(msg(4,'a'.repeat(7000)),100),false);
});

test('사용 기록: 가격 미상(null)·기록 중(pending)은 0원으로 더하지 않고 미상 건수로 센다',()=>{
  const h=helpers();
  const s=h.aiUsageSummarize([
    {status:'ok',provider:'a',model_id:'x',input_tokens:1,output_tokens:1,est_cost_usd:0.002,created_at:'2026-09-29T00:00:00Z'},
    {status:'ok',provider:'a',model_id:'y',input_tokens:1,output_tokens:1,est_cost_usd:null,created_at:'2026-09-29T00:00:00Z'},
    {status:'pending',provider:'a',model_id:'x',input_tokens:0,output_tokens:0,est_cost_usd:null,created_at:'2026-09-29T00:00:00Z'},
    {status:'error',provider:'a',model_id:'x',input_tokens:0,output_tokens:0,est_cost_usd:null,created_at:'2026-09-29T00:00:00Z'},
    {status:'error',provider:'a',model_id:'x',input_tokens:100,output_tokens:50,est_cost_usd:0.001,created_at:'2026-09-29T00:00:00Z'},
  ]);
  // 상태와 무관: 금액이 null이거나 pending이면 미상(오류+토큰 없음 포함), 숫자인 것만 확인된 금액(오류+토큰 있음 → 계산된 금액)
  assert.equal(s.totalUnknown,3);assert.equal(s.totalKnown,2);
  assert.ok(Math.abs(s.totalCostUsd-0.003)<1e-12);
  const byModel=Object.fromEntries([...s.byModel].map(r=>[r.key,r]));
  assert.equal(byModel['a / y'].unknown,1);assert.equal(byModel['a / y'].known,0);
  assert.equal(h.aiCostSummaryLabel(0.002,0,3),'₩3');
  assert.equal(h.aiCostSummaryLabel(0.002,2,2),'확인된 금액 ₩3 · 미상 2건');
  assert.equal(h.aiCostSummaryLabel(0,1,0),'금액 모름 · 미상 1건');
});

test('hr.html: 역할별·개인별 탭 설정 목록에 ai가 들어 있다(2곳)',()=>{
  const html=read('hr.html');
  const hits=html.match(/\['att','deposit','sched','leave','appr','notice','onbo','ai'\]/g)||[];
  assert.equal(hits.length,2);
});

// ── 화면 전체를 가짜 DOM으로 돌려 보는 시험(대화 섞임·다시 조회) ──
function harness(opts){
  const handlers={},rpcCalls=[],invokes=[];
  const registry={};
  function attrs(html,name){const out=[];const re=new RegExp('data-'+name+'(?:="([^"]*)")?','g');let m;while((m=re.exec(html)))out.push(m[1]==null?'':m[1]);return out;}
  function listAll(el,sel){
    const m=sel.match(/^\[data-([\w-]+)\]$/);if(!m)return [];
    return attrs(el.innerHTML,m[1]).map(function(v){return {addEventListener(t,f){handlers['['+m[1]+']='+v+'|'+t]=f;},getAttribute(){return v;}};});
  }
  function makeEl(key){
    const classes=new Set();
    const el={innerHTML:'',value:'',textContent:'',scrollTop:0,scrollHeight:0,focus(){},
      classList:{
        add(c){classes.add(c);},
        remove(c){classes.delete(c);},
        toggle(c,force){const on=force===undefined?!classes.has(c):!!force;if(on)classes.add(c);else classes.delete(c);return on;},
        contains(c){return classes.has(c);}
      },
      contains(node){return !!(node&&node._insideChatCard);},
      addEventListener(t,f){handlers[key+'|'+t]=f;},
      querySelector(sel){return getEl(sel);},
      querySelectorAll(sel){return listAll(el,sel);},
      getAttribute(){return '';}};
    return el;
  }
  function getEl(sel){
    if(sel[0]==='#'||sel==='.ai-chat-card'){registry[sel]=registry[sel]||makeEl(sel);return registry[sel];}
    const k=sel.replace('[data-','[');return {addEventListener(t,f){handlers[k+'|'+t]=f;}};
  }
  const root=makeEl('root');
  const section=getEl('#aiSection');
  const assistants=(opts&&opts.assistants)||[{id:'A',name:'도우미A',icon:'A',description:'',ready:true,sort_order:1},{id:'B',name:'도우미B',icon:'B',description:'',ready:true,sort_order:2}];
  const sb={
    rpc:async function(name){rpcCalls.push(name);return {data:assistants,error:null};},
    functions:{invoke:function(name,args){return new Promise(function(resolve){invokes.push({args:args,resolve:resolve});});}},
  };
  const ctx={window:{},document:{head:{appendChild(){}},createElement(){return {width:0,height:0,getContext(){return {drawImage(){}};},toDataURL(){return 'data:image/jpeg;base64,AA==';}};}},createImageBitmap:async()=>({width:100,height:100,close(){}}),confirm(){return true;},navigator:{},console};
  vm.createContext(ctx);
  vm.runInContext(js,ctx);
  return {ctx,root,section,sb,rpcCalls,invokes,input:getEl('#aiInput'),handlers,getEl,
    async click(key){return handlers[key+'|click']();},
    async trigger(key,type,ev){return handlers[key+'|'+type](ev);},
    async render(me){await ctx.window.AIAssistants.render(root,{sb:sb,me:me});}};
}
const tick=()=>new Promise(r=>setImmediate(r));

test('화면 시험: A의 답을 기다리는 중 B를 열면 A의 늦은 답이 B 대화·다음 요청에 섞이지 않는다',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  t.input.value='A질문';
  const p1=t.click('#aiSendBtn'); // 첫 전송(아직 응답 대기)
  assert.equal(t.invokes.length,1);
  await t.click('#aiSendBtn');   // 대기 중 재전송 → 무시
  assert.equal(t.invokes.length,1,'보내는 중에는 두 번째 요청을 만들지 않음');
  await t.click('[ai-back]');
  await t.click('[ai-open]=B');
  t.invokes[0].resolve({data:{ok:true,text:'A의 비공개 답',model_label:'m'},error:null}); // A의 답이 늦게 도착
  await p1;await tick();
  t.input.value='B후속';
  t.click('#aiSendBtn'); // 응답을 기다리지 않는다(요청 본문만 확인)
  assert.equal(t.invokes.length,2);
  const body=t.invokes[1].args.body;
  assert.equal(body.assistant_id,'B');
  assert.deepEqual(JSON.parse(JSON.stringify(body.messages)),[{role:'user',content:'B후속'}],'A의 답이 B 요청에 실리면 안 됨');
});

test('화면 시험: 새 대화를 누르면 이전 요청의 늦은 답이 새 대화에 들어오지 않는다',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  t.input.value='첫 질문';
  const p1=t.click('#aiSendBtn');
  await t.click('[ai-new]');
  t.invokes[0].resolve({data:{ok:true,text:'늦은 답'},error:null});
  await p1;await tick();
  t.input.value='새 질문';
  t.click('#aiSendBtn'); // 응답을 기다리지 않는다(요청 본문만 확인)
  assert.deepEqual(JSON.parse(JSON.stringify(t.invokes[1].args.body.messages)),[{role:'user',content:'새 질문'}]);
});

test('화면 시험: 로그인 사용자가 바뀐 채 render가 다시 불리면 이전 사람의 대화 상태를 비운다',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  t.input.value='질문';
  const p=t.click('#aiSendBtn');
  t.invokes[0].resolve({data:{ok:true,text:'답'},error:null});
  await p;await tick();
  assert.match(t.section.innerHTML,/ai-chat-card/);
  await t.render({id:'u2',role:'staff'});
  assert.doesNotMatch(t.section.innerHTML,/ai-chat-card/,'다른 사용자에게 이전 대화가 남으면 안 됨');
  assert.match(t.section.innerHTML,/data-ai-open/);
});

test('화면 시험: 카드 목록으로 돌아갈 때·도우미 탭에 다시 들어갈 때 ai_assistants_for_me를 다시 조회한다',async()=>{
  const t=harness({});
  await t.render({id:'o1',role:'owner'});
  assert.equal(t.rpcCalls.length,1);
  await t.click('[ai-open]=A');
  await t.click('[ai-back]');
  assert.equal(t.rpcCalls.length,2,'← 목록');
  await t.click('[ai-subtab]=manage');
  await t.click('[ai-subtab]=chat');
  assert.equal(t.rpcCalls.length,3,'도우미 탭 재진입');
});

test('화면 시험: 대화가 20개에 닿으면 「새 대화가 필요해요」가 보이고 보내기가 막힌다',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  for(let i=0;i<10;i++){
    t.input.value='질문'+i;
    const p=t.click('#aiSendBtn');
    t.invokes[i].resolve({data:{ok:true,text:'답'+i},error:null});
    await p;await tick();
  }
  assert.match(t.section.innerHTML,/대화가 길어져 새 대화가 필요해요/);
  assert.match(t.section.innerHTML,/class="mini stamp" data-ai-new/);
  assert.match(t.section.innerHTML,/id="aiSendBtn" disabled/);
});

test('사용법: 직원용은 모든 역할에, 원장용은 owner에게만 보인다',()=>{
  const h=helpers();
  const ids=r=>[...h.aiHelpSectionsFor(r)].map(s=>s.id);
  assert.deepEqual(ids('staff'),['staff']);
  assert.deepEqual(ids('manager'),['staff']);
  assert.deepEqual(ids('chief'),['staff']);
  assert.deepEqual(ids(undefined),['staff']);
  assert.deepEqual(ids('owner'),['staff','owner']);
});

test('사용법: 직원용 8단계·원장용 7단계, 안내 문장은 실제 오류 문장표에서 가져오고 예시 도우미 3개는 DB 한도 안이다',()=>{
  const h=helpers();
  const secs=Object.fromEntries([...h.AI_HELP_SECTIONS].map(s=>[s.id,s]));
  assert.equal(secs.staff.steps.length,8);
  assert.equal(secs.owner.steps.length,7);
  const rows=[...h.aiHelpErrorRows()];
  assert.ok(rows.length>=6);
  rows.forEach(r=>{assert.equal(r.message,h.AI_ERROR_MESSAGES[r.kind]);assert.ok(r.message&&r.means,r.kind);});
  const ex=[...h.AI_HELP_EXAMPLES];
  assert.equal(ex.length,3);
  ex.forEach(e=>{assert.ok(e.instructions.length>50&&e.instructions.length<=20000);assert.ok(e.description.length<=200);assert.ok(e.name.length<=40);});
});

test('사용법: 글에 § 기호가 없고 개인정보·외부 AI 전송 같은 경고 문구를 넣지 않는다',()=>{
  const h=helpers();
  const all=JSON.stringify([h.AI_HELP_SECTIONS,h.AI_HELP_EXAMPLES]);
  assert.ok(!all.includes('§'));
  assert.ok(!/개인정보|외부 ?AI|유출|주의하세요/.test(all));
  assert.ok(!js.includes('§'));
});

test('화면 시험: 「❓ 사용법」 패널이 직원에게는 직원용만, 원장에게는 직원용+원장용으로 만들어진다',async()=>{
  const staff=harness({});
  await staff.render({id:'u1',role:'staff'});
  assert.match(staff.root.innerHTML,/data-ai-help-toggle/);
  assert.match(staff.root.innerHTML,/id="aiHelpPanel" hidden/);
  assert.match(staff.root.innerHTML,/직원용 — 이렇게 쓰세요/);
  assert.doesNotMatch(staff.root.innerHTML,/원장용 — 도우미 만들고 관리하기/);
  assert.doesNotMatch(staff.root.innerHTML,/data-ai-help-copy/);
  const owner=harness({});
  await owner.render({id:'o1',role:'owner'});
  assert.match(owner.root.innerHTML,/직원용 — 이렇게 쓰세요/);
  assert.match(owner.root.innerHTML,/원장용 — 도우미 만들고 관리하기/);
  assert.equal((owner.root.innerHTML.match(/data-ai-help-copy=/g)||[]).length,3);
});

// ── 5차 고침(10-01) 시험 ──
test('CSV 파일 이름: <도우미이름>_<YYYYMMDD-HHmm>.csv — 현지 시각(UTC 아님)이고 못 쓰는 글자는 _로 바뀐다',()=>{
  const h=helpers();
  assert.equal(h.aiCsvFileName('리뷰 답글',new Date(2026,9,1,0,30)),'리뷰 답글_20261001-0030.csv','한국 시간 10월 1일 00:30이 전날로 찍히면 안 됨');
  assert.equal(h.aiCsvFileName('유튜브 대본 → 블로그 글',new Date(2026,0,5,9,7)),'유튜브 대본 → 블로그 글_20260105-0907.csv');
  assert.equal(h.aiCsvFileName('A/B:C*D?"E"<F>|G\\H',new Date(2026,11,31,23,59)),'A_B_C_D__E__F__G_H_20261231-2359.csv');
  assert.equal(h.aiCsvFileName('',new Date(2026,5,1,1,2)),'assistant_20260601-0102.csv');
  assert.equal(h.aiCsvFileName('..숨김',new Date(2026,5,1,1,2)),'숨김_20260601-0102.csv');
});

test('CSV 칸 뽑기: csv 코드 칸이 여러 개면 차례로 다 뽑고, 다른 코드 칸은 무시한다',()=>{
  const h=helpers();
  const fence='```';
  const text='앞글\n'+fence+'csv\n이름,나이\n가,1\n'+fence+'\n중간\n'+fence+'js\nx=1\n'+fence+'\n'+fence+'CSV\r\n다,2\n'+fence+'\n';
  assert.deepEqual(Array.from(h.aiCsvBlocks(text)),['이름,나이\n가,1\n','다,2\n']);
  assert.deepEqual(Array.from(h.aiCsvBlocks('csv 없음')),[]);
});

test('사진 안내: 기본 모델이 못 읽을 때만 보이고, 예비가 읽으면 그렇게 알려 준다',()=>{
  const h=helpers();
  assert.equal(h.aiPhotoNotice({images_ok:true}),'');
  assert.equal(h.aiPhotoNotice({}),'','옛 카드 목록(칸 없음)은 안내하지 않음');
  assert.match(h.aiPhotoNotice({images_ok:false,fallback_images_ok:null}),/이 AI는 사진을 못 읽어요/);
  assert.match(h.aiPhotoNotice({images_ok:false,fallback_images_ok:false}),/글로 적어/);
  assert.match(h.aiPhotoNotice({images_ok:false,fallback_images_ok:true}),/예비 AI가 대신 읽어요/);
});

test('열쇠 등록 표시: 서버가 준 true/false만 쓰고, 모르면 아무것도 안 그린다',()=>{
  const h=helpers();
  assert.match(h.aiProviderKeyBadge({xai:false},'xai'),/열쇠 등록 필요/);
  assert.match(h.aiProviderKeyBadge({openai:true},'openai'),/열쇠 등록됨/);
  assert.equal(h.aiProviderKeyBadge(null,'openai'),'');
  assert.equal(h.aiProviderKeyBadge({openai:true},'xai'),'');
});

test('v2 화면 글: 영어 안내가 없고 한국어 라벨이며, 파일 맨 앞에 BOM이 없고 hr.html 주소 번호가 올라갔다',()=>{
  assert.doesNotMatch(js,/Web search|Conversation starters|placeholder="Starter/);
  assert.match(js,/🔎 웹검색/);
  assert.match(js,/💬 대화 시작 문장/);
  assert.notEqual(fs.readFileSync(path.join(root,'ai-assistants.js'))[0],0xEF,'맨 앞 BOM 없음');
  assert.match(read('hr.html'),/<script src="ai-assistants\.js\?v=2026122902"><\/script>/);
  assert.doesNotMatch(read('hr.html'),/ai-assistants\.js\?v=20260929/);
  assert.match(js,/\.ai-card\{[^}]*color:var\(--ink\)/,'카드 기본 글자색은 --ink');
  assert.match(js,/\.ai-card-icon\{[^}]*color:var\(--ink\)/,'카드 아이콘 색은 --ink');
  assert.match(js,/\.ai-card-name\{[^}]*color:var\(--ink\)/,'카드 제목 색은 --ink');
  assert.match(js,/\.ai-card-add \.ai-card-icon,\.ai-card-add \.ai-card-name\{color:var\(--mint\)\}/,'추가 카드는 --mint 유지');
  assert.match(js,/data-ai-toggle-images/,'모델마다 사진 읽기 켜고 끄기');
  assert.match(js,/action:'provider_status'/,'회사 목록이 서버에 열쇠 등록 여부를 물음');
});

test('화면 시험: 카드 목록에 시작 문장·사진 읽기 칸이 있으면 빈 대화에 시작 문장 단추와 「사진을 못 읽어요」 안내가 뜬다',async()=>{
  const t=harness({assistants:[
    {id:'A',name:'도우미A',icon:'A',description:'',ready:true,sort_order:1,starters:['첫 문장','둘째 문장'],web_search:false,images_ok:false,fallback_images_ok:null},
    {id:'B',name:'도우미B',icon:'B',description:'',ready:true,sort_order:2,starters:[],web_search:false,images_ok:true,fallback_images_ok:null}]});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  assert.match(t.section.innerHTML,/data-ai-starter="0"[^>]*>첫 문장</);
  assert.match(t.section.innerHTML,/data-ai-starter="1"[^>]*>둘째 문장</);
  assert.match(t.section.innerHTML,/id="aiPhotoNotice"[^>]*>이 AI는 사진을 못 읽어요/);
  await t.click('[ai-starter]=1');
  assert.equal(t.input.value,'둘째 문장','단추를 누르면 입력칸에 들어감(바로 보내지 않음)');
  assert.equal(t.invokes.length,0);
  await t.click('[ai-back]');
  await t.click('[ai-open]=B');
  assert.doesNotMatch(t.section.innerHTML,/data-ai-starter=/);
  assert.doesNotMatch(t.section.innerHTML,/aiPhotoNotice/,'사진 읽는 모델이면 안내 없음');
});

test('원장 화면에만 새 도우미 추가 카드와 채팅창 프롬프트 수정 버튼이 노출된다',async()=>{
  const staff=harness({assistants:[{id:'A',name:'도우미A',icon:'A',description:'',ready:true,sort_order:1,starters:[],web_search:false}]});
  await staff.render({id:'u1',role:'staff'});
  assert.doesNotMatch(staff.section.innerHTML,/data-ai-quick-new/);
  await staff.click('[ai-open]=A');
  assert.doesNotMatch(staff.section.innerHTML,/data-ai-quick-edit/);

  const owner=harness({assistants:[{id:'A',name:'도우미A',icon:'A',description:'',ready:true,sort_order:1,starters:[],web_search:false}]});
  await owner.render({id:'o1',role:'owner'});
  assert.match(owner.section.innerHTML,/data-ai-quick-new/);
  assert.match(owner.section.innerHTML,/새 도우미 추가/);
  await owner.click('[ai-open]=A');
  assert.match(owner.section.innerHTML,/data-ai-quick-edit/);
  assert.match(owner.section.innerHTML,/프롬프트 수정/);
});

test('클립보드 이미지 추출: items(png/bmp 등 image/*) 우선, 없을 때 files 폴백, 글만 있으면 빈 배열',()=>{
  const h=helpers();
  const fPng={name:'a.png',type:'image/png'},fBmp={name:'b.bmp',type:'image/bmp'},fTxt={name:'c.txt',type:'text/plain'};
  const got1=Array.from(h.aiExtractClipboardImages({
    items:[{kind:'string',type:'text/plain',getAsFile:()=>null},{kind:'file',type:'image/png',getAsFile:()=>fPng},{kind:'file',type:'image/bmp',getAsFile:()=>fBmp}],
    files:[fPng,fBmp]
  }));
  assert.equal(got1.length,2,'items에 이미지가 있으면 files 중복 추출 안 함');
  assert.equal(got1[0],fPng);assert.equal(got1[1],fBmp);
  const got2=Array.from(h.aiExtractClipboardImages({items:[],files:[fBmp,fTxt]}));
  assert.equal(got2.length,1);assert.equal(got2[0],fBmp);
  assert.equal(h.aiExtractClipboardImages({items:[{kind:'string',type:'text/plain',getAsFile:()=>null}],files:[fTxt]}).length,0);
  assert.equal(h.aiExtractClipboardImages(null).length,0);
});

test('화면 시험: Ctrl+V 붙여넣기·파일 선택 누적 첨부 최대 4장, 개별 삭제, 일반 텍스트 붙여넣기 유지, 전송/새 대화 시 초기화',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  assert.match(t.section.innerHTML,/Ctrl\+V 붙여넣기 가능/);
  assert.match(t.section.innerHTML,/accept="image\/\*"/);

  // 일반 텍스트 붙여넣기 → preventDefault 안 불림
  let textPrevented=false;
  await t.trigger('.ai-chat-card','paste',{clipboardData:{items:[{kind:'string',type:'text/plain',getAsFile:()=>null}],files:[]},preventDefault(){textPrevented=true;}});
  assert.equal(textPrevented,false);
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'');

  // bmp·png 붙여넣기 2장 누적
  let imgPrevented=false;
  await t.trigger('.ai-chat-card','paste',{clipboardData:{items:[{kind:'file',type:'image/bmp',getAsFile:()=>({type:'image/bmp'})},{kind:'file',type:'image/png',getAsFile:()=>({type:'image/png'})}]},preventDefault(){imgPrevented=true;}});
  assert.equal(imgPrevented,true);
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'2/4장 첨부됨');
  assert.equal((t.getEl('#aiPhotoPreviews').innerHTML.match(/data-ai-photo-del=/g)||[]).length,2);

  // 파일 선택으로 3장 추가 시도 → 2장만 추가(총 4장) + 초과 안내 + input.value 초기화
  const photoInput=t.getEl('#aiPhotos');photoInput.value='C:\\fakepath\\a.png';
  await t.trigger('#aiPhotos','change',{target:{files:[{type:'image/jpeg'},{type:'image/webp'},{type:'image/png'}]}});
  assert.equal(photoInput.value,'');
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'4/4장 첨부됨');
  assert.match(t.getEl('#aiChatErr').textContent,/초과한 1장/);

  // 개별 삭제(✕)로 1장 제거 → 3/4장
  await t.click('[ai-photo-del]=0');
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'3/4장 첨부됨');
  assert.equal(t.getEl('#aiChatErr').textContent,'');

  // 전송 시 image_url 3장 포함 & 첨부 상태 초기화
  t.input.value='사이즈 확인';
  const p=t.click('#aiSendBtn');
  assert.equal(t.invokes.length,1);
  const sentContent=t.invokes[0].args.body.messages[0].content;
  assert.equal(sentContent.length,4);
  assert.equal(sentContent[0].type,'text');
  assert.equal(sentContent[1].image_url.url,'data:image/jpeg;base64,AA==');
  t.invokes[0].resolve({data:{ok:true,text:'확인함'},error:null});
  await p;await tick();
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'');
  assert.equal(t.getEl('#aiPhotoPreviews').innerHTML,'');

  // 다시 1장 붙여넣은 뒤 새 대화 → 초기화
  await t.trigger('.ai-chat-card','paste',{clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>({type:'image/png'})}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'1/4장 첨부됨');
  await t.click('[ai-new]');
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'');
});

test('사진만 전송 허용: 빈 text 블록 제외, 1인자 오류 계약 유지, 말풍선에 📎 사진 N장 표기',async()=>{
  const h=helpers();
  assert.equal(h.aiChatInputError(''),'보낼 말을 입력하세요.');
  assert.equal(h.aiChatInputError('   ',0),'보낼 말을 입력하세요.');
  assert.equal(h.aiChatInputError('   ',1),'');
  assert.equal(h.aiChatInputError('a'.repeat(8001),1),'한 번에 8,000자까지 보낼 수 있어요. 나눠서 보내 주세요.');
  assert.equal(h.aiDisplayContent([{type:'image_url',image_url:{url:'data:image/jpeg;base64,AA=='}},{type:'image_url',image_url:{url:'data:image/jpeg;base64,BB=='}}]),'📎 사진 2장');
  assert.equal(h.aiDisplayContent([{type:'text',text:'확인 부탁'},{type:'image_url',image_url:{url:'data:image/jpeg;base64,AA=='}}]),'확인 부탁\n📎 사진 1장');
  assert.equal(h.aiDisplayContent([{type:'text',text:''},{type:'image_url',image_url:{url:'data:image/jpeg;base64,AA=='}}]),'📎 사진 1장');

  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  await t.trigger('.ai-chat-card','paste',{clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>({type:'image/png'})},{kind:'file',type:'image/png',getAsFile:()=>({type:'image/png'})}]},preventDefault(){}});
  t.input.value='   ';
  const p=t.click('#aiSendBtn');
  assert.equal(t.invokes.length,1);
  const sentContent=t.invokes[0].args.body.messages[0].content;
  assert.equal(sentContent.length,2,'빈 text 블록을 넣지 않고 이미지 파트만 전송');
  assert.equal(sentContent.every(x=>x.type==='image_url'),true);
  assert.match(t.section.innerHTML,/📎 사진 2장/,'사용자 말풍선에 사진 개수 표시');
  t.invokes[0].resolve({data:{ok:true,text:'사진 2장 확인'},error:null});
  await p;await tick();
  assert.match(t.section.innerHTML,/사진 2장 확인/);

  // 텍스트 + 사진 동시 전송은 text + image_url 순서 유지 및 둘 다 표시
  await t.trigger('.ai-chat-card','paste',{clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>({type:'image/png'})}]},preventDefault(){}});
  t.input.value='여기 봐주세요';
  const p2=t.click('#aiSendBtn');
  const sent2=t.invokes[1].args.body.messages[2].content;
  assert.equal(sent2.length,2);
  assert.equal(sent2[0].type,'text');
  assert.equal(sent2[0].text,'여기 봐주세요');
  assert.equal(sent2[1].type,'image_url');
  assert.match(t.section.innerHTML,/여기 봐주세요[\s\S]*📎 사진 1장/);
  t.invokes[1].resolve({data:{ok:true,text:'네'},error:null});
  await p2;await tick();
});

test('원장 대화록 미리보기: 사진 전용 건과 텍스트+사진 건에 📎 사진 N장 표기',()=>{
  const h=helpers();
  assert.equal(h.aiTranscriptPreview({content:'',image_count:2}),'📎 사진 2장');
  assert.equal(h.aiTranscriptPreview({content:'   ',image_count:1}),'📎 사진 1장');
  assert.equal(h.aiTranscriptPreview({content:'확인 부탁드립니다',image_count:3}),'확인 부탁드립니다 · 📎 사진 3장');
  assert.equal(h.aiTranscriptPreview({content:'텍스트만 질문',image_count:0}),'텍스트만 질문');
  assert.equal(h.aiTranscriptPreview({content:'가'.repeat(50),image_count:0}),'가'.repeat(40));
  assert.equal(h.aiTranscriptPreview({content:'가'.repeat(50),image_count:1}),'가'.repeat(40)+' · 📎 사진 1장');
  assert.equal(h.aiTranscriptPreview(null),'');
  assert.match(js,/select\('conversation_id,role,content,image_count'\)/);
  assert.match(js,/escAi\(aiTranscriptPreview\(first\)\)/);
});

test('드래그앤드롭 helper: 파일 드래그 판별과 이미지 추출(확장자 폴백·대문자 MIME·폴더 제외 포함)',()=>{
  const h=helpers();
  assert.equal(h.aiIsImageFile({name:'a.png',type:'image/png'}),true);
  assert.equal(h.aiIsImageFile({name:'a.png',type:'IMAGE/PNG'}),true,'대문자 MIME 허용');
  assert.equal(h.aiIsImageFile({name:'photo.JPG',type:''}),true,'MIME 비어 있는 이미지 확장자 폴백');
  assert.equal(h.aiIsImageFile({name:'photo.jfif',type:''}),true,'Windows .jfif 확장자 폴백');
  assert.equal(h.aiIsImageFile({name:'photo.avif',type:''}),true,'.avif 확장자 폴백');
  assert.equal(h.aiIsImageFile({name:'doc.pdf',type:''}),false);
  assert.equal(h.aiIsImageFile({name:'doc.pdf',type:'application/pdf'}),false);
  assert.equal(h.aiIsImageFile(null),false);

  assert.equal(h.aiDataTransferHasFiles({types:['Files']}),true);
  assert.equal(h.aiDataTransferHasFiles({types:['text/plain']}),false);
  assert.equal(h.aiDataTransferHasFiles({items:[{kind:'file',type:'image/png'}]}),true);
  assert.equal(h.aiDataTransferHasFiles({files:[{name:'a.png',type:'image/png'}]}),true);
  assert.equal(h.aiDataTransferHasFiles(null),false);

  const fPng={name:'a.png',type:'image/png'},fExt={name:'scan.webp',type:''},fPdf={name:'x.pdf',type:'application/pdf'},fDirFake={name:'backup.png',type:''};
  const got1=Array.from(h.aiExtractDroppedImages({files:[fPng,fPdf,fExt]}));
  assert.equal(got1.length,2);assert.equal(got1[0],fPng);assert.equal(got1[1],fExt);
  const got2=Array.from(h.aiExtractDroppedImages({files:[],items:[{kind:'file',type:'image/png',getAsFile:()=>fPng},{kind:'file',type:'application/pdf',getAsFile:()=>fPdf}]}));
  assert.equal(got2.length,1);assert.equal(got2[0],fPng);
  const gotDir=Array.from(h.aiExtractDroppedImages({files:[fDirFake,fPng],items:[
    {kind:'file',type:'',webkitGetAsEntry:()=>({isDirectory:true}),getAsFile:()=>fDirFake},
    {kind:'file',type:'image/png',webkitGetAsEntry:()=>({isDirectory:false}),getAsFile:()=>fPng}
  ]}));
  assert.equal(gotDir.length,1,'확장자가 .png인 폴더도 디렉터리로 제외');
  assert.equal(gotDir[0],fPng);
  assert.equal(h.aiExtractDroppedImages(null).length,0);
});

test('화면 시험: 대화 카드 드래그앤드롭 — 강조 표시·텍스트 드래그 무시·누적 4장·비이미지 차단·중복 drop 방지',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');
  assert.match(t.section.innerHTML,/끌어놓기·Ctrl\+V 붙여넣기 가능/);
  assert.match(t.section.innerHTML,/id="aiPhotos"[^>]*data-drop-ready="1"/,'enhanceFileDrops 중복 부착 방지');
  const card=t.getEl('.ai-chat-card');

  // 일반 텍스트 드래그는 가로채지 않고 강조 표시도 켜지 않음
  let textDragPrevented=false;
  await t.trigger('.ai-chat-card','dragover',{dataTransfer:{types:['text/plain']},preventDefault(){textDragPrevented=true;}});
  assert.equal(textDragPrevented,false);
  assert.equal(card.classList.contains('is-dragover'),false);

  // 파일 드래그 진입·오버 시 강조 표시 및 dropEffect='copy'
  const dtOver={types:['Files'],dropEffect:'none'};
  let fileOverPrevented=false;
  await t.trigger('.ai-chat-card','dragover',{dataTransfer:dtOver,preventDefault(){fileOverPrevented=true;}});
  assert.equal(fileOverPrevented,true);
  assert.equal(dtOver.dropEffect,'copy');
  assert.equal(card.classList.contains('is-dragover'),true);

  // 카드 내부 자식으로 이동하는 dragleave는 강조 유지, 밖으로 나가면 해제
  await t.trigger('.ai-chat-card','dragleave',{relatedTarget:{_insideChatCard:true}});
  assert.equal(card.classList.contains('is-dragover'),true);
  await t.trigger('.ai-chat-card','dragleave',{relatedTarget:{_insideChatCard:false}});
  assert.equal(card.classList.contains('is-dragover'),false);

  // 이미지가 아닌 파일만 드롭 → 브라우저 이동 막기(preventDefault) + 안내 표시
  let pdfPrevented=false;
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'a.pdf',type:'application/pdf'}]},preventDefault(){pdfPrevented=true;}});
  assert.equal(pdfPrevented,true);
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'');
  assert.match(t.getEl('#aiChatErr').textContent,/사진\(이미지\) 파일만/);

  // 이미지 2장 + PDF 1개 혼합 드롭 → 이미지 2장 첨부 + 비이미지 제외 안내
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'1.png',type:'image/png'},{name:'2.webp',type:''},{name:'note.txt',type:'text/plain'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'2/4장 첨부됨');
  assert.match(t.getEl('#aiChatErr').textContent,/제외했어요/);

  // .file-drop 자식에서 버블링된 drop은 중복 처리하지 않음
  await t.trigger('.ai-chat-card','drop',{target:{closest(s){return s==='.file-drop'?{}:null;}},dataTransfer:{types:['Files'],files:[{name:'dup.png',type:'image/png'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'2/4장 첨부됨');

  // 추가 3장 드롭 → 총 4장까지만 누적 + 초과 1장 안내 + 미리보기 썸네일 draggable="false"
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'3.jpg',type:'image/jpeg'},{name:'4.png',type:'image/png'},{name:'5.png',type:'image/png'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'4/4장 첨부됨');
  assert.match(t.getEl('#aiChatErr').textContent,/초과한 1장/);
  assert.match(t.getEl('#aiPhotoPreviews').innerHTML,/draggable="false"/);
  assert.equal(card.classList.contains('is-dragover'),false);
});

test('화면 시험: 전송 중 드롭 사진 보존·빈 입력 오류 자동 해제·혼합 드롭 안내·dragend 정리',async()=>{
  const t=harness({});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=A');

  // 1) 빈 입력 오류 상태에서 정상 사진 드롭 → 빈 입력 오류 즉시 해제
  t.getEl('#aiInput').value='';
  await t.click('#aiSendBtn');
  assert.equal(t.getEl('#aiChatErr').textContent,'보낼 말을 입력하세요.');
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'1.png',type:'image/png'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'1/4장 첨부됨');
  assert.equal(t.getEl('#aiChatErr').textContent,'','사진 첨부 시 이전 빈 입력 오류가 남지 않음');

  // 2) 빈 입력 오류 상태에서 혼합 드롭(사진 1 + PDF 1) → 빈 입력 오류를 지우고 비이미지 제외 안내 표시
  await t.click('[ai-new]');
  t.getEl('#aiInput').value='';
  await t.click('#aiSendBtn');
  assert.equal(t.getEl('#aiChatErr').textContent,'보낼 말을 입력하세요.');
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'ok.jfif',type:''},{name:'bad.pdf',type:'application/pdf'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'1/4장 첨부됨');
  assert.match(t.getEl('#aiChatErr').textContent,/사진\(이미지\) 외 파일 1개는 제외했어요\./);

  // 3) AI 응답 대기 중(AI_SENDING===true) 드롭한 다음 메시지 사진이 응답 도착 후에도 유지됨
  await t.click('[ai-new]');
  t.getEl('#aiInput').value='첫 질문';
  const sendP=t.click('#aiSendBtn');
  await tick();
  await t.trigger('.ai-chat-card','drop',{dataTransfer:{types:['Files'],files:[{name:'next.png',type:'image/png'}]},preventDefault(){}});
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'1/4장 첨부됨');
  t.invokes[0].resolve({data:{ok:true,text:'첫 응답'},error:null});
  await sendP;await tick();
  assert.equal(t.getEl('#aiPhotoStatus').textContent,'1/4장 첨부됨','응답 도착 뒤에도 대기 중 첨부한 사진 유지');

  // 4) dragend로 is-dragover 정리
  const card=t.getEl('.ai-chat-card');
  await t.trigger('.ai-chat-card','dragover',{dataTransfer:{types:['Files'],dropEffect:'none'},preventDefault(){}});
  assert.equal(card.classList.contains('is-dragover'),true);
  await t.trigger('.ai-chat-card','dragend',{});
  assert.equal(card.classList.contains('is-dragover'),false);
});

test('사용 지침 파서·틀 삽입·검증·XSS 방어: ## 다크 카드, | 2열 표, - 목록, 스크립트 이스케이프',()=>{
  const h=helpers();
  assert.equal(h.aiHasUsageGuide(''),false);
  assert.equal(h.aiHasUsageGuide('   \n '),false);
  assert.equal(h.aiHasUsageGuide('## 안내'),true);
  assert.equal(h.aiUsageGuideHtml(''), '');
  const md=[
    '## 사용 방법',
    '첫 줄 설명 <script>alert(1)</script>',
    '- 항목 하나 <img src=x onerror=alert(2)>',
    '- 항목 둘',
    '',
    '## 입력 예시',
    '항목 | 내용',
    '---|---',
    '상황 | 예약 변경 <b>테스트</b>'
  ].join('\n');
  const html=h.aiUsageGuideHtml(md);
  assert.match(html,/class="guide-sections ai-guide-sections"/);
  assert.match(html,/<h3>사용 방법<\/h3>/);
  assert.match(html,/<ul><li>항목 하나 &lt;img src=x onerror=alert\(2\)&gt;<\/li><li>항목 둘<\/li><\/ul>/);
  assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script|<img|<b>/);
  assert.match(html,/<table class="ai-guide-table"><tbody><tr><th>항목<\/th><td>내용<\/td><\/tr><tr><th>상황<\/th><td>예약 변경 &lt;b&gt;테스트&lt;\/b&gt;<\/td><\/tr><\/tbody><\/table>/);
  // 틀 삽입 버튼
  const h1=h.aiInsertGuideTemplate('',0,0,'heading');
  assert.equal(h1.value,'## 소제목\n');
  const t1=h.aiInsertGuideTemplate('첫 줄',4,4,'table');
  assert.equal(t1.value,'첫 줄\n항목 | 내용\n');
  const l1=h.aiInsertGuideTemplate('첫 줄\n',4,4,'list');
  assert.equal(l1.value,'첫 줄\n- 항목\n');
  // 유효성 검사(10,000자 상한)
  assert.equal(h.aiAssistantFormErrors({name:'봇',visible_roles:['staff'],usage_guide:'가'.repeat(10000)}).length,0);
  assert.match(h.aiAssistantFormErrors({name:'봇',visible_roles:['staff'],usage_guide:'가'.repeat(10001)}).join(' '),/10,000자 이하/);
});

test('화면 시험: 좌우 분할(지침 있음 vs 없음) · #aiMsgs 분리 · 빈 대화 스크롤 방지 · 중복 사용법 1개',async()=>{
  const t=harness({assistants:[
    {id:'G',name:'지침봇',icon:'📘',description:'설명',ready:true,sort_order:1,usage_guide:'## 안내\n- 질문하기\n항목 | 예시'},
    {id:'N',name:'일반봇',icon:'🤖',description:'설명',ready:true,sort_order:2,usage_guide:''}
  ]});
  await t.render({id:'o1',role:'owner'});
  // 지침 있는 도우미 → ai-chat-split + aiGuidePanel은 aiMsgs 밖
  await t.click('[ai-open]=G');
  assert.match(t.section.innerHTML,/class="ai-chat-split"/);
  assert.match(t.section.innerHTML,/id="aiGuidePanel"/);
  assert.ok(t.section.innerHTML.indexOf('id="aiGuidePanel"')<t.section.innerHTML.indexOf('id="aiMsgs"'));
  const msgs=t.getEl('#aiMsgs');
  msgs.scrollHeight=999;msgs.scrollTop=0;
  await t.click('[ai-open]=G');
  assert.equal(msgs.scrollTop,0,'메시지 0건일 때 #aiMsgs 자동 최하단 스크롤 안 함');
  // 접기/펼치기 토글
  await t.click('[ai-guide-toggle]');
  assert.equal(t.getEl('#aiGuideBody').hidden,true);
  await t.click('[ai-guide-toggle]');
  assert.equal(t.getEl('#aiGuideBody').hidden,false);
  // 지침 없는 도우미 → 1열 전체 폭(ai-chat-split 없음)
  await t.click('[ai-back]');
  await t.click('[ai-open]=N');
  assert.doesNotMatch(t.section.innerHTML,/ai-chat-split|id="aiGuidePanel"/);
  // hr.html 광폭 규칙 확인
  assert.match(read('hr.html'),/main:has\(\.ai-chat-split\)\{max-width:min\(1440px,100%\)\}/);
});

test('화면 시험: 도우미 편집 유효성 오류 시 입력 중이던 긴 사용 지침과 지침서가 유실되지 않는다',async()=>{
  const els={};
  const makeEl=k=>els[k]=els[k]||{innerHTML:'',value:'',checked:true,textContent:'',addEventListener(){},querySelector:s=>makeEl(s),querySelectorAll:s=>s==='[data-ai-role]'?[{checked:true,getAttribute:()=>'staff'}]:s==='[data-ai-starter-input]'?[]:[],focus(){},setSelectionRange(){}};
  const wrap=makeEl('#aiAssistantFormWrap');
  const root=makeEl('root');
  root.querySelector=s=>s==='#aiAssistantFormWrap'?wrap:makeEl(s);
  const pureBlock=js.match(/\/\* ai-assistants:test-start \*\/[\s\S]*?\/\* ai-assistants:test-end \*\//)[0];
  const formBlock=js.slice(js.indexOf('function blankAssistant()'),js.indexOf('async function testAssistantForm()'));
  const c={window:{},document:{head:{appendChild(){}},createElement(){return {width:0,height:0};}},console,AI_ROOT:root,AI_EDIT_ASSISTANT:null,AI_EDIT_ERRORS:[],AI_ADMIN_MODELS:[],AI_ASSISTANT_EDIT_GENERATION:0,SB:{},reloadAssistants:async()=>{},drawManageSection(){},testAssistantForm(){}};
  vm.createContext(c);
  vm.runInContext(pureBlock+'\n'+formBlock+'\nthis.dbg={setEdit(a){AI_EDIT_ASSISTANT=a;},getEdit(){return AI_EDIT_ASSISTANT;},save:saveAssistantForm};',c);
  c.dbg.setEdit({id:'A1',name:'기존이름',instructions:'기존지침',usage_guide:'기존사용지침',knowledge:'',visible_roles:['staff'],max_output_tokens:4000,enabled:true,starters:[]});
  makeEl('#aiFName').value='';
  makeEl('#aiFIcon').value='📘';
  makeEl('#aiFDesc').value='새설명';
  makeEl('#aiFInstr').value='수정 중이던 긴 시스템 지침';
  makeEl('#aiFUsageGuide').value='## 새 사용 지침\n- 절대 날아가면 안 됨';
  makeEl('#aiFKnow').value='새 참고자료';
  makeEl('#aiFModel').value='';
  makeEl('#aiFFallback').value='';
  makeEl('#aiFEffort').value='';
  makeEl('#aiFMaxTok').value='4000';
  makeEl('#aiFEnabled').checked=true;
  makeEl('#aiFWebSearch').checked=false;
  await c.dbg.save();
  assert.equal(c.dbg.getEdit().usage_guide,'## 새 사용 지침\n- 절대 날아가면 안 됨');
  assert.equal(c.dbg.getEdit().instructions,'수정 중이던 긴 시스템 지침');
  assert.match(wrap.innerHTML,/절대 날아가면 안 됨/);
  assert.match(wrap.innerHTML,/이름을 입력하세요\./);
});

test('지침/채팅 비율 조절(Resizable Split Pane): 범위 제한(25~60) · 구분선 표시/숨김',async()=>{
  const h=helpers();
  assert.equal(h.AI_GUIDE_SPLIT_DEFAULT,42);
  assert.equal(h.AI_GUIDE_SPLIT_MIN,25);
  assert.equal(h.AI_GUIDE_SPLIT_MAX,60);
  assert.equal(h.aiClampGuideSplitPct(10),25);
  assert.equal(h.aiClampGuideSplitPct(80),60);
  assert.equal(h.aiClampGuideSplitPct('abc'),42);
  assert.equal(h.aiClampGuideSplitPct(35.4),35);
  const t=harness({assistants:[
    {id:'G',name:'지침봇',icon:'📘',description:'설명',ready:true,sort_order:1,usage_guide:'## 안내\n- 질문하기'},
    {id:'N',name:'일반봇',icon:'🤖',description:'설명',ready:true,sort_order:2,usage_guide:''}
  ]});
  await t.render({id:'u1',role:'staff'});
  await t.click('[ai-open]=G');
  assert.match(t.section.innerHTML,/id="aiSplitResizer"/);
  assert.match(t.section.innerHTML,/--ai-guide-fr:42fr;--ai-chat-fr:58fr/);
  assert.match(t.section.innerHTML,/aria-valuenow="42"/);
  await t.click('[ai-back]');
  await t.click('[ai-open]=N');
  assert.doesNotMatch(t.section.innerHTML,/id="aiSplitResizer"/);
});
