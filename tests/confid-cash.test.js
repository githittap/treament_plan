const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const hrHtml = fs.readFileSync(path.join(root, 'hr.html'), 'utf8');
const sql = fs.readFileSync(path.join(root, 'db', 'confidential_records_cash.sql'), 'utf8');

function extractConfidHelpers() {
  const rowDateMatch = hrHtml.match(/function confidRowDate\(r\)\{[\s\S]*?\n\}/);
  const keyMatch = hrHtml.match(/function confidPatientKey\(r\)\{[\s\S]*?\n\}/);
  const groupMatch = hrHtml.match(/function groupConfidPatients\(rows\)\{[\s\S]*?\n\}/);
  assert.ok(rowDateMatch && keyMatch && groupMatch, 'hr.html에 진료기록 환자별 헬퍼가 있어야 합니다');
  const ctx = {};
  vm.runInNewContext(`${rowDateMatch[0]}\n${keyMatch[0]}\n${groupMatch[0]}\nthis.exports={confidRowDate,confidPatientKey,groupConfidPatients};`, ctx);
  return ctx.exports;
}

test('차트번호가 같으면 이름이 달라도 한 환자로 묶이고 현찰 금액이 합산된다', () => {
  const { groupConfidPatients } = extractConfidHelpers();
  const rows = [
    { id: 1, patient_name: '자키르', chart_no: '93080721', record_date: '2026-11-05', amount: null, body: '한글 이름 변경', created_at: '2026-11-05T07:14:00Z' },
    { id: 2, patient_name: 'kukeknov zakir', chart_no: '93080721', record_date: '2026-10-07', amount: 800000, body: '현찰', created_at: '2026-10-07T08:21:00Z' },
    { id: 3, patient_name: '정용태', chart_no: null, record_date: '2026-12-01', amount: 10000, body: '현찰', created_at: '2026-12-01T01:00:00Z' },
    { id: 4, patient_name: '정용태', chart_no: '', record_date: '2026-12-10', amount: 15000, body: '추가 현찰', created_at: '2026-12-10T01:00:00Z' },
  ];
  const groups = groupConfidPatients(rows);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].patient_name, '정용태');
  assert.equal(groups[0].totalAmount, 25000);
  assert.equal(groups[0].amountCount, 2);
  assert.equal(groups[0].latestDate, '2026-12-10');
  assert.equal(groups[1].chart_no, '93080721');
  assert.equal(groups[1].totalAmount, 800000);
  assert.equal(groups[1].count, 2);
  assert.deepEqual([...groups[1].names], ['자키르', 'kukeknov zakir']);
});

test('db/confidential_records_cash.sql은 record_date와 양수 amount 제약을 추가한다', () => {
  assert.match(sql, /add column if not exists record_date date/i);
  assert.match(sql, /add column if not exists amount bigint check \(amount is null or amount > 0\)/i);
});
