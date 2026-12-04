// 수기 출퇴근 승인 권한 변경(2026-12-04) 뒤 hub3 기준 화면과 달라진 키만 보는 도구(시험 아님).
const fs=require('fs'),path=require('path');
const root=path.join(__dirname,'..','..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const {renderAll}=require('../fixtures/hub3-harness.cjs');
const golden=JSON.parse(read('tests/fixtures/hub3-golden-84053a7.json'));
(async()=>{
  const out=await renderAll(read('hr.html').replace(/\r\n/g,'\n'),{engine:false});
  for(const k of Object.keys(golden)){
    if(out[k]===golden[k])continue;
    const a=String(golden[k]),b=String(out[k]);let i=0;while(i<a.length&&a[i]===b[i])i++;
    console.log('KEY',k,'@',i);console.log(' old:',JSON.stringify(a.slice(Math.max(0,i-80),i+220)));console.log(' new:',JSON.stringify(b.slice(Math.max(0,i-80),i+220)));
  }
})();
