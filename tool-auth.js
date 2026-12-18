/* =====================================================================
   tool-auth.js — jung-plant.com 내부 도구 공용 직원 로그인 게이트
   - hr.html / ortho.html / 기공차트와 동일한 Supabase(texevhsxttfoqkrucfzl) 세션 검사
   - 이미 직원 허브에 로그인된 승인 직원은 자동 통과(iframe은 window.parent.hubSb 우선)
   - 비회원 · 미승인 · 비활성 · 차단 · 대리(deputy) 계정은 본문 렌더링 전 차단
   ===================================================================== */
(function (global) {
  'use strict';

  var SB_URL = 'https://texevhsxttfoqkrucfzl.supabase.co';
  var SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InRleGV2aHN4dHRmb3FrcnVjZnpsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMyMTMyNTIsImV4cCI6MjA5ODc4OTI1Mn0.v6zejbNx4Z4otGNc8hQeQum4c_wdst1azUkLx6s_9CM';
  var SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';

  var doc = global.document;
  var root = doc.documentElement;
  var scriptEl = doc.currentScript;
  var hubHref = (scriptEl && scriptEl.getAttribute('data-hub-href')) || 'hr.html';

  var state = {
    sb: null,
    session: null,
    profile: null,
    authed: false,
    callbacks: [],
    authSubBound: false,
    gateMounted: false,
    lastView: 'loading',
    lastMsg: '',
    lastErr: false
  };

  function ensureHideStyle() {
    if (doc.getElementById('tool-auth-hide')) return;
    var st = doc.createElement('style');
    st.id = 'tool-auth-hide';
    st.textContent =
      'html:not(.tool-authed) body > *:not(#toolAuthGate){display:none!important;}' +
      '@media print{html:not(.tool-authed) body > *{display:none!important;}}';
    (doc.head || root).appendChild(st);
  }
  ensureHideStyle();

  if (global.__TOOL_AUTH_ALLOW_FILE__ && global.location && global.location.protocol === 'file:') {
    root.classList.add('tool-authed');
    global.ClinicAuth = {
      onAuthed: function (fn) { if (typeof fn === 'function') fn({ sb: null, session: null, profile: null }); },
      getClient: function () { return Promise.resolve(null); },
      isAuthed: function () { return true; }
    };
    return;
  }

  function injectGateStyles() {
    if (doc.getElementById('tool-auth-gate-css')) return;
    var st = doc.createElement('style');
    st.id = 'tool-auth-gate-css';
    st.textContent = [
      '#toolAuthGate{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:20px;',
      'background:radial-gradient(960px 620px at 80% -10%,rgba(47,217,196,.16),transparent 55%),linear-gradient(155deg,#070c0e,#0c191b);',
      'font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;color:#e8f6f4;overflow:auto;box-sizing:border-box;}',
      '#toolAuthGate *{box-sizing:border-box;}',
      '#toolAuthGate .ta-card{width:min(390px,100%);background:#101d1f;border:1px solid rgba(90,210,200,.28);border-radius:20px;padding:30px 26px;',
      'box-shadow:0 24px 64px rgba(0,0,0,.55);text-align:center;}',
      '#toolAuthGate .ta-brand{font-size:13px;font-weight:800;color:#5fe6d6;margin-bottom:8px;letter-spacing:.2px;}',
      '#toolAuthGate h2{margin:0 0 8px;font-size:21px;font-weight:800;color:#e8f6f4;}',
      '#toolAuthGate .ta-sub{margin:0 0 20px;font-size:13px;line-height:1.6;color:#a7c7c3;}',
      '#toolAuthGate input{width:100%;font-family:inherit;font-size:15px;padding:12px 14px;margin-bottom:10px;border-radius:10px;',
      'border:1px solid rgba(90,210,200,.28);background:#081214;color:#e8f6f4;outline:none;}',
      '#toolAuthGate input::placeholder{color:#8fb2ae;}',
      '#toolAuthGate input:focus{border-color:#2fd9c4;box-shadow:0 0 0 3px rgba(47,217,196,.16);}',
      '#toolAuthGate .ta-btn{width:100%;font-family:inherit;font-size:15px;font-weight:800;color:#062421;border:none;border-radius:10px;',
      'padding:13px 16px;cursor:pointer;background:linear-gradient(135deg,#2fd9c4,#1fb8a8);margin-top:4px;}',
      '#toolAuthGate .ta-btn:disabled{opacity:.55;cursor:default;}',
      '#toolAuthGate .ta-ghost{display:inline-flex;align-items:center;justify-content:center;width:100%;margin-top:10px;padding:11px 14px;',
      'border-radius:10px;border:1px solid rgba(90,210,200,.26);background:rgba(47,217,196,.1);color:#5fe6d6;text-decoration:none;',
      'font-family:inherit;font-size:13.5px;font-weight:700;cursor:pointer;}',
      '#toolAuthGate .ta-msg{margin-top:12px;min-height:18px;font-size:13px;line-height:1.55;color:#a7c7c3;}',
      '#toolAuthGate .ta-msg.err{color:#ff9494;}',
      '#toolAuthGate .ta-spin{width:28px;height:28px;border:3px solid rgba(47,217,196,.25);border-top-color:#2fd9c4;border-radius:50%;',
      'margin:6px auto 14px;animation:taSpin .8s linear infinite;}',
      '@keyframes taSpin{to{transform:rotate(360deg);}}'
    ].join('');
    (doc.head || root).appendChild(st);
  }

  function mountGate() {
    if (state.authed || !doc.body) return null;
    injectGateStyles();
    var el = doc.getElementById('toolAuthGate');
    if (!el) {
      el = doc.createElement('div');
      el.id = 'toolAuthGate';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.innerHTML = [
        '<div class="ta-card">',
        '  <div class="ta-brand">🦷 아산정플란트치과</div>',
        '  <h2 id="taTitle">직원 전용 도구</h2>',
        '  <p class="ta-sub" id="taSub">로그인 세션을 확인하는 중입니다…</p>',
        '  <div id="taLoading"><div class="ta-spin"></div></div>',
        '  <div id="taForm" style="display:none">',
        '    <input type="email" id="taEmail" placeholder="이메일" autocomplete="username" inputmode="email">',
        '    <input type="password" id="taPw" placeholder="비밀번호" autocomplete="current-password">',
        '    <button type="button" class="ta-btn" id="taBtn">로그인</button>',
        '  </div>',
        '  <div id="taBlocked" style="display:none">',
        '    <button type="button" class="ta-btn" id="taRetryBtn" style="display:none">다시 확인</button>',
        '    <button type="button" class="ta-ghost" id="taLogoutBtn">다른 계정으로 로그인</button>',
        '  </div>',
        '  <a class="ta-ghost" id="taHubLink" href="' + hubHref + '" target="_top">← 직원 허브로 이동</a>',
        '  <div class="ta-msg" id="taMsg"></div>',
        '</div>'
      ].join('');
      doc.body.insertBefore(el, doc.body.firstChild);

      doc.getElementById('taBtn').addEventListener('click', doLogin);
      doc.getElementById('taPw').addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
      doc.getElementById('taEmail').addEventListener('keydown', function (e) { if (e.key === 'Enter') doc.getElementById('taPw').focus(); });
      doc.getElementById('taLogoutBtn').addEventListener('click', doLogout);
      doc.getElementById('taRetryBtn').addEventListener('click', function () { checkCurrentSession(); });
    }
    state.gateMounted = true;
    applyView(state.lastView, state.lastMsg, state.lastErr);
    return el;
  }

  function applyView(view, msg, isErr) {
    state.lastView = view;
    state.lastMsg = msg || '';
    state.lastErr = !!isErr;
    if (state.authed || !doc.body) return;
    if (!doc.getElementById('toolAuthGate')) { mountGate(); return; }
    var sub = doc.getElementById('taSub');
    var loading = doc.getElementById('taLoading');
    var form = doc.getElementById('taForm');
    var blocked = doc.getElementById('taBlocked');
    var retryBtn = doc.getElementById('taRetryBtn');
    var logoutBtn = doc.getElementById('taLogoutBtn');
    var msgEl = doc.getElementById('taMsg');

    loading.style.display = view === 'loading' ? '' : 'none';
    form.style.display = view === 'login' ? '' : 'none';
    blocked.style.display = (view === 'pending' || view === 'denied' || view === 'error') ? '' : 'none';
    retryBtn.style.display = view === 'error' ? '' : 'none';
    logoutBtn.style.display = (view === 'pending' || view === 'denied') ? '' : 'none';

    if (view === 'loading') {
      sub.textContent = '직원 허브 로그인 세션을 확인하는 중입니다…';
    } else if (view === 'login') {
      sub.innerHTML = '승인된 직원 계정으로 로그인해야 사용할 수 있습니다.<br>직원 허브에 로그인되어 있으면 자동으로 열립니다.';
    } else if (view === 'pending') {
      sub.textContent = '원장 승인 대기 중인 계정입니다. 승인 완료 후 다시 열어 주세요.';
    } else if (view === 'denied') {
      sub.textContent = '이 도구를 사용할 수 있는 권한이 없는 계정입니다.';
    } else if (view === 'error') {
      sub.textContent = '인증 상태를 확인하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.';
    }
    msgEl.textContent = msg || '';
    msgEl.className = 'ta-msg' + (isErr ? ' err' : '');
  }

  function unlock(sb, session, profile) {
    state.sb = sb;
    state.session = session;
    state.profile = profile;
    state.authed = true;
    root.classList.add('tool-authed');
    var gate = doc.getElementById('toolAuthGate');
    if (gate && gate.parentNode) gate.parentNode.removeChild(gate);
    try { global.dispatchEvent(new Event('resize')); } catch (_) {}
    var cbs = state.callbacks.splice(0, state.callbacks.length);
    for (var i = 0; i < cbs.length; i++) {
      try { cbs[i]({ sb: sb, session: session, profile: profile }); } catch (_) {}
    }
  }

  function lockAgain(view, msg, isErr) {
    state.authed = false;
    state.session = null;
    state.profile = null;
    root.classList.remove('tool-authed');
    mountGate();
    applyView(view || 'login', msg || '', !!isErr);
  }

  function loadSupabaseScript() {
    if (global.supabase && typeof global.supabase.createClient === 'function') {
      return Promise.resolve(global.supabase);
    }
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('인증 모듈 로드 시간 초과'));
      }, 12000);
      var sc = doc.createElement('script');
      sc.src = SUPABASE_CDN;
      sc.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (global.supabase && typeof global.supabase.createClient === 'function') resolve(global.supabase);
        else reject(new Error('인증 모듈 초기화 실패'));
      };
      sc.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('인증 모듈을 불러오지 못했습니다'));
      };
      (doc.head || root).appendChild(sc);
    });
  }

  function getClient() {
    if (state.sb) return Promise.resolve(state.sb);
    try {
      if (global.parent && global.parent !== global && global.parent.hubSb) {
        state.sb = global.parent.hubSb;
        return Promise.resolve(state.sb);
      }
    } catch (_) {}
    return loadSupabaseScript().then(function (supa) {
      if (!state.sb) state.sb = supa.createClient(SB_URL, SB_KEY);
      return state.sb;
    });
  }

  function verifyProfile(sb, session) {
    if (!session || !session.user || !session.user.id) {
      lockAgain('login', '', false);
      return Promise.resolve(false);
    }
    return sb.from('profiles').select('*').eq('user_id', session.user.id).maybeSingle().then(function (res) {
      if (res.error) {
        lockAgain('error', res.error.message || '프로필 확인 오류', true);
        return false;
      }
      var p = res.data;
      if (!p || p.approved !== true) {
        lockAgain('pending', '', false);
        return false;
      }
      if (p.active === false || p.account_access_status === '차단' || p.role === 'deputy') {
        lockAgain('denied', '', false);
        return false;
      }
      unlock(sb, session, p);
      return true;
    }).catch(function (err) {
      lockAgain('error', (err && err.message) || '프로필 확인 실패', true);
      return false;
    });
  }

  function bindAuthListener(sb) {
    if (state.authSubBound || !sb || !sb.auth || typeof sb.auth.onAuthStateChange !== 'function') return;
    state.authSubBound = true;
    sb.auth.onAuthStateChange(function (event, session) {
      if (event === 'SIGNED_OUT' || !session) {
        lockAgain('login', '', false);
        return;
      }
      verifyProfile(sb, session);
    });
  }

  function checkCurrentSession() {
    applyView('loading', '', false);
    return getClient().then(function (sb) {
      bindAuthListener(sb);
      return sb.auth.getSession().then(function (res) {
        var session = res && res.data && res.data.session;
        if (!session) {
          lockAgain('login', '', false);
          return false;
        }
        return verifyProfile(sb, session);
      });
    }).catch(function (err) {
      lockAgain('error', (err && err.message) || '인증 연결 실패', true);
      return false;
    });
  }

  function doLogin() {
    var emailEl = doc.getElementById('taEmail');
    var pwEl = doc.getElementById('taPw');
    var btn = doc.getElementById('taBtn');
    var email = emailEl ? emailEl.value.trim() : '';
    var pw = pwEl ? pwEl.value : '';
    if (!email || !pw) {
      applyView('login', '이메일과 비밀번호를 입력하세요.', true);
      return;
    }
    if (btn) btn.disabled = true;
    applyView('login', '로그인 중…', false);
    getClient().then(function (sb) {
      bindAuthListener(sb);
      return sb.auth.signInWithPassword({ email: email, password: pw }).then(function (res) {
        if (btn) btn.disabled = false;
        if (res.error) {
          applyView('login', '이메일 또는 비밀번호가 올바르지 않습니다.', true);
          return;
        }
        if (res.data && res.data.session) {
          verifyProfile(sb, res.data.session);
        }
      });
    }).catch(function (err) {
      if (btn) btn.disabled = false;
      applyView('login', (err && err.message) || '로그인 중 오류가 발생했습니다.', true);
    });
  }

  function doLogout() {
    getClient().then(function (sb) {
      return sb.auth.signOut();
    }).catch(function () {}).then(function () {
      lockAgain('login', '', false);
    });
  }

  global.ClinicAuth = {
    onAuthed: function (fn) {
      if (typeof fn !== 'function') return;
      if (state.authed) {
        try { fn({ sb: state.sb, session: state.session, profile: state.profile }); } catch (_) {}
      } else {
        state.callbacks.push(fn);
      }
    },
    getClient: getClient,
    isAuthed: function () { return state.authed; },
    signOut: doLogout
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', function () {
      if (!state.authed) mountGate();
    });
  } else {
    mountGate();
  }
  checkCurrentSession();
})(window);
