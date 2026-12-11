const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const hrHtml = fs.readFileSync(path.join(root, 'hr.html'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'db', 'cash_payments.sql'), 'utf8');

function extractCashHelpers() {
  const canViewMatch = hrHtml.match(/const canViewDeposit=me=>[^;]+;/);
  const keyMatch = hrHtml.match(/function cashPatientKey\([^\n]+/);
  const groupMatch = hrHtml.match(/function groupCashPatients\(rows\)\{[\s\S]*?\n\}/);
  assert.ok(canViewMatch && keyMatch && groupMatch, 'hr.html에 현찰 수납 헬퍼가 존재해야 합니다');
  const ctx = {};
  vm.runInNewContext(`${canViewMatch[0]}\n${keyMatch[0]}\n${groupMatch[0]}\nthis.exports={canViewDeposit,cashPatientKey,groupCashPatients};`, ctx);
  return ctx.exports;
}

test('데스크·매니저·실장·원장만 입금·현찰 수납에 접근할 수 있다', () => {
  const { canViewDeposit } = extractCashHelpers();
  assert.equal(canViewDeposit({ role: 'owner', department: '원장' }), true);
  assert.equal(canViewDeposit({ role: 'chief', department: '경영' }), true);
  assert.equal(canViewDeposit({ role: 'manager', department: '진료실' }), true);
  assert.equal(canViewDeposit({ role: 'staff', department: '데스크' }), true);
  assert.equal(canViewDeposit({ role: 'staff', department: '진료실' }), false);
});

test('환자별 그룹핑은 이름+차트번호 기준으로 합산하고 최근 납부일 내림차순으로 정렬한다', () => {
  const { groupCashPatients } = extractCashHelpers();
  const rows = [
    { id: 1, patient_name: '정용태', chart_no: null, paid_on: '2026-12-01', amount: 10000 },
    { id: 2, patient_name: '이문숙', chart_no: '1002', paid_on: '2026-12-05', amount: 20000 },
    { id: 3, patient_name: '정용태', chart_no: '', paid_on: '2026-12-10', amount: 15000 },
    { id: 4, patient_name: '이문숙', chart_no: '9999', paid_on: '2026-12-03', amount: 5000 },
  ];
  const groups = groupCashPatients(rows);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].patient_name, '정용태');
  assert.equal(groups[0].total, 25000);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].latest_paid_on, '2026-12-10');
  assert.equal(groups[1].patient_name, '이문숙');
  assert.equal(groups[1].chart_no, '1002');
  assert.equal(groups[1].total, 20000);
  assert.equal(groups[2].chart_no, '9999');
  assert.equal(groups[2].total, 5000);
});

test('db/cash_payments.sql은 RLS와 데스크·관리자·실장·원장 정책을 포함한다', () => {
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /cash_payments_select_authorized/);
  assert.match(sql, /cash_payments_insert_authorized/);
  assert.match(sql, /cash_payments_update_authorized/);
  assert.match(sql, /cash_payments_delete_authorized/);
  assert.match(sql, /p\.dept\s*=\s*'데스크'\s+or\s+p\.role\s+in\s*\('manager',\s*'chief',\s*'owner'\)/);
});
