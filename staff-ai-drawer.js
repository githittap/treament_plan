/* staff-ai-drawer.js — 직원 허브 AI 도우미 2차(오른쪽 슬라이드 서랍 · 넓게 보기 · A2UI 6종 카드 · 실시간 보드 직접 조회)
   - 공개 GitHub 저장소 보호 원칙: 병원 매뉴얼 원문·연락처·퀴즈·API 키를 코드에 넣지 않음.
   - 모든 매뉴얼·설정·퀴즈·빈칸 장부는 Supabase RLS 보호 표에서 로그인 직원 JWT로 읽음.
   - 기공차트(ledger)·교정보드(ortho_cases)는 외부 AI 서버로 절대 보내지 않고 로그인 직원 권한으로 직접 조회함.
   - hr.html은 헤더 버튼 #staffAiBtn, <script src="staff-ai-drawer.js?v=2026123001">, onAuthed()의 StaffAiDrawer.init()만 연결함.
   © 2026 Jung · 아산정플란트치과 */
(function (root) {
  'use strict';

  /* staff-ai:test-start */
  /* DOM·네트워크에 의존하지 않는 순수 로직 블록 (tests/staff-ai-drawer.test.js가 vm으로 불러 시험함) */

  const SAI_LAB_TERMS = [
    '기공차트', '기공물', '리메이크 장부', '장착 대기', '기공실 현황',
    '기공 현황', '보철 배송', '지르코니아 대기', '기공 납기', '보철 왔', '기공 보드'
  ];
  const SAI_ORTHO_TERMS = [
    '교정보드', '교정 보드', '교정 케이스', '교정케이스', '슈어스마일',
    '인비절라인', '투명교정', '교정 배송', '교정 환자', '다음 내원'
  ];
  const SAI_SENSITIVE_TERMS = [
    '차트번호', '차트 번호', '주민번호', '주민 번호', '환자 연락처',
    '진료 메모', '히든메모', '히든 메모', '처방 내역', '수납 내역'
  ];
  const SAI_PROSTHO_TERMS = [
    '보철 안 맞', '안 맞', '안맞', '안 들어', '안들어', '들뜸', '마진', '컨택',
    '교합 높', '바이트', '어벗', '보철 프로토콜', '보철프로토콜', '리메이크 판단',
    '장착 실패', '헐거', '들떠', '흔들', '크라운 안'
  ];
  const SAI_ORTHO_STAGE_LABELS = {
    stage01: '1 초진',
    stage02: '2 자료 채득',
    stage03: '3 데이터 업로드',
    stage04: '4 진단비 대기',
    stage05: '5 진단 의뢰',
    stage06: '6 진단 상담',
    stage07: '7 50% 납부 대기',
    stage08: '8 처방 논의',
    stage09: '9 배송중',
    stage10: '10 장착·전달',
    stage11: '11 진행 관리'
  };
  const SAI_GENERIC_PROMPTS = {
    '진료실': [
      '크라운이 안 맞아요. 단계별로 확인하고 싶어요',
      '임플란트 준비물 체크리스트 알려줘',
      '기공차트 장착 대기 목록 보여줘',
      '교정보드 진행 현황 조회해줘',
      '멸균·감염 관리 기본 절차 알려줘'
    ],
    '데스크': [
      '신환 접수 절차 체크리스트 알려줘',
      '예약 변경·취소 응대 방법 알려줘',
      '기공차트 현황 바로 보여줘',
      '교정보드 다음 내원 일정 확인해줘',
      '제증명 서류 발급 안내 알려줘'
    ],
    '기공실': [
      '크라운이 안 맞아요. 기공실 점검 순서 알려줘',
      '기공차트 리메이크·대기 현황 보여줘',
      '모델 스캔·제작 전 확인 체크리스트 알려줘',
      '기공물 입고 기록 방법 알려줘',
      '교정보드 배송 현황 보여줘'
    ],
    '상담·운영': [
      '치료계획 상담 순서 체크리스트 알려줘',
      '연차·근태 규정 요약해줘',
      '교정보드 전체 현황 보여줘',
      '기공차트 현황 보여줘',
      '불만·재내원 환자 응대 기준 알려줘'
    ],
    '원장·실장': [
      '기공차트 전체 현황 보여줘',
      '교정보드 전체 현황 보여줘',
      '크라운 안 맞을 때 프로토콜 진단기 열어줘',
      '업무매뉴얼 최근 수정 내용 알려줘',
      '취업규칙·휴가 규정 확인해줘'
    ]
  };
  const SAI_DEPARTMENTS = ['진료실', '데스크', '기공실', '상담·운영', '원장·실장'];
  const SAI_QUIZ_CATS = ['진료실', '데스크', '기공실', '보철프로토콜'];
  const SAI_NOTE_DEPTS = ['공통', '진료실', '데스크', '기공실', '상담·운영', '인사·규정'];
  const SAI_NOTE_ALLOWED_DEPTS = ['진료실', '데스크', '기공실', '상담·운영', '인사·규정'];
  const SAI_NOTE_SCOPES = [
    { key: 'owner_only_private', label: '원장전용', pill: 'red' },
    { key: 'manager_chief_only', label: '관리자', pill: 'amber' },
    { key: 'dept_only', label: '부서전용', pill: 'blue' },
    { key: 'public_all', label: '전직원', pill: 'green' }
  ];

  function saiEsc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function saiSafeUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const u = new URL(s);
      return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
    } catch (_) {
      return '';
    }
  }

  function saiSafeProxyUrl(raw) {
    const s = saiSafeUrl(raw);
    if (!s) return '';
    try {
      const u = new URL(s);
      if (u.username || u.password || u.port || u.search || u.hash) return '';
      const hostOk = /^(ai|staff-ai)\.jung-plant\.com$/i.test(u.hostname);
      if (u.protocol === 'https:' && hostOk && (u.pathname === '/' || u.pathname === '')) {
        return u.origin;
      }
      return '';
    } catch (_) {
      return '';
    }
  }

  const SAI_HONORIFIC_EXCLUDES = {
    '원장': 1, '실장': 1, '팀장': 1, '선생': 1, '직원': 1, '환자': 1,
    '고객': 1, '보호자': 1, '관리자': 1, '매니저': 1, '대표': 1, '과장': 1,
    '부장': 1, '간호사': 1, '위생사': 1
  };

  function saiMaskPii(text) {
    return String(text || '')
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]+/g, '')
      .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
      .replace(/\d{6}\s*-?\s*[1-4]\d{6}/g, '[주민번호]')
      .replace(/01[016789][-\s]?\d{3,4}[-\s]?\d{4}/g, '[연락처]')
      .replace(/0\d{1,2}[-\s]\d{3,4}[-\s]\d{4}/g, '[전화번호]')
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[이메일]')
      .replace(/(차트\s*(?:번호)?\s*[:#]?\s*|#)\d{3,}/g, '$1[번호]')
      .replace(/\b(?:19|20)\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/g, '[날짜]')
      .replace(/(환자|성함|이름)\s*[:：=]\s*[가-힣]{2,4}/g, '$1: [이름]')
      .replace(/([가-힣]{2,4})\s*님/g, function (m, word) {
        return SAI_HONORIFIC_EXCLUDES[word] ? m : '[이름]님';
      })
      .trim();
  }

  function saiIsSensitiveQuery(query) {
    const raw = String(query || '').toLowerCase();
    const qSpace = raw.replace(/[\s\u00A0\u1680\u2000-\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF\u00AD]+/g, ' ').trim();
    const qStrip = raw
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]+/g, '')
      .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
      .trim();
    const checks = [qSpace, qStrip];
    for (let i = 0; i < checks.length; i += 1) {
      const qn = checks[i];
      if (SAI_SENSITIVE_TERMS.some(function (t) { return qn.indexOf(t) !== -1; })) return true;
      if (/\d{6}\s*-?\s*[1-4]\d{6}/.test(qn)) return true;
      if (/(차트\s*(?:번호)?\s*[:#]?\s*)\d{3,}/.test(qn)) return true;
    }
    return false;
  }

  function saiNorm(s) {
    return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  }

  function saiTokenize(s) {
    const cleaned = String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]+/g, ' ');
    const words = cleaned.split(/\s+/).filter(function (w) { return w.length >= 2; });
    const compact = String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]+/g, '');
    const bigrams = [];
    for (let i = 0; i < Math.min(compact.length - 1, 50); i += 1) {
      bigrams.push(compact.slice(i, i + 2));
    }
    return words.concat(bigrams);
  }

  function saiMatchesAny(query, terms) {
    const raw = String(query || '').toLowerCase();
    const qSpace = raw.replace(/[\s\u00A0\u1680\u2000-\u200D\u2028\u2029\u202F\u205F\u2060\u3000\uFEFF\u00AD]+/g, ' ').trim();
    const qStrip = raw
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]+/g, '')
      .replace(/[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]+/g, ' ')
      .trim();
    return terms.some(function (t) { return qSpace.indexOf(t) !== -1 || qStrip.indexOf(t) !== -1; });
  }

  function saiIsLabBoardQuery(query) { return saiMatchesAny(query, SAI_LAB_TERMS); }
  function saiIsOrthoBoardQuery(query) { return saiMatchesAny(query, SAI_ORTHO_TERMS); }
  function saiIsProsthoQuery(query) { return saiMatchesAny(query, SAI_PROSTHO_TERMS); }

  function saiResolveDept(me) {
    const m = me || {};
    if (m.role === 'owner' || m.role === 'chief') return '원장·실장';
    const jg = String(m.jobGroup || m.job_group || '').trim();
    if (jg === 'desk') return '데스크';
    if (jg === 'lab') return '기공실';
    if (jg === 'sterilization_admin') return '상담·운영';
    if (jg === 'clinical_consult') return '진료실';
    const d = String(m.department || m.dept || '').trim();
    if (d.indexOf('데스크') !== -1) return '데스크';
    if (d.indexOf('기공') !== -1) return '기공실';
    if (d.indexOf('상담') !== -1 || d.indexOf('행정') !== -1 || d.indexOf('소독') !== -1) return '상담·운영';
    return '진료실';
  }

  function saiCanAdmin(me) {
    const role = me && me.role;
    return Boolean(me && me.approved === true && (role === 'owner' || role === 'chief'));
  }

  function saiCanEditNotes(me) {
    const role = me && me.role;
    return Boolean(me && me.approved === true && (role === 'owner' || role === 'chief' || role === 'manager'));
  }

  function saiNoteScopeMeta(scope) {
    const s = String(scope || 'owner_only_private');
    return SAI_NOTE_SCOPES.find(function (x) { return x.key === s; }) || SAI_NOTE_SCOPES[0];
  }

  function saiValidateNoteDraft(draft) {
    const d = draft && typeof draft === 'object' ? draft : {};
    const title = String(d.title || '').trim();
    if (!title) return { ok: false, error: '제목을 입력해 주세요.' };
    if (title.length > 120) return { ok: false, error: '제목은 120자 이내로 입력해 주세요.' };
    const deptRaw = String(d.dept || '공통').trim();
    const dept = SAI_NOTE_DEPTS.indexOf(deptRaw) !== -1 ? deptRaw : '공통';
    const scope = String(d.visibility_scope || 'owner_only_private').trim();
    if (!SAI_NOTE_SCOPES.some(function (x) { return x.key === scope; })) {
      return { ok: false, error: '공개 범위를 다시 선택해 주세요.' };
    }
    const allowedRaw = Array.isArray(d.allowed_depts) ? d.allowed_depts : [];
    const allowedSeen = {};
    const allowedDepts = [];
    allowedRaw.forEach(function (v) {
      const s = String(v || '').trim();
      if (SAI_NOTE_ALLOWED_DEPTS.indexOf(s) !== -1 && !allowedSeen[s]) {
        allowedSeen[s] = true;
        allowedDepts.push(s);
      }
    });
    if (scope === 'dept_only' && allowedDepts.length === 0) {
      return { ok: false, error: '부서전용은 허용 부서를 1개 이상 선택해 주세요.' };
    }
    const kwSrc = Array.isArray(d.keywords) ? d.keywords.join(',') : String(d.keywords || '');
    const kwSeen = {};
    const keywords = [];
    kwSrc.split(/[,\r\n]+/).forEach(function (v) {
      const s = v.trim();
      if (s && !kwSeen[s] && keywords.length < 30) {
        kwSeen[s] = true;
        keywords.push(s.slice(0, 40));
      }
    });
    const clSrc = Array.isArray(d.checklist) ? d.checklist.join('\n') : String(d.checklist || '');
    const checklist = clSrc.split(/\r?\n/).map(function (v) { return v.trim(); }).filter(Boolean).slice(0, 30);
    return {
      ok: true,
      value: {
        title: title,
        dept: dept,
        visibility_scope: scope,
        allowed_depts: scope === 'dept_only' ? allowedDepts : [],
        published: d.published === true,
        summary: String(d.summary || '').trim().slice(0, 2000),
        body: String(d.body || '').trim().slice(0, 20000),
        keywords: keywords,
        checklist: checklist,
        cautions: String(d.cautions || '').trim().slice(0, 2000)
      }
    };
  }

  function saiBuildNoteId(rawId) {
    const s = String(rawId || '').trim().replace(/[^A-Za-z0-9._:-]+/g, '');
    return s ? ('notion_note:' + s.replace(/^notion_note:/, '')) : '';
  }

  function saiCanUse(me) {
    return Boolean(me && me.approved === true && me.role && me.role !== 'deputy' && me.role !== 'pending');
  }

  function saiIsOwner(me) {
    return Boolean(me && me.approved === true && me.role === 'owner');
  }

  function saiScoreEntry(qNorm, qTokens, hay, deptMatch) {
    const hNorm = saiNorm(hay);
    if (!hNorm) return 0;
    let sc = 0;
    if (qNorm.length >= 2 && hNorm.indexOf(qNorm) !== -1) sc += 12;
    const seen = {};
    qTokens.forEach(function (t) {
      if (seen[t]) return;
      seen[t] = true;
      if (hNorm.indexOf(t) !== -1) sc += t.length >= 3 ? 2.2 : 0.9;
    });
    if (deptMatch) sc += 1.5;
    return sc;
  }

  function saiSearchChunks(chunks, query, dept, limit) {
    const qNorm = saiNorm(query);
    const qTokens = saiTokenize(query);
    const scored = [];
    (chunks || []).forEach(function (item) {
      if (!item || item.source_kind === 'slide_meta') return;
      const hay = [
        item.title,
        Array.isArray(item.keywords) ? item.keywords.join(' ') : '',
        item.summary,
        item.body,
        Array.isArray(item.checklist) ? item.checklist.join(' ') : '',
        item.cautions,
        item.source_label
      ].join(' ');
      const deptMatch = dept !== '원장·실장' && item.dept === dept;
      const sc = saiScoreEntry(qNorm, qTokens, hay, deptMatch);
      if (sc > 0) scored.push({ sc: sc, item: item });
    });
    scored.sort(function (a, b) {
      if (b.sc !== a.sc) return b.sc - a.sc;
      return String(b.item.updated_at || '').localeCompare(String(a.item.updated_at || ''));
    });
    return scored.slice(0, limit || 4);
  }

  function saiSearchSlides(chunks, query, prefNos, limit) {
    const slides = (chunks || []).filter(function (c) { return c && c.source_kind === 'slide_meta'; });
    if (!slides.length) return [];
    const byNo = {};
    slides.forEach(function (s) {
      const no = Array.isArray(s.slide_nos) && s.slide_nos.length ? s.slide_nos[0] : Number(s.source_id);
      if (Number.isFinite(no)) byNo[no] = s;
    });
    const maxN = limit || 3;
    const picked = [];
    const used = {};
    (prefNos || []).forEach(function (no) {
      if (byNo[no] && !used[no] && picked.length < maxN) {
        picked.push(byNo[no]);
        used[no] = true;
      }
    });
    if (picked.length >= maxN) return picked;
    const qNorm = saiNorm(query);
    const qTokens = saiTokenize(query);
    const scored = [];
    slides.forEach(function (s) {
      const no = Array.isArray(s.slide_nos) && s.slide_nos.length ? s.slide_nos[0] : Number(s.source_id);
      if (used[no]) return;
      const hay = [s.title, s.summary, s.body, Array.isArray(s.keywords) ? s.keywords.join(' ') : ''].join(' ');
      let sc = saiScoreEntry(qNorm, qTokens, hay, false);
      if (s.thumb_path) sc += 0.6;
      if (sc >= 1.8) scored.push({ sc: sc, s: s });
    });
    scored.sort(function (a, b) { return b.sc - a.sc; });
    scored.forEach(function (pair) {
      if (picked.length < maxN) picked.push(pair.s);
    });
    return picked;
  }

  function saiMapLedgerRows(rows, query) {
    const stop = { '기공차트': 1, '기공물': 1, '리메이크': 1, '장부': 1, '현황': 1, '조회': 1, '보여줘': 1, '목록': 1, '전체': 1, '확인': 1, '알려줘': 1 };
    const tokens = saiNorm(query).split(/[^0-9a-z가-힣#]+/).filter(function (t) { return t.length >= 2 && !stop[t]; });
    const wantRemake = saiNorm(query).indexOf('리메이크') !== -1;
    const wantWaiting = saiNorm(query).indexOf('대기') !== -1;
    const mapped = (rows || []).map(function (r) {
      const d = (r && r.data && typeof r.data === 'object') ? r.data : {};
      const ca = d.ca && typeof d.ca === 'object' ? d.ca : {};
      const isRemake = r.kind === 'remake';
      const status = isRemake
        ? (d.result ? '리메이크 · ' + d.result : '리메이크')
        : ((ca.c && ca.a) ? '장착 완료' : (ca.c || ca.a ? '진행중' : '장착 대기'));
      return {
        kind: isRemake ? 'remake' : 'chart',
        date: d.date || r.work_date || '',
        patient: d.name || '-',
        tooth: d.tooth || '-',
        type: d.kind || '-',
        lab: d.maker || d.writer || '-',
        status: status,
        memo: isRemake ? (d.error || d.remedy || '') : (d.memo || d.handoff || '')
      };
    });
    let filtered = mapped;
    if (wantRemake) {
      filtered = filtered.filter(function (x) { return x.kind === 'remake'; });
    } else if (wantWaiting) {
      filtered = filtered.filter(function (x) { return x.status.indexOf('대기') !== -1; });
    }
    if (tokens.length) {
      filtered = filtered.filter(function (x) {
        const blob = saiNorm([x.patient, x.tooth, x.type, x.lab, x.status, x.memo].join(' '));
        return tokens.every(function (t) { return blob.indexOf(t) !== -1; });
      });
    }
    return filtered.slice(0, 20);
  }

  function saiMapOrthoRows(rows, query) {
    const stop = { '교정보드': 1, '교정': 1, '보드': 1, '케이스': 1, '현황': 1, '조회': 1, '보여줘': 1, '전체': 1, '환자': 1, '다음': 1, '내원': 1, '확인': 1, '알려줘': 1 };
    const tokens = saiNorm(query).split(/[^0-9a-z가-힣#]+/).filter(function (t) { return t.length >= 2 && !stop[t]; });
    const mapped = (rows || []).filter(function (r) { return r && !r.archived; }).map(function (r) {
      const stageLabel = SAI_ORTHO_STAGE_LABELS[r.stage_key] || r.stage_key || '-';
      const status = r.ship_status || (r.early_rx ? '조기논의' : stageLabel);
      return {
        patient: r.patient_name || '-',
        step: stageLabel,
        delivery: r.ship_requested_at ? (r.ship_status || '배송요청 ' + r.ship_requested_at) : (r.ship_status || '-'),
        nextVisit: r.next_due || r.appt_target_date || '-',
        status: status,
        memo: r.next_action || r.memo || ''
      };
    });
    if (!tokens.length) return mapped.slice(0, 20);
    return mapped.filter(function (x) {
      const blob = saiNorm([x.patient, x.step, x.delivery, x.nextVisit, x.status, x.memo].join(' '));
      return tokens.every(function (t) { return blob.indexOf(t) !== -1; });
    }).slice(0, 20);
  }

  function saiBuildReminderText(mode, openGapCount, threshold, templates) {
    const tpl = templates && typeof templates === 'object' ? templates : {};
    if (mode === 'strict') {
      return tpl.strict || '현재 매뉴얼 전용 모드로 운영 중입니다. 누락 항목이 생기면 빈칸 장부에 계속 모입니다.';
    }
    const th = Number.isFinite(Number(threshold)) ? Math.max(1, Number(threshold)) : 3;
    const cnt = Math.max(0, Number(openGapCount) || 0);
    if (cnt <= th) {
      return String(tpl.low_gap || '전용 모드 전환 리마인드: 미해결 빈칸이 {count}건으로 기준({threshold}건) 이하입니다. 매뉴얼 전용 모드 전환을 검토해 보세요.')
        .replace(/\{count\}/g, String(cnt))
        .replace(/\{threshold\}/g, String(th));
    }
    return String(tpl.high_gap || '전용 모드 전환 리마인드: 미해결 빈칸 {count}건이 있습니다. 상위 {top}건을 매뉴얼에 보강한 뒤 전환하면 일관성이 높아집니다.')
      .replace(/\{count\}/g, String(cnt))
      .replace(/\{top\}/g, String(Math.min(5, cnt)));
  }

  function saiPromptsForDept(settingsPrompts, dept) {
    if (settingsPrompts && Array.isArray(settingsPrompts[dept]) && settingsPrompts[dept].length) {
      return settingsPrompts[dept].slice(0, 5);
    }
    return (SAI_GENERIC_PROMPTS[dept] || SAI_GENERIC_PROMPTS['진료실']).slice(0, 5);
  }

  function saiBadgeMeta(kind, uiTexts) {
    const t = uiTexts && typeof uiTexts === 'object' ? uiTexts : {};
    if (kind === 'supplement') return { cls: 'sai-badge-supp', label: t.badge_supplement || '🟡 일반 치과 보충 · 원장 확인' };
    if (kind === 'missing') return { cls: 'sai-badge-miss', label: t.badge_missing || '🟠 매뉴얼 미기재 · 원장·실장 확인' };
    return { cls: 'sai-badge-man', label: t.badge_manual || '🟢 우리 병원 매뉴얼' };
  }

  function saiResolveUiLabels(uiTexts) {
    const t = uiTexts && typeof uiTexts === 'object' ? uiTexts : {};
    const title = (typeof t.drawer_title === 'string' && t.drawer_title.trim()) ? t.drawer_title.trim() : '정플비서';
    const fabLabel = (typeof t.fab_label === 'string' && t.fab_label.trim()) ? t.fab_label.trim() : '🤖 정플비서';
    return {
      title: title,
      fabLabel: fabLabel,
      fabAriaLabel: title + ' 열기',
      drawerAriaLabel: '직원 허브 ' + title
    };
  }

  function saiStatusPillClass(status) {
    const s = String(status || '');
    if (s.indexOf('완료') !== -1 || s.indexOf('장착') !== -1) return 'green';
    if (s.indexOf('리메이크') !== -1 || s.indexOf('지연') !== -1) return 'red';
    if (s.indexOf('대기') !== -1 || s.indexOf('조기') !== -1) return 'amber';
    return 'blue';
  }
  /* staff-ai:test-end */

  const CSS = `
  .sai-fab{position:fixed;right:14px;bottom:calc(var(--hub2-dock-height,62px) + 14px);z-index:45;display:none;align-items:center;gap:6px;padding:10px 14px;border-radius:999px;border:1px solid var(--mint,#2fd9c4);background:#0f2a25;color:var(--ink,#e6f2ef);font-weight:800;font-size:13px;box-shadow:0 8px 24px rgba(0,0,0,.45);cursor:pointer}
  .sai-fab:hover{background:#153831}
  @media screen and (max-width:899px){.sai-fab.sai-ready{display:inline-flex}}
  .sai-backdrop{position:fixed;inset:0;background:rgba(4,9,8,.55);z-index:69;display:none}
  .sai-backdrop.open{display:block}
  .sai-drawer{position:fixed;top:0;right:0;bottom:0;width:min(440px,100vw);z-index:70;background:var(--card,#14201d);border-left:1px solid var(--line,#24332f);display:flex;flex-direction:column;transform:translateX(102%);transition:transform .2s ease;box-shadow:-12px 0 36px rgba(0,0,0,.48);color:var(--ink,#e6f2ef)}
  .sai-drawer.open{transform:translateX(0)}
  .sai-drawer.wide{width:min(1140px,96vw);left:50%;right:auto;transform:translateX(-50%);top:2vh;bottom:2vh;border:1px solid var(--line,#24332f);border-radius:14px;display:none}
  .sai-drawer.wide.open{display:flex;transform:translateX(-50%)}
  @media screen and (max-width:899px){.sai-drawer,.sai-drawer.wide{width:100vw;left:0;right:0;top:0;bottom:0;border-radius:0;border-left:0}.sai-drawer.wide.open{transform:none}#saiWideBtn{display:none}}
  .sai-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;border-bottom:1px solid var(--line,#24332f);background:var(--panel,#182823)}
  .sai-head-ttl{display:flex;align-items:center;gap:8px;font-weight:800;font-size:15px;min-width:0}
  .sai-head-act{display:flex;align-items:center;gap:5px;flex-shrink:0}
  .sai-ibtn{background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);border-radius:7px;padding:5px 8px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
  .sai-ibtn:hover{border-color:var(--mint,#2fd9c4)}
  .sai-subbar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding:7px 14px;border-bottom:1px solid var(--line,#24332f);background:rgba(13,23,21,.65);font-size:11.5px}
  .sai-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700;white-space:nowrap;border:1px solid transparent}
  .sai-pill.mint{background:rgba(47,217,196,.15);color:#7cf0e1;border-color:rgba(47,217,196,.35)}
  .sai-pill.blue{background:rgba(111,178,255,.15);color:#9ccaff;border-color:rgba(111,178,255,.35)}
  .sai-pill.green{background:rgba(63,185,80,.16);color:#8ce99a;border-color:rgba(63,185,80,.35)}
  .sai-pill.amber{background:rgba(227,179,65,.18);color:#ffd666;border-color:rgba(227,179,65,.4)}
  .sai-pill.red{background:rgba(255,123,118,.18);color:#ffaba8;border-color:rgba(255,123,118,.4)}
  .sai-pill.orange{background:rgba(255,159,67,.18);color:#ffc078;border-color:rgba(255,159,67,.4)}
  .sai-tabs{display:flex;gap:4px;padding:8px 12px 0;border-bottom:1px solid var(--line,#24332f);background:var(--card,#14201d)}
  .sai-tab{background:transparent;border:0;border-bottom:2px solid transparent;color:var(--gray,#8fa5a0);padding:8px 11px;font-size:13px;font-weight:700;cursor:pointer;white-space:nowrap}
  .sai-tab.active{color:var(--mint,#2fd9c4);border-bottom-color:var(--mint,#2fd9c4)}
  .sai-tab[hidden]{display:none}
  .sai-pane{display:none;flex:1;min-height:0;flex-direction:column;overflow:hidden}
  .sai-pane.active{display:flex}
  .sai-scroll{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
  .sai-welcome{background:var(--panel,#182823);border:1px solid var(--line,#24332f);border-radius:11px;padding:12px}
  .sai-welcome h4{font-size:13.5px;margin:0 0 8px;color:var(--mint,#2fd9c4)}
  .sai-quick-grid{display:flex;flex-direction:column;gap:6px}
  .sai-quick-btn{text-align:left;background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);padding:8px 10px;border-radius:8px;font-size:12.5px;cursor:pointer}
  .sai-quick-btn:hover{border-color:var(--mint,#2fd9c4);background:#10221e}
  .sai-quick-tools{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .sai-msg{display:flex;flex-direction:column}
  .sai-msg-user{align-self:flex-end;max-width:86%;background:#156f72;color:#fff;padding:8px 11px;border-radius:12px 12px 2px 12px;font-size:13px;white-space:pre-wrap;word-break:break-word}
  .sai-msg-bot{align-self:flex-start;width:100%;background:var(--panel,#182823);border:1px solid var(--line,#24332f);border-radius:12px 12px 12px 2px;padding:10px 12px;display:flex;flex-direction:column;gap:8px}
  .sai-msg-head{display:flex;flex-wrap:wrap;gap:5px;align-items:center}
  .sai-badge-man,.sai-badge-supp,.sai-badge-miss{display:inline-flex;align-items:center;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:800}
  .sai-badge-man{background:rgba(47,217,196,.18);color:#7cf0e1;border:1px solid rgba(47,217,196,.4)}
  .sai-badge-supp{background:rgba(227,179,65,.2);color:#ffd666;border:1px solid rgba(227,179,65,.45)}
  .sai-badge-miss{background:rgba(255,159,67,.2);color:#ffc078;border:1px solid rgba(255,159,67,.45)}
  .sai-reply{margin:0;font-size:13px;line-height:1.55;white-space:pre-wrap;word-break:break-word;color:var(--ink,#e6f2ef)}
  .sai-cit{font-size:11px;color:var(--gray,#8fa5a0);border-top:1px dashed var(--line,#24332f);padding-top:6px}
  .sai-a2ui{background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:7px}
  .sai-a2ui-ttl{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12.5px;font-weight:800;color:var(--ink,#e6f2ef)}
  .sai-check-item{display:flex;align-items:flex-start;gap:7px;font-size:12.5px;padding:4px 0;cursor:pointer}
  .sai-check-item input{margin-top:3px;accent-color:var(--mint,#2fd9c4)}
  .sai-check-item.done span{text-decoration:line-through;color:var(--gray,#8fa5a0)}
  .sai-caution{padding:7px 9px;border-radius:7px;background:rgba(227,179,65,.12);border-left:3px solid #e3b341;font-size:12px;color:#ffe599}
  .sai-privacy{font-size:11px;color:#9ccaff;background:rgba(111,178,255,.1);padding:5px 8px;border-radius:6px}
  .sai-tbl-wrap{overflow-x:auto;max-width:100%}
  .sai-tbl-wrap table{width:100%;border-collapse:collapse;font-size:11.5px;min-width:420px}
  .sai-tbl-wrap th,.sai-tbl-wrap td{padding:5px 6px;border-bottom:1px solid var(--line,#24332f);text-align:left;vertical-align:top}
  .sai-tbl-wrap th{color:var(--gray,#8fa5a0);font-weight:700;white-space:nowrap}
  .sai-slides-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:6px}
  .sai-slide-tile{border:1px solid var(--line,#24332f);border-radius:8px;background:var(--panel,#182823);color:var(--ink,#e6f2ef);padding:0;overflow:hidden;cursor:pointer;text-align:left}
  .sai-slide-tile:hover{border-color:var(--mint,#2fd9c4)}
  .sai-slide-tile img{width:100%;height:78px;object-fit:cover;display:block;background:#0a110f}
  .sai-slide-ph{height:58px;display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--gray,#8fa5a0);background:#0f1917}
  .sai-slide-cap{padding:5px 6px;font-size:11px;line-height:1.3}
  .sai-tree-opts{display:flex;flex-direction:column;gap:5px}
  .sai-tree-btn{text-align:left;background:var(--panel,#182823);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);border-radius:7px;padding:7px 9px;font-size:12.5px;cursor:pointer}
  .sai-tree-btn:hover{border-color:var(--mint,#2fd9c4)}
  .sai-tree-steps{margin:0;padding-left:18px;font-size:12.5px;display:flex;flex-direction:column;gap:4px}
  .sai-composer{border-top:1px solid var(--line,#24332f);padding:10px 12px;background:var(--panel,#182823);display:flex;flex-direction:column;gap:6px}
  .sai-form-row{display:flex;gap:6px;align-items:center}
  .sai-input{flex:1;min-width:0;background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);border-radius:8px;padding:8px 10px;font-size:13px}
  .sai-mic.listening{border-color:#ff7b76;background:rgba(255,123,118,.2);color:#ffaba8}
  .sai-send{background:var(--mint,#2fd9c4);color:#062421;border:0;border-radius:8px;padding:8px 12px;font-weight:800;font-size:13px;cursor:pointer;white-space:nowrap}
  .sai-status{font-size:11.5px;color:var(--gray,#8fa5a0);min-height:15px}
  .sai-cat-bar{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px}
  .sai-cat-btn{background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--gray,#8fa5a0);border-radius:99px;padding:5px 10px;font-size:12px;font-weight:700;cursor:pointer}
  .sai-cat-btn.active{color:#062421;background:var(--mint,#2fd9c4);border-color:var(--mint,#2fd9c4)}
  .sai-quiz-card{background:var(--panel,#182823);border:1px solid var(--line,#24332f);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:9px}
  .sai-quiz-choice{text-align:left;background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);border-radius:8px;padding:8px 10px;font-size:12.5px;cursor:pointer}
  .sai-quiz-choice.correct{border-color:#3fb950;background:rgba(63,185,80,.18);color:#b2f2bb}
  .sai-quiz-choice.wrong{border-color:#ff7b76;background:rgba(255,123,118,.18);color:#ffc9c9}
  .sai-quiz-exp{background:var(--bg,#0d1715);border-left:3px solid var(--mint,#2fd9c4);padding:8px 10px;border-radius:6px;font-size:12px;line-height:1.5}
  .sai-admin-sec{background:var(--panel,#182823);border:1px solid var(--line,#24332f);border-radius:10px;padding:11px;display:flex;flex-direction:column;gap:7px}
  .sai-admin-sec h4{margin:0;font-size:13px;color:var(--mint,#2fd9c4)}
  .sai-mode-grp{display:flex;gap:6px;flex-wrap:wrap}
  .sai-mode-btn{flex:1;min-width:130px;padding:8px;border-radius:8px;border:1px solid var(--line,#24332f);background:var(--bg,#0d1715);color:var(--gray,#8fa5a0);font-size:12px;font-weight:700;cursor:pointer}
  .sai-mode-btn.active{border-color:var(--mint,#2fd9c4);color:var(--ink,#e6f2ef);background:#12332c}
  .sai-prog{height:8px;border-radius:99px;background:var(--bg,#0d1715);overflow:hidden;border:1px solid var(--line,#24332f)}
  .sai-prog>i{display:block;height:100%;background:linear-gradient(90deg,#156f72,#2fd9c4)}
  .sai-list-row{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 0;border-bottom:1px dashed var(--line,#24332f);font-size:12px}
  .sai-list-row:last-child{border-bottom:0}
  .sai-field{display:flex;flex-direction:column;gap:4px;font-size:12px}
  .sai-field label{color:var(--gray,#8fa5a0);font-weight:700}
  .sai-field input,.sai-field select,.sai-field textarea{width:100%;background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);color:var(--ink,#e6f2ef);border-radius:7px;padding:6px 8px;font-size:12.5px}
  .sai-note-toolbar{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .sai-note-card{background:var(--panel,#182823);border:1px solid var(--line,#24332f);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:6px}
  .sai-note-head{display:flex;justify-content:space-between;align-items:flex-start;gap:6px}
  .sai-note-title{font-size:13px;font-weight:800;line-height:1.35;word-break:break-word}
  .sai-note-meta{display:flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:11px;color:var(--gray,#8fa5a0)}
  .sai-note-actions{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
  .sai-note-checks{display:flex;flex-wrap:wrap;gap:8px;padding:4px 0}
  .sai-note-checks label{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--ink,#e6f2ef);font-weight:600;cursor:pointer}
  .sai-btn-danger{background:rgba(255,123,118,.12);border:1px solid rgba(255,123,118,.45);color:#ffaba8;border-radius:7px;padding:6px 10px;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap}
  .sai-audit-item{background:var(--bg,#0d1715);border:1px solid var(--line,#24332f);border-radius:8px;padding:7px 9px;display:flex;flex-direction:column;gap:4px;font-size:11.5px}
  .sai-modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:85;display:none;align-items:center;justify-content:center;padding:16px}
  .sai-modal-mask.open{display:flex}
  .sai-modal{width:min(760px,96vw);max-height:90vh;overflow:auto;background:var(--card,#14201d);border:1px solid var(--line,#24332f);border-radius:12px;padding:14px;color:var(--ink,#e6f2ef);display:flex;flex-direction:column;gap:10px}
  .sai-modal img{max-width:100%;max-height:62vh;object-fit:contain;border-radius:8px;background:#090e0d;align-self:center}
  @media print{html:has(#saiDrawer.open),body:has(#saiDrawer.open){background:#fff!important;color:#111!important;height:auto!important;min-height:0!important;overflow:visible!important}.sai-fab,.sai-backdrop,.sai-modal-mask,.sai-composer,.sai-head-act,.sai-tabs{display:none!important}body:has(#saiDrawer.open)>#app,body:has(#saiDrawer.open)>footer{display:none!important}.sai-drawer.open,.sai-drawer.open .sai-pane.active,.sai-drawer.open .sai-scroll,.sai-drawer.open .sai-tbl-wrap{position:static!important;transform:none!important;width:100%!important;height:auto!important;max-height:none!important;overflow:visible!important;background:#fff!important;color:#111!important;border:0!important;box-shadow:none!important}.sai-drawer.open .sai-tbl-wrap table{min-width:0!important;width:100%!important;font-size:10px!important;word-break:break-word}.sai-drawer.open *{background:#fff!important;color:#111!important;border-color:#ccc!important}}
  `;

  const state = {
    initialized: false,
    sb: null,
    me: null,
    onOpenTool: null,
    open: false,
    wide: false,
    tab: 'chat',
    dept: '진료실',
    settings: {
      model_id: 'deepseek-flash',
      answer_mode: 'supplement',
      proxy_url: '',
      max_tokens: 2000,
      remind_gap_threshold: 3,
      quick_prompts_by_dept: SAI_GENERIC_PROMPTS,
      reminder_message_template: {},
      ui_texts: {}
    },
    chunks: [],
    prosthoTree: null,
    quizzesByCat: {},
    signedUrlCache: {},
    lastLoadedAt: 0,
    loadingData: false,
    reloadQueued: false,
    schemaReady: true,
    quiz: { cat: '진료실', idx: 0, answered: false, stats: {}, resultsById: {}, pendingById: {} },
    admin: { gapSummary: null, quizSummary: null },
    notes: { filterQ: '', filterScope: 'all', editingId: null, isNew: false, draft: null, msg: '', msgErr: false, saving: false, historyOpen: false, historyChunkId: null, historyRows: [], historyLoading: false, historyError: '' },
    recognition: null,
    listening: false,
    realtimeCh: null
  };

  let els = {};

  function injectStyleAndDom() {
    if (document.getElementById('saiStyle')) return;
    const st = document.createElement('style');
    st.id = 'saiStyle';
    st.textContent = CSS;
    document.head.appendChild(st);

    const wrap = document.createElement('div');
    wrap.id = 'saiRoot';
    wrap.innerHTML = [
      '<button type="button" class="sai-fab" id="saiFab" aria-label="정플비서 열기">🤖 정플비서</button>',
      '<div class="sai-backdrop" id="saiBackdrop"></div>',
      '<aside class="sai-drawer" id="saiDrawer" role="dialog" aria-label="직원 허브 정플비서" aria-hidden="true">',
      '  <div class="sai-head">',
      '    <div class="sai-head-ttl"><span>🤖</span><span id="saiDrawerTitle">정플비서</span></div>',
      '    <div class="sai-head-act">',
      '      <button type="button" class="sai-ibtn" id="saiRefreshBtn" title="최신 매뉴얼·설정 다시 읽기">↻</button>',
      '      <button type="button" class="sai-ibtn" id="saiWideBtn" aria-pressed="false">넓게 보기</button>',
      '      <button type="button" class="sai-ibtn" id="saiCloseBtn" aria-label="닫기">✕</button>',
      '    </div>',
      '  </div>',
      '  <div class="sai-subbar">',
      '    <span class="sai-pill blue" id="saiDeptChip">부서: 진료실</span>',
      '    <span class="sai-pill mint" id="saiEngineChip">deepseek-flash</span>',
      '    <span class="sai-pill amber" id="saiModeChip">매뉴얼 우선+보충</span>',
      '  </div>',
      '  <div class="sai-tabs" role="tablist">',
      '    <button type="button" class="sai-tab active" role="tab" data-sai-tab="chat" aria-selected="true">💬 빠른 질문</button>',
      '    <button type="button" class="sai-tab" role="tab" data-sai-tab="quiz" aria-selected="false">🎯 훈련·퀴즈</button>',
      '    <button type="button" class="sai-tab" role="tab" data-sai-tab="notes" aria-selected="false" hidden>📝 지식노트</button>',
      '    <button type="button" class="sai-tab" role="tab" data-sai-tab="admin" aria-selected="false" hidden>⚙️ 원장 관리</button>',
      '  </div>',
      '  <div class="sai-pane active" id="saiPaneChat">',
      '    <div class="sai-scroll" id="saiChatScroll">',
      '      <div class="sai-welcome" id="saiWelcomeBox">',
      '        <h4 id="saiWelcomeHead">진료실 빠른 질문</h4>',
      '        <div class="sai-quick-grid" id="saiQuickGrid"></div>',
      '        <div class="sai-quick-tools">',
      '          <button type="button" class="sai-ibtn" id="saiAskLabBtn">📋 기공차트 조회</button>',
      '          <button type="button" class="sai-ibtn" id="saiAskOrthoBtn">🦷 교정보드 조회</button>',
      '          <button type="button" class="sai-ibtn" id="saiClearChatBtn">대화 비우기</button>',
      '        </div>',
      '      </div>',
      '    </div>',
      '    <form class="sai-composer" id="saiChatForm">',
      '      <div class="sai-form-row">',
      '        <input type="text" class="sai-input" id="saiChatInput" placeholder="매뉴얼·준비물·기공차트·교정보드를 질문하세요">',
      '        <button type="button" class="sai-ibtn sai-mic" id="saiMicBtn" title="음성 질문(0원)">🎤</button>',
      '        <button type="submit" class="sai-send" id="saiSendBtn">전송</button>',
      '      </div>',
      '      <div style="font-size:11px;color:var(--gray,#8fa5a0)">환자 실명·주민번호·연락처·진료 메모는 일반 질문에 입력하지 마세요.</div>',
      '      <div class="sai-status" id="saiComposerStatus"></div>',
      '    </form>',
      '  </div>',
      '  <div class="sai-pane" id="saiPaneQuiz">',
      '    <div class="sai-scroll">',
      '      <div class="sai-admin-sec" style="flex-direction:row;justify-content:space-between;align-items:center">',
      '        <span style="font-size:12.5px;font-weight:700">누적 퀴즈 점수(내 기록)</span>',
      '        <span class="sai-pill mint" id="saiQuizScore">0 / 0</span>',
      '      </div>',
      '      <div class="sai-cat-bar" id="saiQuizCats"></div>',
      '      <div id="saiQuizHost"></div>',
      '    </div>',
      '  </div>',
      '  <div class="sai-pane" id="saiPaneAdmin">',
      '    <div class="sai-scroll" id="saiAdminHost"></div>',
      '  </div>',
      '  <div class="sai-pane" id="saiPaneNotes">',
      '    <div class="sai-scroll" id="saiNotesHost"></div>',
      '  </div>',
      '</aside>',
      '<div class="sai-modal-mask" id="saiSlideMask">',
      '  <div class="sai-modal">',
      '    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">',
      '      <strong id="saiSlideTitle">매뉴얼 사진 슬라이드</strong>',
      '      <button type="button" class="sai-ibtn" id="saiSlideCloseBtn">닫기</button>',
      '    </div>',
      '    <img id="saiSlideImg" alt="매뉴얼 슬라이드 확대">',
      '    <div id="saiSlideText" style="font-size:12.5px;line-height:1.5;color:var(--gray,#8fa5a0)"></div>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(wrap);

    els = {
      fab: document.getElementById('saiFab'),
      backdrop: document.getElementById('saiBackdrop'),
      drawer: document.getElementById('saiDrawer'),
      title: document.getElementById('saiDrawerTitle'),
      refreshBtn: document.getElementById('saiRefreshBtn'),
      wideBtn: document.getElementById('saiWideBtn'),
      closeBtn: document.getElementById('saiCloseBtn'),
      deptChip: document.getElementById('saiDeptChip'),
      engineChip: document.getElementById('saiEngineChip'),
      modeChip: document.getElementById('saiModeChip'),
      chatScroll: document.getElementById('saiChatScroll'),
      welcomeBox: document.getElementById('saiWelcomeBox'),
      welcomeHead: document.getElementById('saiWelcomeHead'),
      quickGrid: document.getElementById('saiQuickGrid'),
      chatForm: document.getElementById('saiChatForm'),
      chatInput: document.getElementById('saiChatInput'),
      micBtn: document.getElementById('saiMicBtn'),
      status: document.getElementById('saiComposerStatus'),
      quizScore: document.getElementById('saiQuizScore'),
      quizCats: document.getElementById('saiQuizCats'),
      quizHost: document.getElementById('saiQuizHost'),
      notesHost: document.getElementById('saiNotesHost'),
      adminHost: document.getElementById('saiAdminHost'),
      slideMask: document.getElementById('saiSlideMask'),
      slideTitle: document.getElementById('saiSlideTitle'),
      slideImg: document.getElementById('saiSlideImg'),
      slideText: document.getElementById('saiSlideText'),
      slideCloseBtn: document.getElementById('saiSlideCloseBtn')
    };

    bindEvents();
    setupSpeech();
  }

  function bindEvents() {
    els.fab.addEventListener('click', toggle);
    els.backdrop.addEventListener('click', close);
    els.closeBtn.addEventListener('click', close);
    els.wideBtn.addEventListener('click', toggleWide);
    els.refreshBtn.addEventListener('click', async function () {
      els.status.textContent = '최신 매뉴얼과 설정을 다시 읽는 중...';
      await loadKnowledge(true);
      renderHeaderChips();
      renderQuickPrompts();
      if (state.tab === 'quiz') renderQuiz();
      if (state.tab === 'notes') renderNotesPane();
      if (state.tab === 'admin') await loadAndRenderAdmin();
      els.status.textContent = '최신 내용을 반영했습니다.';
    });

    document.querySelectorAll('[data-sai-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.getAttribute('data-sai-tab'));
      });
    });

    els.chatForm.addEventListener('submit', function (e) {
      e.preventDefault();
      sendChat(els.chatInput.value);
    });

    document.getElementById('saiAskLabBtn').addEventListener('click', function () {
      sendChat('기공차트 현황 보여줘');
    });
    document.getElementById('saiAskOrthoBtn').addEventListener('click', function () {
      sendChat('교정보드 현황 보여줘');
    });
    document.getElementById('saiClearChatBtn').addEventListener('click', function () {
      els.chatScroll.innerHTML = '';
      els.chatScroll.appendChild(els.welcomeBox);
      els.status.textContent = '';
    });

    els.slideCloseBtn.addEventListener('click', function () { els.slideMask.classList.remove('open'); });
    els.slideMask.addEventListener('click', function (e) {
      if (e.target === els.slideMask) els.slideMask.classList.remove('open');
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (els.slideMask.classList.contains('open')) els.slideMask.classList.remove('open');
        else if (state.open) close();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.open) {
        loadKnowledge(false);
      }
    });
  }

  function setupSpeech() {
    const SpeechRec = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!SpeechRec) {
      els.micBtn.addEventListener('click', function () {
        els.status.textContent = '이 브라우저는 기본 음성 인식을 지원하지 않습니다. 크롬 또는 엣지 최신 버전을 이용해 주세요.';
      });
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'ko-KR';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    const supportsLocal = 'processLocally' in rec;
    if (!supportsLocal) {
      // 환자 음성 외부 서버 전송 방지를 위해 기기 내 음성 인식 미지원 브라우저는 마이크 입력을 비활성화한다.
      els.micBtn.addEventListener('click', function () {
        els.status.textContent = '이 브라우저는 기기 내 음성 인식을 지원하지 않아 환자 정보 보호를 위해 음성 입력을 차단했습니다. 크롬 최신 버전을 사용하거나 글자로 입력해 주세요.';
      });
      return;
    }
    rec.processLocally = true;
    state.recognition = rec;

    rec.onstart = function () {
      state.listening = true;
      els.micBtn.classList.add('listening');
      els.status.textContent = '기기 내 음성 인식 중... 말씀을 마치면 자동 입력됩니다.';
    };
    rec.onresult = function (evt) {
      const text = evt.results && evt.results[0] && evt.results[0][0] ? evt.results[0][0].transcript : '';
      if (text) {
        els.chatInput.value = text;
        els.status.textContent = '음성 입력 완료. 전송 버튼을 누르거나 엔터를 눌러 주세요.';
      }
    };
    rec.onerror = function () {
      els.status.textContent = '음성을 인식하지 못했습니다. 마이크 권한을 확인하거나 글자로 입력해 주세요.';
    };
    rec.onend = function () {
      state.listening = false;
      els.micBtn.classList.remove('listening');
    };
    els.micBtn.addEventListener('click', function () {
      if (state.listening) {
        try { rec.stop(); } catch (_) {}
        return;
      }
      try { rec.start(); } catch (_) {
        els.status.textContent = '음성 인식을 시작하지 못했습니다. 잠시 후 다시 눌러 주세요.';
      }
    });
  }

  async function loadKnowledge(force) {
    if (!state.sb || !saiCanUse(state.me)) return;
    if (!force && state.lastLoadedAt && Date.now() - state.lastLoadedAt < 15000) return;
    if (state.loadingData) {
      if (force) state.reloadQueued = true;
      return;
    }
    state.loadingData = true;
    try {
      const [cfgRes, chunkRes, pqRes, myQuizRes] = await Promise.all([
        state.sb.from('staff_ai_settings').select('key,value'),
        state.sb.from('staff_ai_manual_chunks')
          .select('id,source_kind,source_id,dept,title,summary,body,keywords,checklist,cautions,source_label,slide_nos,thumb_path,hub_link,allowed_depts,visibility_scope,published,updated_at')
          .order('updated_at', { ascending: false })
          .limit(1000),
        state.sb.from('staff_ai_protocols_quizzes')
          .select('id,kind,category,payload,sort_order,enabled')
          .eq('enabled', true)
          .order('sort_order', { ascending: true }),
        state.sb.rpc('staff_ai_my_quiz_stats')
      ]);

      if (cfgRes && cfgRes.error) {
        state.schemaReady = false;
      } else {
        state.schemaReady = true;
        if (Array.isArray(cfgRes?.data)) {
          cfgRes.data.forEach(function (r) {
            if (r && r.key) state.settings[r.key] = r.value;
          });
        }
      }
      if (chunkRes && !chunkRes.error && Array.isArray(chunkRes.data)) {
        state.chunks = chunkRes.data;
      }
      if (pqRes && !pqRes.error && Array.isArray(pqRes.data)) {
        const qMap = {};
        let tree = null;
        pqRes.data.forEach(function (row) {
          if (row.kind === 'prostho_tree' && row.payload && row.payload.nodes) {
            tree = row.payload;
          } else if (row.kind === 'quiz' && row.payload) {
            const cat = row.category || '진료실';
            if (!qMap[cat]) qMap[cat] = [];
            qMap[cat].push(Object.assign({}, row.payload, { id: row.id }));
          }
        });
        state.prosthoTree = tree;
        state.quizzesByCat = qMap;
      }
      if (myQuizRes && !myQuizRes.error && myQuizRes.data && typeof myQuizRes.data === 'object') {
        state.quiz.stats = myQuizRes.data;
      }
      state.lastLoadedAt = Date.now();
    } catch (_) {
      state.schemaReady = false;
    } finally {
      state.loadingData = false;
      renderHeaderChips();
      renderQuickPrompts();
      if (state.reloadQueued) {
        state.reloadQueued = false;
        loadKnowledge(true);
      }
    }
  }

  function subscribeRealtime() {
    if (!state.sb || state.realtimeCh || typeof state.sb.channel !== 'function') return;
    try {
      state.realtimeCh = state.sb.channel('staff_ai_live_sync')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'staff_ai_manual_chunks' }, function () {
          loadKnowledge(true);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'staff_ai_manual_chunks' }, function () {
          loadKnowledge(true);
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'staff_ai_settings' }, function () {
          loadKnowledge(true);
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'staff_ai_settings' }, function () {
          loadKnowledge(true);
        })
        .subscribe();
    } catch (_) {
      // 실시간 채널 미지원 환경은 무시(열기/새로고침 시 자동 재조회)
    }
  }

  function renderHeaderChips() {
    const ui = state.settings.ui_texts || {};
    const labels = saiResolveUiLabels(ui);
    els.title.textContent = labels.title;
    if (els.fab) {
      els.fab.textContent = labels.fabLabel;
      els.fab.setAttribute('aria-label', labels.fabAriaLabel);
    }
    if (els.drawer) els.drawer.setAttribute('aria-label', labels.drawerAriaLabel);
    const hdrBtn = document.getElementById('staffAiBtn');
    if (hdrBtn) hdrBtn.textContent = labels.fabLabel;
    els.deptChip.textContent = '부서: ' + state.dept;
    const modelId = state.settings.model_id || 'deepseek-flash';
    const hasProxy = Boolean(saiSafeProxyUrl(state.settings.proxy_url));
    els.engineChip.textContent = hasProxy ? modelId : (state.schemaReady ? modelId + ' (로컬 검색)' : 'DB 적용 대기');
    els.engineChip.className = hasProxy ? 'sai-pill green' : 'sai-pill blue';

    const strict = state.settings.answer_mode === 'strict';
    els.modeChip.textContent = strict ? '매뉴얼 전용' : '매뉴얼 우선+보충';
    els.modeChip.className = strict ? 'sai-pill orange' : 'sai-pill amber';

    const notesBtn = document.querySelector('[data-sai-tab="notes"]');
    if (notesBtn) notesBtn.hidden = !saiCanEditNotes(state.me);
    const adminBtn = document.querySelector('[data-sai-tab="admin"]');
    if (adminBtn) adminBtn.hidden = !saiCanAdmin(state.me);
  }

  function renderQuickPrompts() {
    els.welcomeHead.textContent = state.dept + ' 빠른 질문';
    const prompts = saiPromptsForDept(state.settings.quick_prompts_by_dept, state.dept);
    els.quickGrid.innerHTML = '';
    prompts.forEach(function (q) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sai-quick-btn';
      btn.textContent = q;
      btn.addEventListener('click', function () { sendChat(q); });
      els.quickGrid.appendChild(btn);
    });
  }

  async function resolveSlideThumbUrl(thumbPath) {
    if (!thumbPath || !state.sb || !state.sb.storage) return '';
    if (state.signedUrlCache[thumbPath]) return state.signedUrlCache[thumbPath];
    try {
      const res = await state.sb.storage.from('manual-media').createSignedUrl(thumbPath, 300);
      if (!res.error && res.data && res.data.signedUrl) {
        state.signedUrlCache[thumbPath] = res.data.signedUrl;
        return res.data.signedUrl;
      }
    } catch (_) {}
    return '';
  }

  async function queryLiveBoards(query, wantLab, wantOrtho) {
    const privacyNote = (state.settings.ui_texts && state.settings.ui_texts.privacy_note)
      || '환자 데이터는 외부 AI 서버로 전송하지 않고 로그인 직원 권한으로 직접 조회했습니다.';
    const blocks = [];
    const citations = [];

    if (wantLab) {
      const r = await state.sb.from('ledger')
        .select('id,kind,data,work_date,created_at')
        .order('work_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200);
      if (r.error) {
        blocks.push({ type: 'notice', text: '기공차트를 조회하지 못했습니다: ' + (r.error.message || '권한을 확인하세요.') });
      } else {
        const rawLen = Array.isArray(r.data) ? r.data.length : 0;
        const rows = saiMapLedgerRows(r.data || [], query);
        blocks.push({
          type: 'board_table',
          board: 'labChart',
          title: '기공차트 실시간 조회 (' + rows.length + '건' + (rawLen >= 200 ? ' · 최근 200건 범위 내' : '') + ')',
          privacyNote: privacyNote,
          toolCode: 'lab_remake_ledger',
          columns: ['날짜', '환자', '치식', '보철 종류', '기공처', '상태', '메모'],
          rows: rows
        });
        citations.push('public.ledger (JWT/RLS 직접 조회 · 외부 미전송)');
      }
    }

    if (wantOrtho) {
      const r = await state.sb.from('ortho_cases')
        .select('id,patient_name,chart_no,case_type,stage_key,early_rx,ship_requested_at,appt_target_date,ship_status,staff,next_action,next_due,memo,archived,created_at')
        .eq('deleted', false)
        .order('next_due', { ascending: true })
        .limit(200);
      if (r.error) {
        blocks.push({ type: 'notice', text: '교정보드를 조회하지 못했습니다: ' + (r.error.message || '권한을 확인하세요.') });
      } else {
        const rawLen = Array.isArray(r.data) ? r.data.length : 0;
        const rows = saiMapOrthoRows(r.data || [], query);
        blocks.push({
          type: 'board_table',
          board: 'orthoBoard',
          title: '교정보드 실시간 조회 (' + rows.length + '건' + (rawLen >= 200 ? ' · 상위 200건 범위 내' : '') + ')',
          privacyNote: privacyNote,
          toolCode: 'ortho',
          columns: ['환자', '단계', '배송', '다음 내원', '상태', '메모'],
          rows: rows
        });
        citations.push('public.ortho_cases (JWT/RLS 직접 조회 · 외부 미전송)');
      }
    }

    return {
      ok: true,
      model: 'direct-rls',
      externalSent: false,
      sourceBadge: 'manual',
      citations: citations,
      blocks: blocks,
      reply: '로그인 직원 권한으로 원내 보드에서 바로 조회했습니다. 환자 정보는 외부 AI 서버로 전송하지 않았습니다.',
      gapLogged: false
    };
  }

  async function callWorkerProxy(query, manualHits, slideHits) {
    const proxyUrl = saiSafeProxyUrl(state.settings.proxy_url);
    if (!proxyUrl || !state.sb || !state.sb.auth) return null;
    const sesRes = await state.sb.auth.getSession();
    const token = sesRes?.data?.session?.access_token;
    if (!token) return null;

    // 공개(published===true) 항목의 식별자만 전송 — 미공개 초안·본문 원문은 외부로 보내지 않음.
    const pubManualIds = (manualHits || [])
      .map(function (h) { return h && h.item ? h.item : h; })
      .filter(function (m) { return m && m.published === true && m.id; })
      .map(function (m) { return String(m.id); })
      .slice(0, 6);
    const pubSlideNos = (slideHits || [])
      .filter(function (s) { return s && s.published === true; })
      .map(function (s) { return Array.isArray(s.slide_nos) && s.slide_nos.length ? Number(s.slide_nos[0]) : Number(s.source_id); })
      .filter(function (n) { return Number.isInteger(n) && n > 0; })
      .slice(0, 4);

    const endpoint = proxyUrl + '/api/chat';
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 25000) : null;
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token
        },
        body: JSON.stringify({
          query: saiMaskPii(query),
          dept: state.dept,
          manualIds: pubManualIds,
          slideNos: pubSlideNos
        }),
        signal: ctrl ? ctrl.signal : undefined
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function logGapToDb(query, badge) {
    if (!state.sb || !state.schemaReady) return false;
    if (saiIsLabBoardQuery(query) || saiIsOrthoBoardQuery(query) || saiIsSensitiveQuery(query)) return false;
    try {
      const res = await state.sb.rpc('staff_ai_log_gap', {
        p_question: saiMaskPii(query).slice(0, 240),
        p_dept: state.dept,
        p_badge: badge === 'supplement' ? 'supplement' : 'missing'
      });
      return Boolean(res && !res.error && res.data != null);
    } catch (_) {
      return false;
    }
  }

  function buildChecklistBlock(block) {
    const card = document.createElement('div');
    card.className = 'sai-a2ui';
    const items = Array.isArray(block.items) ? block.items : [];
    const cnt = document.createElement('span');
    cnt.className = 'sai-pill mint';
    cnt.textContent = '0 / ' + items.length;
    const ttl = document.createElement('div');
    ttl.className = 'sai-a2ui-ttl';
    const tSpan = document.createElement('span');
    tSpan.textContent = '✅ ' + (block.title || '체크리스트');
    ttl.appendChild(tSpan);
    ttl.appendChild(cnt);
    card.appendChild(ttl);

    items.forEach(function (txt) {
      const label = document.createElement('label');
      label.className = 'sai-check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.addEventListener('change', function () {
        label.classList.toggle('done', cb.checked);
        const done = card.querySelectorAll('input:checked').length;
        cnt.textContent = done + ' / ' + items.length;
      });
      const sp = document.createElement('span');
      sp.textContent = String(txt || '');
      label.appendChild(cb);
      label.appendChild(sp);
      card.appendChild(label);
    });
    if (block.caution) {
      const c = document.createElement('div');
      c.className = 'sai-caution';
      c.textContent = '주의: ' + block.caution;
      card.appendChild(c);
    }
    return card;
  }

  function buildSlidesBlock(block) {
    const card = document.createElement('div');
    card.className = 'sai-a2ui';
    card.innerHTML = '<div class="sai-a2ui-ttl"><span>🖼️ ' + saiEsc(block.title || '관련 매뉴얼 사진 슬라이드') + '</span></div>';
    const grid = document.createElement('div');
    grid.className = 'sai-slides-grid';

    (block.slides || []).forEach(function (s) {
      const no = Array.isArray(s.slide_nos) && s.slide_nos.length ? s.slide_nos[0] : (s.no || s.source_id || '');
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'sai-slide-tile';
      const ph = document.createElement('div');
      ph.className = 'sai-slide-ph';
      ph.textContent = s.thumb_path ? '슬라이드 ' + no + ' 불러오는 중' : '사진 업로드 대기 · ' + no + '쪽';
      tile.appendChild(ph);
      const cap = document.createElement('div');
      cap.className = 'sai-slide-cap';
      cap.innerHTML = '<strong>' + saiEsc(no) + '쪽</strong> · ' + saiEsc(s.title || '');
      tile.appendChild(cap);

      let resolvedUrl = '';
      if (s.thumb_path) {
        resolveSlideThumbUrl(s.thumb_path).then(function (url) {
          if (!url) return;
          resolvedUrl = url;
          const img = document.createElement('img');
          img.src = url;
          img.alt = '슬라이드 ' + no;
          img.loading = 'lazy';
          ph.replaceWith(img);
        });
      }
      tile.addEventListener('click', function () {
        els.slideTitle.textContent = (no ? no + '쪽 · ' : '') + (s.title || '매뉴얼 사진 슬라이드');
        if (resolvedUrl) {
          els.slideImg.src = resolvedUrl;
          els.slideImg.style.display = 'block';
        } else {
          els.slideImg.style.display = 'none';
        }
        els.slideText.textContent = s.body || s.summary || s.text || '';
        els.slideMask.classList.add('open');
      });
      grid.appendChild(tile);
    });
    card.appendChild(grid);
    return card;
  }

  function buildBoardTableBlock(block) {
    const card = document.createElement('div');
    card.className = 'sai-a2ui';
    const ttl = document.createElement('div');
    ttl.className = 'sai-a2ui-ttl';
    const tSpan = document.createElement('span');
    tSpan.textContent = '📋 ' + (block.title || '원내 보드 조회');
    ttl.appendChild(tSpan);
    if (block.toolCode && typeof state.onOpenTool === 'function') {
      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'sai-ibtn';
      goBtn.textContent = '전체 열기 ↗';
      goBtn.addEventListener('click', function () {
        close();
        state.onOpenTool(block.toolCode);
      });
      ttl.appendChild(goBtn);
    }
    card.appendChild(ttl);

    const pNote = document.createElement('div');
    pNote.className = 'sai-privacy';
    pNote.textContent = block.privacyNote || '외부 AI 서버 미전송 · 원내 직접 조회';
    card.appendChild(pNote);

    const rows = Array.isArray(block.rows) ? block.rows : [];
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:12px;color:var(--gray,#8fa5a0);padding:6px 0';
      empty.textContent = '조건에 맞는 기록이 없습니다.';
      card.appendChild(empty);
      return card;
    }

    const wrap = document.createElement('div');
    wrap.className = 'sai-tbl-wrap';
    const cols = Array.isArray(block.columns) ? block.columns : [];
    const keys = block.board === 'orthoBoard'
      ? ['patient', 'step', 'delivery', 'nextVisit', 'status', 'memo']
      : ['date', 'patient', 'tooth', 'type', 'lab', 'status', 'memo'];
    wrap.innerHTML = '<table><thead><tr>' +
      cols.map(function (c) { return '<th>' + saiEsc(c) + '</th>'; }).join('') +
      '</tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr>' + keys.map(function (k) {
          if (k === 'status') {
            return '<td><span class="sai-pill ' + saiStatusPillClass(r[k]) + '">' + saiEsc(r[k] || '-') + '</span></td>';
          }
          return '<td>' + saiEsc(r[k] || '') + '</td>';
        }).join('') + '</tr>';
      }).join('') +
      '</tbody></table>';
    card.appendChild(wrap);
    return card;
  }

  function buildProsthoTreeBlock() {
    const tree = state.prosthoTree;
    const card = document.createElement('div');
    card.className = 'sai-a2ui';
    if (!tree || !tree.nodes) {
      card.textContent = '보철 프로토콜 분기 데이터가 아직 DB에 적재되지 않았습니다.';
      if (typeof state.onOpenTool === 'function') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'sai-ibtn';
        b.textContent = '보철 장착 프로토콜 도구 열기 ↗';
        b.addEventListener('click', function () { close(); state.onOpenTool('prosthesis_protocol'); });
        card.appendChild(b);
      }
      return card;
    }
    const startId = tree.startId;
    const history = [startId];
    function renderNode() {
      const node = tree.nodes[history[history.length - 1]];
      if (!node) return;
      card.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'sai-a2ui-ttl';
      head.innerHTML = '<span>🧩 ' + saiEsc(node.title || '보철 장착 프로토콜 진단') + '</span>' +
        (node.badge ? '<span class="sai-pill mint">' + saiEsc(node.badge) + '</span>' : '');
      card.appendChild(head);
      if (node.desc) {
        const d = document.createElement('div');
        d.style.fontSize = '12.5px';
        d.textContent = node.desc;
        card.appendChild(d);
      }
      if (Array.isArray(node.steps) && node.steps.length) {
        const ol = document.createElement('ol');
        ol.className = 'sai-tree-steps';
        node.steps.forEach(function (st) {
          const li = document.createElement('li');
          li.textContent = st;
          ol.appendChild(li);
        });
        card.appendChild(ol);
      }
      if (node.caution) {
        const c = document.createElement('div');
        c.className = 'sai-caution';
        c.textContent = '주의: ' + node.caution;
        card.appendChild(c);
      }
      if (Array.isArray(node.options) && node.options.length) {
        const ow = document.createElement('div');
        ow.className = 'sai-tree-opts';
        node.options.forEach(function (opt) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sai-tree-btn';
          btn.textContent = '▸ ' + opt.label;
          btn.addEventListener('click', function () {
            if (tree.nodes[opt.next]) {
              history.push(opt.next);
              renderNode();
            }
          });
          ow.appendChild(btn);
        });
        card.appendChild(ow);
      }
      const nav = document.createElement('div');
      nav.style.cssText = 'display:flex;gap:6px;margin-top:4px';
      if (history.length > 1) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'sai-ibtn';
        back.textContent = '← 뒤로';
        back.addEventListener('click', function () { history.pop(); renderNode(); });
        nav.appendChild(back);
      }
      const rst = document.createElement('button');
      rst.type = 'button';
      rst.className = 'sai-ibtn';
      rst.textContent = '처음부터';
      rst.addEventListener('click', function () { history.length = 0; history.push(startId); renderNode(); });
      nav.appendChild(rst);
      card.appendChild(nav);
    }
    renderNode();
    return card;
  }

  function appendUserMsg(text) {
    const wrap = document.createElement('div');
    wrap.className = 'sai-msg';
    const b = document.createElement('div');
    b.className = 'sai-msg-user';
    b.textContent = text;
    wrap.appendChild(b);
    els.chatScroll.appendChild(wrap);
    els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
  }

  function appendBotMsg(res) {
    const wrap = document.createElement('div');
    wrap.className = 'sai-msg';
    const box = document.createElement('div');
    box.className = 'sai-msg-bot';

    const bm = saiBadgeMeta(res.sourceBadge, state.settings.ui_texts);
    const head = document.createElement('div');
    head.className = 'sai-msg-head';
    head.innerHTML = '<span class="' + bm.cls + '">' + saiEsc(bm.label) + '</span>' +
      (res.externalSent === false
        ? '<span class="sai-pill blue">외부 미전송</span>'
        : '<span class="sai-pill mint">' + saiEsc(res.model || 'deepseek-flash') + '</span>');
    box.appendChild(head);

    const p = document.createElement('p');
    p.className = 'sai-reply';
    p.textContent = res.reply || '';
    box.appendChild(p);

    (res.blocks || []).forEach(function (blk) {
      if (blk.type === 'prostho_tree') box.appendChild(buildProsthoTreeBlock());
      else if (blk.type === 'checklist') box.appendChild(buildChecklistBlock(blk));
      else if (blk.type === 'slides') box.appendChild(buildSlidesBlock(blk));
      else if (blk.type === 'board_table') box.appendChild(buildBoardTableBlock(blk));
      else if (blk.type === 'notice') {
        const n = document.createElement('div');
        n.className = 'sai-caution';
        n.textContent = blk.text || '';
        box.appendChild(n);
      }
    });

    if (Array.isArray(res.citations) && res.citations.length) {
      const cit = document.createElement('div');
      cit.className = 'sai-cit';
      cit.textContent = '근거: ' + res.citations.join(' · ');
      box.appendChild(cit);
    }

    wrap.appendChild(box);
    els.chatScroll.appendChild(wrap);
    els.chatScroll.scrollTop = els.chatScroll.scrollHeight;
  }

  async function sendChat(rawText) {
    const query = String(rawText || '').trim();
    if (!query) return;
    if (!state.open) open();
    switchTab('chat');
    appendUserMsg(query);
    els.chatInput.value = '';
    els.status.textContent = '응답을 준비하고 있습니다...';

    // 1) 기공차트·교정보드: 절대 외부 AI 서버로 보내지 않고 로그인 JWT/RLS 직접 조회
    const wantLab = saiIsLabBoardQuery(query);
    const wantOrtho = saiIsOrthoBoardQuery(query);
    if (wantLab || wantOrtho) {
      const boardRes = await queryLiveBoards(query, wantLab, wantOrtho);
      appendBotMsg(boardRes);
      els.status.textContent = '';
      return;
    }

    // 2) 보철 프로토콜 분기 진단 카드
    if (saiIsProsthoQuery(query)) {
      appendBotMsg({
        ok: true,
        model: 'protocol-tree',
        externalSent: false,
        sourceBadge: 'manual',
        citations: ['보철 장착 프로토콜 분기 데이터'],
        blocks: [{ type: 'prostho_tree' }],
        reply: '현재 상황에 맞는 버튼을 눌러 단계별로 확인하세요. 뒤로가기와 처음부터를 바로 쓸 수 있습니다.',
        gapLogged: false
      });
      els.status.textContent = '';
      return;
    }

    // 2-1) 환자 식별·진료메모 질의: 외부 AI 서버 전송 및 빈칸 장부 기록 전면 차단
    if (saiIsSensitiveQuery(query)) {
      appendBotMsg({
        ok: true,
        model: 'privacy-guard',
        externalSent: false,
        sourceBadge: 'missing',
        citations: [],
        blocks: [],
        reply: '환자 식별·차트번호·진료 메모가 포함된 질문은 외부 AI 서버로 보내거나 빈칸 장부에 기록하지 않습니다. 원내 보드나 덴트웹에서 직접 확인해 주세요.',
        gapLogged: false
      });
      els.status.textContent = '';
      return;
    }

    // 3) RLS 보호 최신 매뉴얼 검색 (매뉴얼 수정 즉시 반영)
    await loadKnowledge(false);
    const hits = saiSearchChunks(state.chunks, query, state.dept, 4);
    const strongHit = hits.length > 0 && hits[0].sc >= 2.2;
    const prefSlides = [];
    hits.forEach(function (h) {
      (h.item.slide_nos || []).forEach(function (no) {
        if (prefSlides.indexOf(no) === -1) prefSlides.push(no);
      });
    });
    const slideHits = saiSearchSlides(state.chunks, query, prefSlides, 3);
    const strict = state.settings.answer_mode === 'strict';
    const hasDraftHit = strongHit && hits[0].item.published === false;

    // 미공개 초안이 최우선 일치하면 외부 AI로 보내지 않고 원장·실장용 로컬 표시만 수행
    if (hasDraftHit) {
      const draft = hits[0].item;
      const dBlocks = [];
      if (Array.isArray(draft.checklist) && draft.checklist.length) {
        dBlocks.push({ type: 'checklist', title: draft.title + ' 체크리스트', items: draft.checklist.slice(0, 8), caution: draft.cautions || '' });
      }
      appendBotMsg({
        ok: true,
        model: 'draft-local',
        externalSent: false,
        sourceBadge: 'manual',
        citations: ['비공개 초안 · ' + (draft.source_label || draft.title) + ' (외부 미전송)'],
        blocks: dBlocks,
        reply: draft.summary || draft.body.slice(0, 300) || draft.title,
        gapLogged: false
      });
      els.status.textContent = '';
      return;
    }

    if (strict && !strongHit) {
      const logged = await logGapToDb(query, 'missing');
      appendBotMsg({
        ok: true,
        model: 'manual-strict',
        externalSent: false,
        sourceBadge: 'missing',
        citations: [],
        blocks: [],
        reply: logged
          ? '우리 병원 매뉴얼에 해당 내용이 기재되어 있지 않습니다. 원장·실장님께 확인해 주세요. 매뉴얼 빈칸 장부에 익명으로 기록했습니다.'
          : '우리 병원 매뉴얼에 해당 내용이 기재되어 있지 않습니다. 원장·실장님께 직접 확인해 주세요.(빈칸 장부 기록 실패)',
        gapLogged: logged
      });
      els.status.textContent = '';
      return;
    }

    // 4) Cloudflare Workers 중계 서버(deepseek-flash) 호출 (공개 매뉴얼 ID만 전송)
    const workerRes = await callWorkerProxy(query, hits, slideHits);
    if (workerRes && workerRes.ok) {
      const blocks = [];
      const usedIds = Array.isArray(workerRes.usedManualIds) ? workerRes.usedManualIds : [];
      const citedHits = usedIds.length
        ? hits.filter(function (h) { return usedIds.indexOf(String(h.item.id)) !== -1; })
        : [];
      const usedSlides = Array.isArray(workerRes.usedSlideNos) ? workerRes.usedSlideNos : [];
      const citedSlides = usedSlides.length
        ? slideHits.filter(function (s) {
            const no = Array.isArray(s.slide_nos) && s.slide_nos.length ? Number(s.slide_nos[0]) : Number(s.source_id);
            return usedSlides.indexOf(no) !== -1;
          })
        : [];
      if (Array.isArray(workerRes.checklist) && workerRes.checklist.length) {
        blocks.push({
          type: 'checklist',
          title: (citedHits[0] && citedHits[0].item.title ? citedHits[0].item.title + ' 체크리스트' : '실행 체크리스트'),
          items: workerRes.checklist,
          caution: workerRes.caution || ''
        });
      }
      if (citedSlides.length) {
        blocks.push({ type: 'slides', title: '관련 매뉴얼 사진 슬라이드', slides: citedSlides });
      }
      const citations = citedHits.slice(0, 3).map(function (h) { return h.item.source_label || h.item.title; });
      const needGap = workerRes.gapLogRequired === true || workerRes.sourceBadge === 'supplement' || workerRes.sourceBadge === 'missing';
      const logged = needGap ? await logGapToDb(query, workerRes.sourceBadge) : false;
      appendBotMsg({
        ok: true,
        model: workerRes.model || state.settings.model_id || 'deepseek-flash',
        externalSent: workerRes.externalSent !== false,
        sourceBadge: workerRes.sourceBadge || 'manual',
        citations: citations,
        blocks: blocks,
        reply: (workerRes.reply || '') + (needGap && !logged ? '\n(빈칸 장부 기록에 실패했습니다. 원장·실장님께 직접 확인해 주세요.)' : ''),
        gapLogged: logged
      });
      els.status.textContent = '';
      return;
    }

    // 5) 중계 서버 미배포 또는 일시 장애 시 로컬 RLS 근거 응답(폴백)
    if (strongHit) {
      const top = hits[0].item;
      const blocks = [];
      if (Array.isArray(top.checklist) && top.checklist.length) {
        blocks.push({ type: 'checklist', title: top.title + ' 체크리스트', items: top.checklist.slice(0, 8), caution: top.cautions || '' });
      }
      if (slideHits.length) {
        blocks.push({ type: 'slides', title: '관련 매뉴얼 사진 슬라이드', slides: slideHits });
      }
      appendBotMsg({
        ok: true,
        model: 'local-rls',
        externalSent: false,
        sourceBadge: 'manual',
        citations: hits.slice(0, 3).map(function (h) { return h.item.source_label || h.item.title; }),
        blocks: blocks,
        reply: top.summary || top.body.slice(0, 300) || top.title,
        gapLogged: false
      });
      els.status.textContent = '';
      return;
    }

    const badge = strict ? 'missing' : 'supplement';
    const logged = await logGapToDb(query, badge);
    appendBotMsg({
      ok: true,
      model: 'local-rls',
      externalSent: false,
      sourceBadge: badge,
      citations: [],
      blocks: [],
      reply: !state.schemaReady
        ? 'AI 도우미 2차 DB 마이그레이션이 아직 운영에 적용되지 않았습니다. 승인 후 적용되면 최신 매뉴얼과 AI 응답이 연결됩니다.'
        : (logged
          ? '우리 병원 매뉴얼에서 일치하는 항목을 찾지 못했습니다. 원장·실장님께 확인해 주세요. 매뉴얼 빈칸 장부에 익명으로 기록했습니다.'
          : '우리 병원 매뉴얼에서 일치하는 항목을 찾지 못했습니다. 원장·실장님께 직접 확인해 주세요.(빈칸 장부 기록 실패)'),
      gapLogged: logged
    });
    els.status.textContent = '';
  }

  function calcTotalQuizScore() {
    let correct = 0;
    let total = 0;
    Object.keys(state.quiz.stats || {}).forEach(function (k) {
      const st = state.quiz.stats[k];
      if (st) {
        correct += Number(st.correct) || 0;
        total += Number(st.total) || 0;
      }
    });
    return { correct: correct, total: total };
  }

  function renderQuiz() {
    const dynCats = SAI_QUIZ_CATS.slice();
    Object.keys(state.quizzesByCat || {}).forEach(function (k) {
      if (k && dynCats.indexOf(k) === -1) dynCats.push(k);
    });
    if (dynCats.indexOf(state.quiz.cat) === -1) state.quiz.cat = dynCats[0];

    els.quizCats.innerHTML = '';
    dynCats.forEach(function (cat) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sai-cat-btn' + (state.quiz.cat === cat ? ' active' : '');
      btn.textContent = cat;
      btn.addEventListener('click', function () {
        state.quiz.cat = cat;
        state.quiz.idx = 0;
        state.quiz.answered = false;
        renderQuiz();
      });
      els.quizCats.appendChild(btn);
    });
    const sc = calcTotalQuizScore();
    els.quizScore.textContent = sc.correct + ' / ' + sc.total;

    const list = state.quizzesByCat[state.quiz.cat] || [];
    els.quizHost.innerHTML = '';
    if (!list.length) {
      const e = document.createElement('div');
      e.className = 'sai-quiz-card';
      e.textContent = state.schemaReady
        ? '이 분류에 등록된 퀴즈가 아직 없습니다. 비공개 시드를 적용하면 34문항이 표시됩니다.'
        : 'DB 적용 대기 중입니다. 승인 후 퀴즈 은행이 활성화됩니다.';
      els.quizHost.appendChild(e);
      return;
    }
    if (state.quiz.idx >= list.length) state.quiz.idx = 0;
    const item = list[state.quiz.idx];
    const itemId = String(item.id || '');
    const savedRes = state.quiz.resultsById[itemId] || null;
    const isPending = Boolean(state.quiz.pendingById[itemId]);
    state.quiz.answered = Boolean(savedRes || isPending);

    const card = document.createElement('div');
    card.className = 'sai-quiz-card';
    card.innerHTML = '<div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--gray,#8fa5a0)"><span>' +
      saiEsc(state.quiz.cat) + '</span><span>' + (state.quiz.idx + 1) + ' / ' + list.length + '</span></div>' +
      '<div style="font-size:13.5px;font-weight:700;line-height:1.45">' + saiEsc(item.situation || '') + '</div>';

    const exp = document.createElement('div');
    exp.className = 'sai-quiz-exp';
    exp.style.display = 'none';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'sai-send';
    nextBtn.style.cssText = 'display:none;align-self:flex-start';
    const isLastQuiz = state.quiz.idx === list.length - 1;
    nextBtn.textContent = isLastQuiz ? '처음부터 다시 풀기' : '다음 문제';
    nextBtn.addEventListener('click', function () {
      if (isLastQuiz) {
        list.forEach(function (qItem) {
          const qid = String(qItem && qItem.id || '');
          if (qid) delete state.quiz.resultsById[qid];
        });
        state.quiz.idx = 0;
      } else {
        state.quiz.idx = state.quiz.idx + 1;
      }
      state.quiz.answered = false;
      renderQuiz();
    });

    const btnList = [];
    (item.choices || []).forEach(function (ch, idx) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sai-quiz-choice';
      b.textContent = (idx + 1) + '. ' + ch;
      if (savedRes) {
        b.disabled = true;
        if (idx === savedRes.ansIdx) b.classList.add('correct');
        else if (idx === savedRes.choiceIdx && !savedRes.ok) b.classList.add('wrong');
      } else if (isPending) {
        b.disabled = true;
      }
      b.addEventListener('click', async function () {
        if (state.quiz.answered || state.quiz.pendingById[itemId] || state.quiz.resultsById[itemId]) return;
        state.quiz.answered = true;
        state.quiz.pendingById[itemId] = true;
        btnList.forEach(function (x) { x.disabled = true; });
        const submitCat = state.quiz.cat;
        const submitQuizId = itemId;

        if (!state.sb || !state.schemaReady) {
          delete state.quiz.pendingById[submitQuizId];
          state.quiz.answered = false;
          btnList.forEach(function (x) { x.disabled = false; });
          exp.innerHTML = '<strong>DB 적용 대기 중이라 채점·기록할 수 없습니다.</strong>';
          exp.style.display = 'block';
          return;
        }

        let res;
        try {
          res = await state.sb.rpc('staff_ai_submit_quiz_answer', {
            p_quiz_id: submitQuizId,
            p_choice_index: idx
          });
        } catch (_) {
          res = { error: { message: '네트워크 오류' } };
        }
        delete state.quiz.pendingById[submitQuizId];

        const curActiveItem = (state.quizzesByCat[state.quiz.cat] || [])[state.quiz.idx];
        const stillSameCard = state.quiz.cat === submitCat && String(curActiveItem && curActiveItem.id || '') === submitQuizId;

        if (!res || res.error || !res.data || res.data.ok !== true) {
          if (stillSameCard) {
            renderQuiz();
            const latestExp = els.quizHost.querySelector('.sai-quiz-exp');
            if (latestExp) {
              latestExp.innerHTML = '<strong>저장 실패:</strong> ' + saiEsc(res?.error?.message || '잠시 후 다시 시도해 주세요.');
              latestExp.style.display = 'block';
            }
          }
          return;
        }

        const ok = res.data.is_correct === true;
        const ansIdx = Number.isInteger(res.data.answer_index) ? res.data.answer_index : item.answerIndex;
        state.quiz.resultsById[submitQuizId] = {
          ok: ok,
          choiceIdx: idx,
          ansIdx: ansIdx,
          explanation: res.data.explanation || item.explanation || '',
          source: res.data.source || item.source || ''
        };
        const cur = state.quiz.stats[submitCat] || { correct: 0, total: 0 };
        cur.total = (Number(cur.total) || 0) + 1;
        if (ok) cur.correct = (Number(cur.correct) || 0) + 1;
        state.quiz.stats[submitCat] = cur;
        const updated = calcTotalQuizScore();
        els.quizScore.textContent = updated.correct + ' / ' + updated.total;

        if (stillSameCard) {
          renderQuiz();
        }
      });
      btnList.push(b);
      card.appendChild(b);
    });
    if (savedRes) {
      exp.innerHTML = '<strong>' + (savedRes.ok ? '정답입니다.' : '다시 확인해 보세요.') + '</strong><br>' +
        saiEsc(savedRes.explanation) +
        (savedRes.source ? '<div style="margin-top:5px;color:var(--gray,#8fa5a0);font-size:11px">근거: ' + saiEsc(savedRes.source) + '</div>' : '');
      exp.style.display = 'block';
      nextBtn.style.display = 'inline-block';
    } else if (isPending) {
      exp.innerHTML = '채점 결과를 확인하는 중입니다...';
      exp.style.display = 'block';
    }
    card.appendChild(exp);
    card.appendChild(nextBtn);
    els.quizHost.appendChild(card);
  }

  async function saveSetting(key, value) {
    if (!state.sb) return { ok: false, error: '연결 없음' };
    const r = await state.sb.from('staff_ai_settings').upsert({ key: key, value: value }, { onConflict: 'key' });
    if (r.error) return { ok: false, error: r.error.message || '저장 실패' };
    state.settings[key] = value;
    renderHeaderChips();
    renderQuickPrompts();
    return { ok: true };
  }

  async function loadAndRenderAdmin() {
    if (!saiCanAdmin(state.me)) return;
    els.adminHost.innerHTML = '<div class="sai-admin-sec">관리 데이터를 불러오는 중...</div>';
    if (state.sb && state.schemaReady) {
      try {
        const [gRes, qRes] = await Promise.all([
          state.sb.rpc('staff_ai_gap_summary'),
          state.sb.rpc('staff_ai_quiz_staff_summary')
        ]);
        state.admin.gapSummary = gRes && !gRes.error ? gRes.data : null;
        state.admin.quizSummary = qRes && !qRes.error ? qRes.data : null;
      } catch (_) {}
    }
    renderAdminPanel();
  }

  function renderAdminPanel() {
    const mode = state.settings.answer_mode === 'strict' ? 'strict' : 'supplement';
    const gs = state.admin.gapSummary || { manual_count: state.chunks.filter(function (c) { return c.source_kind !== 'slide_meta'; }).length, open_gap_count: 0, coverage_pct: 100, top_gaps: [] };
    const qs = state.admin.quizSummary || { staff: [], confused: [] };
    const threshold = Number(state.settings.remind_gap_threshold) || 3;
    const isOwner = saiIsOwner(state.me);

    const remindTxt = saiBuildReminderText(mode, gs.open_gap_count, threshold, state.settings.reminder_message_template);

    const h = els.adminHost;
    h.innerHTML = '';

    // 1) 답변 모드 스위치
    const s1 = document.createElement('div');
    s1.className = 'sai-admin-sec';
    s1.innerHTML = '<h4>답변 모드 설정 (DB 실시간 반영)</h4>' +
      '<div class="sai-mode-grp">' +
      '  <button type="button" class="sai-mode-btn ' + (mode === 'supplement' ? 'active' : '') + '" data-sai-mode="supplement">🟡 매뉴얼 우선 + 일반 보충</button>' +
      '  <button type="button" class="sai-mode-btn ' + (mode === 'strict' ? 'active' : '') + '" data-sai-mode="strict">🟢 우리 매뉴얼 전용</button>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;font-size:12px"><span>매뉴얼 커버율</span><strong>' + saiEsc(gs.coverage_pct) + '%</strong></div>' +
      '<div class="sai-prog"><i style="width:' + Math.max(5, Math.min(100, Number(gs.coverage_pct) || 0)) + '%"></i></div>' +
      '<div class="sai-caution">' + saiEsc(remindTxt) + '</div>' +
      '<div style="font-size:11.5px;color:var(--gray,#8fa5a0)">색인 매뉴얼 ' + saiEsc(gs.manual_count) + '건 · 미해결 빈칸 ' + saiEsc(gs.open_gap_count) + '건</div>';
    s1.querySelectorAll('[data-sai-mode]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const nextMode = btn.getAttribute('data-sai-mode');
        const res = await saveSetting('answer_mode', nextMode);
        if (!res.ok) alert('모드 저장 실패: ' + res.error);
        else renderAdminPanel();
      });
    });
    h.appendChild(s1);

    // 2) 모델·중계 서버 설정 (원장 전용 편집)
    if (isOwner) {
      const s2 = document.createElement('div');
      s2.className = 'sai-admin-sec';
      s2.innerHTML = '<h4>모델 · 중계 서버 설정 (원장 전용)</h4>' +
        '<div class="sai-field"><label>AI 모델 ID</label><input id="saiCfgModel" value="' + saiEsc(state.settings.model_id || 'deepseek-flash') + '"></div>' +
        '<div class="sai-field"><label>최대 출력 토큰 (256~4000)</label><input id="saiCfgMaxTok" type="number" min="256" max="4000" value="' + saiEsc(state.settings.max_tokens || 2000) + '"></div>' +
        '<div class="sai-field"><label>Cloudflare Workers 중계 URL (jung-plant.com 전용)</label><input id="saiCfgProxy" placeholder="https://staff-ai.jung-plant.com" value="' + saiEsc(state.settings.proxy_url || '') + '"></div>' +
        '<div class="sai-field"><label>전용 모드 전환 리마인드 기준(건)</label><input id="saiCfgThresh" type="number" min="1" max="100" value="' + saiEsc(threshold) + '"></div>' +
        '<div style="display:flex;gap:6px;align-items:center"><button type="button" class="sai-send" id="saiCfgSaveBtn">설정 저장</button><span id="saiCfgMsg" style="font-size:11.5px;color:var(--gray,#8fa5a0)"></span></div>';
      s2.querySelector('#saiCfgSaveBtn').addEventListener('click', async function () {
        const msg = s2.querySelector('#saiCfgMsg');
        const mId = s2.querySelector('#saiCfgModel').value.trim();
        const maxTok = Number(s2.querySelector('#saiCfgMaxTok').value);
        const proxy = s2.querySelector('#saiCfgProxy').value.trim();
        const thresh = Number(s2.querySelector('#saiCfgThresh').value);
        const r1 = await saveSetting('model_id', mId);
        const r2 = await saveSetting('max_tokens', maxTok);
        const r3 = await saveSetting('proxy_url', proxy);
        const r4 = await saveSetting('remind_gap_threshold', thresh);
        const errs = [r1, r2, r3, r4].filter(function (r) { return !r.ok; }).map(function (r) { return r.error; });
        msg.textContent = errs.length === 0 ? '저장했습니다.' : '저장 실패: ' + errs.join(' / ');
      });
      h.appendChild(s2);
    }

    // 2-1) 부서별 빠른 질문 편집 (원장·실장)
    const s2p = document.createElement('div');
    s2p.className = 'sai-admin-sec';
    const curDeptPrompts = saiPromptsForDept(state.settings.quick_prompts_by_dept, state.dept);
    s2p.innerHTML = '<h4>부서별 빠른 질문 관리 (원장·실장)</h4>' +
      '<div class="sai-field"><label>대상 부서</label><select id="saiPromptDept">' +
      SAI_DEPARTMENTS.map(function (d) { return '<option value="' + saiEsc(d) + '"' + (d === state.dept ? ' selected' : '') + '>' + saiEsc(d) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="sai-field"><label>빠른 질문(한 줄에 1개 · 최대 5개)</label><textarea id="saiPromptLines" rows="5">' + saiEsc(curDeptPrompts.join('\n')) + '</textarea></div>' +
      '<div style="display:flex;gap:6px;align-items:center"><button type="button" class="sai-ibtn" id="saiPromptSaveBtn">질문 저장</button><span id="saiPromptMsg" style="font-size:11.5px;color:var(--gray,#8fa5a0)"></span></div>';
    const deptSel = s2p.querySelector('#saiPromptDept');
    const linesTa = s2p.querySelector('#saiPromptLines');
    deptSel.addEventListener('change', function () {
      linesTa.value = saiPromptsForDept(state.settings.quick_prompts_by_dept, deptSel.value).join('\n');
    });
    s2p.querySelector('#saiPromptSaveBtn').addEventListener('click', async function () {
      const target = deptSel.value;
      const arr = linesTa.value.split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 5);
      const nextMap = Object.assign({}, state.settings.quick_prompts_by_dept || {});
      nextMap[target] = arr;
      const res = await saveSetting('quick_prompts_by_dept', nextMap);
      s2p.querySelector('#saiPromptMsg').textContent = res.ok ? '저장했습니다.' : '저장 실패: ' + res.error;
    });
    h.appendChild(s2p);

    // 3) 매뉴얼 빈칸 장부 (익명)
    const s3 = document.createElement('div');
    s3.className = 'sai-admin-sec';
    s3.innerHTML = '<h4>매뉴얼 빈칸·보충 장부 (익명)</h4>';
    const topGaps = Array.isArray(gs.top_gaps) ? gs.top_gaps : [];
    if (!topGaps.length) {
      s3.innerHTML += '<div style="font-size:12px;color:var(--gray,#8fa5a0)">미해결 빈칸 질문이 없습니다.</div>';
    } else {
      topGaps.forEach(function (g) {
        const row = document.createElement('div');
        row.className = 'sai-list-row';
        row.innerHTML = '<div style="min-width:0;flex:1"><strong>' + saiEsc(g.question_sample) + '</strong>' +
          '<div style="font-size:11px;color:var(--gray,#8fa5a0)">' + saiEsc(g.dept) + ' · ' + saiEsc(g.ask_count) + '회</div></div>';
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'sai-ibtn';
        doneBtn.textContent = '해결';
        doneBtn.addEventListener('click', async function () {
          const u = await state.sb.from('staff_ai_gaps').update({ resolved: true, resolved_note: '매뉴얼 반영 완료' }).eq('id', g.id);
          if (u.error) alert('해결 처리 실패: ' + (u.error.message || '권한을 확인하세요.'));
          else loadAndRenderAdmin();
        });
        row.appendChild(doneBtn);
        s3.appendChild(row);
      });
    }
    h.appendChild(s3);

    // 4) 직원별 퀴즈 이수 현황
    const s4 = document.createElement('div');
    s4.className = 'sai-admin-sec';
    s4.innerHTML = '<h4>직원별 퀴즈 이수 현황 (원장·실장 전용)</h4>';
    const stRows = Array.isArray(qs.staff) ? qs.staff : [];
    if (!stRows.length) {
      s4.innerHTML += '<div style="font-size:12px;color:var(--gray,#8fa5a0)">아직 풀이 기록이 없습니다.</div>';
    } else {
      s4.innerHTML += '<div class="sai-tbl-wrap"><table><thead><tr><th>직원</th><th>부서</th><th>풀이</th><th>정답률</th></tr></thead><tbody>' +
        stRows.map(function (r) {
          return '<tr><td>' + saiEsc(r.name) + '</td><td>' + saiEsc(r.dept) + '</td><td>' +
            saiEsc(r.total_answered) + '문항</td><td>' + saiEsc(r.accuracy_pct) + '%</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    h.appendChild(s4);

    // 5) 자주 헷갈린 주제 TOP
    const s5 = document.createElement('div');
    s5.className = 'sai-admin-sec';
    s5.innerHTML = '<h4>자주 틀린 주제 TOP</h4>';
    const cRows = Array.isArray(qs.confused) ? qs.confused : [];
    if (!cRows.length) {
      s5.innerHTML += '<div style="font-size:12px;color:var(--gray,#8fa5a0)">오답 집계가 아직 없습니다.</div>';
    } else {
      cRows.forEach(function (c) {
        const row = document.createElement('div');
        row.className = 'sai-list-row';
        row.innerHTML = '<span>' + saiEsc(c.topic) + '</span><span class="sai-pill orange">' + saiEsc(c.wrong_count) + '회</span>';
        s5.appendChild(row);
      });
    }
    h.appendChild(s5);
  }

  function notifyNotesChanged() {
    try {
      if (typeof root.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        root.dispatchEvent(new CustomEvent('staff-ai:notes-changed'));
      }
    } catch (_) {}
  }

  function newNoteDraft(seed) {
    const s = seed && typeof seed === 'object' ? seed : {};
    return {
      title: s.title || '',
      dept: s.dept || '공통',
      visibility_scope: s.visibility_scope || 'owner_only_private',
      allowed_depts: Array.isArray(s.allowed_depts) ? s.allowed_depts.slice() : [],
      published: s.published === true,
      summary: s.summary || '',
      body: s.body || '',
      keywords: Array.isArray(s.keywords) ? s.keywords.join(', ') : (s.keywords || ''),
      checklist: Array.isArray(s.checklist) ? s.checklist.join('\n') : (s.checklist || ''),
      cautions: s.cautions || ''
    };
  }

  function genNoteUuid() {
    if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    return 'nn-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function getNotionNotes() {
    return (state.chunks || []).filter(function (c) { return c && c.source_kind === 'notion_note'; });
  }

  async function loadNoteAudit(chunkId) {
    if (!saiCanEditNotes(state.me) || !state.sb) return;
    state.notes.historyOpen = true;
    state.notes.historyChunkId = chunkId || null;
    state.notes.historyLoading = true;
    state.notes.historyError = '';
    state.notes.historyRows = [];
    renderNotesPane();
    try {
      let q = state.sb.from('staff_ai_chunks_audit')
        .select('audit_id,chunk_id,source_kind,action,actor_id,old_visibility_scope,new_visibility_scope,old_published,new_published,old_title,new_title,old_row,new_row,changed_at')
        .eq('source_kind', 'notion_note')
        .order('changed_at', { ascending: false })
        .limit(15);
      if (chunkId) q = q.eq('chunk_id', chunkId);
      const r = await q;
      if (r && r.error) throw r.error;
      state.notes.historyRows = Array.isArray(r?.data) ? r.data : [];
    } catch (e) {
      state.notes.historyError = '변경 이력을 불러오지 못했습니다: ' + (e?.message || '권한·DB 상태를 확인하세요.');
    } finally {
      state.notes.historyLoading = false;
      if (state.tab === 'notes') renderNotesPane();
    }
  }

  function showLocalNoteInChat(note) {
    if (!note) return;
    switchTab('chat');
    const blocks = [];
    if (Array.isArray(note.checklist) && note.checklist.length) {
      blocks.push({ type: 'checklist', title: note.title + ' 체크리스트', items: note.checklist.slice(0, 12), caution: note.cautions || '' });
    } else if (note.cautions) {
      blocks.push({ type: 'notice', text: '주의: ' + note.cautions });
    }
    const sm = saiNoteScopeMeta(note.visibility_scope);
    const bodyTxt = [note.summary, note.body].filter(Boolean).join('\n\n') || note.title;
    appendBotMsg({
      ok: true,
      model: 'local-note',
      externalSent: false,
      sourceBadge: 'manual',
      citations: ['지식노트 · ' + note.title + ' (' + sm.label + ' · 외부 미전송)'],
      blocks: blocks,
      reply: bodyTxt,
      gapLogged: false
    });
    if (els.chatInput) {
      try { els.chatInput.focus(); } catch (_) {}
    }
  }

  function renderNotesAuditBox(host) {
    if (!state.notes.historyOpen) return;
    const box = document.createElement('div');
    box.className = 'sai-admin-sec';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:6px';
    const title = document.createElement('h4');
    title.style.margin = '0';
    title.textContent = state.notes.historyChunkId ? '선택 노트 변경 이력 (최근 15건)' : '전체 지식노트 변경 이력 (최근 15건)';
    const clsBtn = document.createElement('button');
    clsBtn.type = 'button';
    clsBtn.className = 'sai-ibtn';
    clsBtn.textContent = '닫기';
    clsBtn.addEventListener('click', function () { state.notes.historyOpen = false; renderNotesPane(); });
    head.appendChild(title);
    head.appendChild(clsBtn);
    box.appendChild(head);

    if (state.notes.historyLoading) {
      const m = document.createElement('div');
      m.style.cssText = 'font-size:12px;color:var(--gray,#8fa5a0)';
      m.textContent = '변경 이력을 불러오는 중…';
      box.appendChild(m);
    } else if (state.notes.historyError) {
      const m = document.createElement('div');
      m.className = 'sai-caution';
      m.textContent = state.notes.historyError;
      box.appendChild(m);
    } else if (!state.notes.historyRows.length) {
      const m = document.createElement('div');
      m.style.cssText = 'font-size:12px;color:var(--gray,#8fa5a0)';
      m.textContent = '기록된 변경 이력이 없습니다.';
      box.appendChild(m);
    } else {
      const actLabel = { INSERT: '추가', UPDATE: '수정', DELETE: '삭제' };
      const actPill = { INSERT: 'green', UPDATE: 'blue', DELETE: 'red' };
      state.notes.historyRows.forEach(function (row) {
        const it = document.createElement('div');
        it.className = 'sai-audit-item';
        const when = row.changed_at ? String(row.changed_at).replace('T', ' ').slice(0, 16) : '-';
        const actor = row.actor_id ? String(row.actor_id).slice(0, 8) : '시스템';
        const oldSc = row.old_visibility_scope ? saiNoteScopeMeta(row.old_visibility_scope).label : '-';
        const newSc = row.new_visibility_scope ? saiNoteScopeMeta(row.new_visibility_scope).label : '-';
        const pubTxt = (row.old_published == null ? '-' : (row.old_published ? '발행' : '초안')) + ' → ' + (row.new_published == null ? '-' : (row.new_published ? '발행' : '초안'));
        it.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
          '<span class="sai-pill ' + (actPill[row.action] || 'blue') + '">' + saiEsc(actLabel[row.action] || row.action) + '</span>' +
          '<span style="color:var(--gray,#8fa5a0)">' + saiEsc(when) + ' · ' + saiEsc(actor) + '</span></div>' +
          '<div><strong>' + saiEsc(row.new_title || row.old_title || row.chunk_id) + '</strong></div>' +
          '<div style="color:var(--gray,#8fa5a0)">공개: ' + saiEsc(oldSc) + ' → ' + saiEsc(newSc) + ' · 상태: ' + saiEsc(pubTxt) + '</div>';
        if (row.old_row && typeof row.old_row === 'object') {
          const loadBtn = document.createElement('button');
          loadBtn.type = 'button';
          loadBtn.className = 'sai-ibtn';
          loadBtn.style.alignSelf = 'flex-start';
          loadBtn.textContent = '이전 값 편집창에 불러오기';
          loadBtn.addEventListener('click', function () {
            const exists = getNotionNotes().some(function (n) { return n.id === row.chunk_id; });
            state.notes.editingId = row.chunk_id;
            state.notes.isNew = !exists;
            state.notes.draft = newNoteDraft(row.old_row);
            state.notes.msg = '감사 로그의 이전 값을 편집창에 불러왔습니다. 확인 후 「저장」을 눌러 주세요.';
            state.notes.msgErr = false;
            renderNotesPane();
          });
          it.appendChild(loadBtn);
        }
        box.appendChild(it);
      });
    }
    host.appendChild(box);
  }

  function renderNotesPane() {
    if (!els.notesHost || !saiCanEditNotes(state.me)) return;
    const h = els.notesHost;
    h.innerHTML = '';

    // 편집 / 생성 모드
    if (state.notes.draft) {
      const d = state.notes.draft;
      const box = document.createElement('div');
      box.className = 'sai-admin-sec';
      box.innerHTML = '<h4>' + (state.notes.isNew ? '새 지식노트 추가' : '지식노트 편집') + '</h4>' +
        '<div style="font-size:11px;color:var(--gray,#8fa5a0)">모든 추가·수정·삭제는 감사 로그에 자동 보존됩니다. 원장 단독 비밀 메모는 이 DB에 넣지 마세요.</div>' +
        (state.notes.msg ? '<div class="' + (state.notes.msgErr ? 'sai-caution' : 'sai-privacy') + '">' + saiEsc(state.notes.msg) + '</div>' : '') +
        '<div class="sai-field"><label>제목 (필수)</label><input id="saiNoteTitle" maxlength="120" value="' + saiEsc(d.title) + '"></div>' +
        '<div class="sai-field"><label>부서</label><select id="saiNoteDept">' +
        SAI_NOTE_DEPTS.map(function (dep) { return '<option value="' + saiEsc(dep) + '"' + (d.dept === dep ? ' selected' : '') + '>' + saiEsc(dep) + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="sai-field"><label>공개 범위</label><select id="saiNoteScope">' +
        SAI_NOTE_SCOPES.map(function (sc) { return '<option value="' + saiEsc(sc.key) + '"' + (d.visibility_scope === sc.key ? ' selected' : '') + '>' + saiEsc(sc.label + ' (' + sc.key + ')') + '</option>'; }).join('') +
        '</select></div>' +
        '<div class="sai-field" id="saiNoteAllowedWrap"' + (d.visibility_scope === 'dept_only' ? '' : ' hidden') + '><label>허용 부서 (부서전용 필수)</label><div class="sai-note-checks">' +
        SAI_NOTE_ALLOWED_DEPTS.map(function (dep) {
          const chk = (d.allowed_depts || []).indexOf(dep) !== -1 ? ' checked' : '';
          return '<label><input type="checkbox" data-sai-allowed-dept="' + saiEsc(dep) + '"' + chk + '> ' + saiEsc(dep) + '</label>';
        }).join('') + '</div></div>' +
        '<label class="sai-check-item" style="font-weight:700"><input type="checkbox" id="saiNotePub"' + (d.published ? ' checked' : '') + '> <span>발행 (체크 시 공개 범위 대상 직원에게 노출)</span></label>' +
        '<div class="sai-field"><label>요약</label><textarea id="saiNoteSummary" rows="2">' + saiEsc(d.summary) + '</textarea></div>' +
        '<div class="sai-field"><label>본문</label><textarea id="saiNoteBody" rows="6">' + saiEsc(d.body) + '</textarea></div>' +
        '<div class="sai-field"><label>키워드 (쉼표 구분)</label><input id="saiNoteKw" value="' + saiEsc(d.keywords) + '"></div>' +
        '<div class="sai-field"><label>체크리스트 (한 줄에 1개)</label><textarea id="saiNoteCheck" rows="3">' + saiEsc(d.checklist) + '</textarea></div>' +
        '<div class="sai-field"><label>주의사항</label><input id="saiNoteCaution" value="' + saiEsc(d.cautions) + '"></div>' +
        '<div class="sai-note-actions">' +
        '  <button type="button" class="sai-send" id="saiNoteSaveBtn"' + (state.notes.saving ? ' disabled' : '') + '>' + (state.notes.saving ? '저장 중…' : '저장') + '</button>' +
        '  <button type="button" class="sai-ibtn" id="saiNoteCancelBtn">목록으로</button>' +
        (!state.notes.isNew ? '  <button type="button" class="sai-ibtn" id="saiNoteHistBtn">이력</button>' : '') +
        (!state.notes.isNew ? '  <button type="button" class="sai-ibtn" id="saiNoteAskBtn">이 노트로 보기</button>' : '') +
        (!state.notes.isNew ? '  <button type="button" class="sai-btn-danger" id="saiNoteDelBtn"' + (state.notes.saving ? ' disabled' : '') + '>삭제</button>' : '') +
        '</div>';

      const scopeSel = box.querySelector('#saiNoteScope');
      const allowedWrap = box.querySelector('#saiNoteAllowedWrap');
      scopeSel.addEventListener('change', function () {
        allowedWrap.hidden = scopeSel.value !== 'dept_only';
      });
      function collectDraft() {
        return {
          title: box.querySelector('#saiNoteTitle').value,
          dept: box.querySelector('#saiNoteDept').value,
          visibility_scope: scopeSel.value,
          allowed_depts: Array.from(box.querySelectorAll('[data-sai-allowed-dept]:checked')).map(function (el) { return el.getAttribute('data-sai-allowed-dept'); }),
          published: box.querySelector('#saiNotePub').checked,
          summary: box.querySelector('#saiNoteSummary').value,
          body: box.querySelector('#saiNoteBody').value,
          keywords: box.querySelector('#saiNoteKw').value,
          checklist: box.querySelector('#saiNoteCheck').value,
          cautions: box.querySelector('#saiNoteCaution').value
        };
      }
      box.querySelector('#saiNoteCancelBtn').addEventListener('click', function () {
        state.notes.draft = null;
        state.notes.editingId = null;
        state.notes.isNew = false;
        state.notes.msg = '';
        renderNotesPane();
      });
      const histBtn = box.querySelector('#saiNoteHistBtn');
      if (histBtn) histBtn.addEventListener('click', function () { loadNoteAudit(state.notes.editingId); });
      const askBtn = box.querySelector('#saiNoteAskBtn');
      if (askBtn) {
        askBtn.addEventListener('click', function () {
          const found = getNotionNotes().find(function (n) { return n.id === state.notes.editingId; });
          if (found) showLocalNoteInChat(found);
        });
      }
      box.querySelector('#saiNoteSaveBtn').addEventListener('click', async function () {
        if (state.notes.saving || !state.sb) return;
        const raw = collectDraft();
        state.notes.draft = raw;
        const v = saiValidateNoteDraft(raw);
        if (!v.ok) {
          state.notes.msg = v.error;
          state.notes.msgErr = true;
          renderNotesPane();
          return;
        }
        state.notes.saving = true;
        state.notes.msg = '';
        renderNotesPane();
        try {
          if (state.notes.isNew) {
            const rawUuid = state.notes.editingId ? state.notes.editingId.replace(/^notion_note:/, '') : genNoteUuid();
            const fullId = saiBuildNoteId(rawUuid);
            const payload = Object.assign({
              id: fullId,
              source_kind: 'notion_note',
              source_id: fullId.replace(/^notion_note:/, ''),
              source_label: '지식노트 · ' + v.value.title
            }, v.value);
            const r = await state.sb.from('staff_ai_manual_chunks').insert(payload);
            if (r && r.error) throw r.error;
          } else {
            const payload = Object.assign({
              source_label: '지식노트 · ' + v.value.title
            }, v.value);
            const r = await state.sb.from('staff_ai_manual_chunks')
              .update(payload)
              .eq('id', state.notes.editingId)
              .eq('source_kind', 'notion_note');
            if (r && r.error) throw r.error;
          }
          await loadKnowledge(true);
          notifyNotesChanged();
          state.notes.draft = null;
          state.notes.editingId = null;
          state.notes.isNew = false;
          state.notes.msg = '저장했습니다. (감사 로그 기록 완료)';
          state.notes.msgErr = false;
        } catch (e) {
          state.notes.msg = '저장 실패: ' + (e?.message || '권한·입력값을 확인하세요.');
          state.notes.msgErr = true;
        } finally {
          state.notes.saving = false;
          renderNotesPane();
        }
      });
      const delBtn = box.querySelector('#saiNoteDelBtn');
      if (delBtn) {
        delBtn.addEventListener('click', async function () {
          if (state.notes.saving || !state.sb || !state.notes.editingId) return;
          if (typeof root.confirm === 'function' && !root.confirm('이 지식노트를 삭제할까요?\n변경 감사 로그에는 삭제 전 내용이 보존됩니다.')) return;
          state.notes.saving = true;
          renderNotesPane();
          try {
            const r = await state.sb.from('staff_ai_manual_chunks')
              .delete()
              .eq('id', state.notes.editingId)
              .eq('source_kind', 'notion_note');
            if (r && r.error) throw r.error;
            await loadKnowledge(true);
            notifyNotesChanged();
            state.notes.draft = null;
            state.notes.editingId = null;
            state.notes.isNew = false;
            state.notes.msg = '삭제했습니다. (삭제 전 내용은 감사 로그에 보존됨)';
            state.notes.msgErr = false;
          } catch (e) {
            state.notes.msg = '삭제 실패: ' + (e?.message || '권한을 확인하세요.');
            state.notes.msgErr = true;
          } finally {
            state.notes.saving = false;
            renderNotesPane();
          }
        });
      }
      h.appendChild(box);
      renderNotesAuditBox(h);
      return;
    }

    // 목록 모드
    const top = document.createElement('div');
    top.className = 'sai-admin-sec';
    const notesAll = getNotionNotes();
    top.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
      '<h4 style="margin:0">지식노트 관리 (' + notesAll.length + '건)</h4>' +
      '<div style="display:flex;gap:5px"><button type="button" class="sai-ibtn" id="saiNotesAuditAllBtn">변경 이력</button>' +
      '<button type="button" class="sai-send" id="saiNotesNewBtn" style="padding:5px 9px;font-size:12px">＋ 새 노트</button></div></div>' +
      '<div style="font-size:11px;color:var(--gray,#8fa5a0)">원장·실장·매니저 편집 가능 · 모든 변경은 감사 로그에 자동 기록됩니다.</div>' +
      (state.notes.msg ? '<div class="' + (state.notes.msgErr ? 'sai-caution' : 'sai-privacy') + '">' + saiEsc(state.notes.msg) + '</div>' : '') +
      '<div class="sai-note-toolbar">' +
      '  <input type="search" class="sai-input" id="saiNotesSearch" placeholder="제목·부서·키워드 검색" value="' + saiEsc(state.notes.filterQ) + '" style="flex:1;min-width:140px">' +
      '  <select class="sai-input" id="saiNotesScopeFilter" style="flex:0 0 auto;width:auto">' +
      '    <option value="all"' + (state.notes.filterScope === 'all' ? ' selected' : '') + '>전체 범위</option>' +
      SAI_NOTE_SCOPES.map(function (sc) { return '<option value="' + saiEsc(sc.key) + '"' + (state.notes.filterScope === sc.key ? ' selected' : '') + '>' + saiEsc(sc.label) + '</option>'; }).join('') +
      '  </select></div>';
    top.querySelector('#saiNotesNewBtn').addEventListener('click', function () {
      state.notes.editingId = null;
      state.notes.isNew = true;
      state.notes.draft = newNoteDraft({});
      state.notes.msg = '';
      state.notes.historyOpen = false;
      renderNotesPane();
    });
    top.querySelector('#saiNotesAuditAllBtn').addEventListener('click', function () { loadNoteAudit(null); });
    const qInp = top.querySelector('#saiNotesSearch');
    qInp.addEventListener('input', function () {
      state.notes.filterQ = qInp.value;
      renderNotesList();
    });
    const scSel = top.querySelector('#saiNotesScopeFilter');
    scSel.addEventListener('change', function () {
      state.notes.filterScope = scSel.value;
      renderNotesList();
    });
    h.appendChild(top);

    const listHost = document.createElement('div');
    listHost.style.cssText = 'display:flex;flex-direction:column;gap:8px';
    h.appendChild(listHost);
    renderNotesAuditBox(h);

    function renderNotesList() {
      listHost.innerHTML = '';
      const qn = saiNorm(state.notes.filterQ);
      const scf = state.notes.filterScope;
      const filtered = notesAll.filter(function (n) {
        if (scf !== 'all' && n.visibility_scope !== scf) return false;
        if (!qn) return true;
        const hay = saiNorm([n.title, n.dept, n.summary, Array.isArray(n.keywords) ? n.keywords.join(' ') : ''].join(' '));
        return hay.indexOf(qn) !== -1;
      });
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'sai-admin-sec';
        empty.style.cssText = 'font-size:12px;color:var(--gray,#8fa5a0)';
        empty.textContent = notesAll.length ? '조건에 맞는 지식노트가 없습니다.' : '등록된 지식노트가 없습니다. 「＋ 새 노트」로 추가해 보세요.';
        listHost.appendChild(empty);
        return;
      }
      filtered.forEach(function (n) {
        const sm = saiNoteScopeMeta(n.visibility_scope);
        const card = document.createElement('div');
        card.className = 'sai-note-card';
        const dt = n.updated_at ? String(n.updated_at).replace('T', ' ').slice(0, 16) : '';
        card.innerHTML = '<div class="sai-note-head"><div class="sai-note-title">' + saiEsc(n.title) + '</div>' +
          '<span class="sai-pill ' + sm.pill + '">' + saiEsc(sm.label) + '</span></div>' +
          '<div class="sai-note-meta">' +
          '<span class="sai-pill ' + (n.published ? 'green' : 'amber') + '">' + (n.published ? '발행' : '초안') + '</span>' +
          '<span>' + saiEsc(n.dept || '공통') + '</span>' +
          (dt ? '<span>' + saiEsc(dt) + '</span>' : '') + '</div>' +
          (n.summary ? '<div style="font-size:12px;color:var(--gray,#8fa5a0);line-height:1.4">' + saiEsc(n.summary.slice(0, 100)) + '</div>' : '');
        const act = document.createElement('div');
        act.className = 'sai-note-actions';
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'sai-ibtn';
        editBtn.textContent = '편집';
        editBtn.addEventListener('click', function () {
          state.notes.editingId = n.id;
          state.notes.isNew = false;
          state.notes.draft = newNoteDraft(n);
          state.notes.msg = '';
          state.notes.historyOpen = false;
          renderNotesPane();
        });
        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.className = 'sai-ibtn';
        viewBtn.textContent = '채팅에 보기';
        viewBtn.addEventListener('click', function () { showLocalNoteInChat(n); });
        const histBtn = document.createElement('button');
        histBtn.type = 'button';
        histBtn.className = 'sai-ibtn';
        histBtn.textContent = '이력';
        histBtn.addEventListener('click', function () { loadNoteAudit(n.id); });
        act.appendChild(editBtn);
        act.appendChild(viewBtn);
        act.appendChild(histBtn);
        card.appendChild(act);
        listHost.appendChild(card);
      });
    }
    renderNotesList();
  }

  async function openNote(chunkId) {
    if (!state.initialized || !saiCanUse(state.me)) return false;
    open();
    const id = String(chunkId || '').trim();
    if (!id) return false;
    let found = getNotionNotes().find(function (n) { return n.id === id; });
    if (!found) {
      await loadKnowledge(true);
      found = getNotionNotes().find(function (n) { return n.id === id; });
    }
    if (!found) return false;
    if (saiCanEditNotes(state.me)) {
      state.notes.editingId = found.id;
      state.notes.isNew = false;
      state.notes.draft = newNoteDraft(found);
      state.notes.msg = '';
      state.notes.historyOpen = false;
      switchTab('notes');
      const titleInp = document.getElementById('saiNoteTitle');
      if (titleInp && typeof titleInp.focus === 'function') {
        try { titleInp.focus(); } catch (_) {}
      }
      return true;
    }
    showLocalNoteInChat(found);
    return true;
  }

  function switchTab(tab) {
    if (tab === 'notes' && !saiCanEditNotes(state.me)) tab = 'chat';
    if (tab === 'admin' && !saiCanAdmin(state.me)) tab = 'chat';
    state.tab = tab;
    document.querySelectorAll('[data-sai-tab]').forEach(function (b) {
      const on = b.getAttribute('data-sai-tab') === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.getElementById('saiPaneChat').classList.toggle('active', tab === 'chat');
    document.getElementById('saiPaneQuiz').classList.toggle('active', tab === 'quiz');
    const np = document.getElementById('saiPaneNotes');
    if (np) np.classList.toggle('active', tab === 'notes');
    document.getElementById('saiPaneAdmin').classList.toggle('active', tab === 'admin');
    if (tab === 'quiz') renderQuiz();
    if (tab === 'notes') renderNotesPane();
    if (tab === 'admin') loadAndRenderAdmin();
  }

  function open() {
    if (!state.initialized || !saiCanUse(state.me)) return;
    state.open = true;
    els.drawer.classList.add('open');
    els.drawer.setAttribute('aria-hidden', 'false');
    els.backdrop.classList.add('open');
    loadKnowledge(false);
  }

  function close() {
    state.open = false;
    state.wide = false;
    els.drawer.classList.remove('open', 'wide');
    els.drawer.setAttribute('aria-hidden', 'true');
    els.backdrop.classList.remove('open');
    els.wideBtn.textContent = '넓게 보기';
    els.wideBtn.setAttribute('aria-pressed', 'false');
  }

  function toggle() {
    if (state.open) close();
    else open();
  }

  function toggleWide() {
    state.wide = !state.wide;
    els.drawer.classList.toggle('wide', state.wide);
    els.wideBtn.textContent = state.wide ? '기본 크기' : '넓게 보기';
    els.wideBtn.setAttribute('aria-pressed', state.wide ? 'true' : 'false');
  }

  function init(opts) {
    if (!opts || !opts.sb || !opts.me) return;
    state.sb = opts.sb;
    state.me = opts.me;
    state.onOpenTool = typeof opts.onOpenTool === 'function' ? opts.onOpenTool : null;
    if (!saiCanUse(state.me)) return;

    injectStyleAndDom();
    state.initialized = true;
    state.dept = saiResolveDept(state.me);
    state.quiz.cat = SAI_QUIZ_CATS.indexOf(state.dept) !== -1 ? state.dept : '진료실';

    const hdrBtn = document.getElementById('staffAiBtn');
    if (hdrBtn) hdrBtn.hidden = false;
    els.fab.classList.add('sai-ready');

    renderHeaderChips();
    renderQuickPrompts();
    loadKnowledge(true);
    subscribeRealtime();
  }

  root.StaffAiDrawer = {
    init: init,
    open: open,
    close: close,
    toggle: toggle,
    openNote: openNote,
    getNotes: getNotionNotes,
    refreshKnowledge: function () { return loadKnowledge(true); }
  };
})(typeof window !== 'undefined' ? window : globalThis);
