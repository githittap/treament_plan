// 2026-12-04 수기 출퇴근 검토 칸 권한 변경(매니저 노출·원장 대기 확정·자기 건 금지) 뒤 hub3 기준 화면 중 att.render.* 에서 달라진 키만 새 화면으로 갱신하는 도구.
// 시험 파일의 attendanceLegacyLayout을 그대로 꺼내 써서 「정리한 새 화면 == 정리한 기준」이 되게 하고, 바뀐 키의 값만 원문 파일에서 바꿔 끼움(다른 줄은 손대지 않음).
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..','..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const {renderAll}=require('../fixtures/hub3-harness.cjs');
const testSrc=read('tests/hub-ui-texts-3.test.js');
const s=testSrc.indexOf('function attendanceLegacyLayout(');
const fnSrc=testSrc.slice(s,testSrc.indexOf('\n}\n',s)+2);
const ctx={};vm.createContext(ctx);vm.runInContext(fnSrc+';this.norm=attendanceLegacyLayout;',ctx);
const gp='tests/fixtures/hub3-golden-84053a7.json';let raw=read(gp);const golden=JSON.parse(raw);
(async()=>{
  const out=await renderAll(read('hr.html').replace(/\r\n/g,'\n'),{engine:false});
  for(const k of Object.keys(golden).filter(k=>k.startsWith('att.render.'))){
    const after=ctx.norm(out[k]);if(ctx.norm(golden[k])===after)continue;
    if(ctx.norm(after)!==after)throw new Error('normalizer not idempotent');
    const key=JSON.stringify(k)+': ',i=raw.indexOf(key)+key.length;
    let j=i+1;while(!(raw[j]==='"'&&raw[j-1]!=='\\'||raw[j]==='"'&&raw.slice(i,j).match(/\\+$/)?.[0].length%2===0))j++;
    const old=JSON.parse(raw.slice(i,j+1));if(old!==golden[k])throw new Error('parse mismatch '+k);
    raw=raw.slice(0,i)+JSON.stringify(after)+raw.slice(j+1);console.log('updated',k);
  }
  fs.writeFileSync(path.join(root,gp),raw);
})();
