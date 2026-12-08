const HUB_SHELL_ON=true;

const HubShell = (() => {
  const words = {
    navigation: '직원허브 메뉴', today: '오늘', documents: '내 서류', all: '전체',
    actions: '빠른 실행', open_menu: '메뉴 열기', close_menu: '메뉴 닫기',
    attendance: '오늘 출퇴근', other_date: '다른 날짜', save: '저장',
    retry: '다시 시도', saving: '저장 중…', saved: '제출했습니다. 승인 대기 중입니다.',
    load_error: '오늘 출퇴근을 불러오지 못했습니다. {msg}',
    save_error: '저장하지 못했습니다. {msg}', date_changed: '날짜가 바뀌었습니다. 오늘 기록을 다시 불러오세요.'
  };
  const text = (key, vars) => hubT('shell.' + key, words[key], vars);
  const label = value => String(value).trimStart().replace(/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\uFE0F|\u200D|\p{Emoji_Modifier}|\s)+/u, '');
  const icons = {
    home: '<path d="m3 10 9-7 9 7v10h-6v-6H9v6H3z"/>',
    sched: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h3m2 0h3"/>',
    att: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
    doc: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
    inbox: '<path d="M3 13 6 5h12l3 8v6H3zm0 0h5l2 3h4l2-3h5"/>',
    notice: '<path d="M5 17h14l-2-4V9a5 5 0 0 0-10 0v4zm5 3h4"/>',
    leave: '<path d="M19 4C8 4 4 8 5 15c7 5 14-1 14-11ZM4 21l9-10"/>',
    tools: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8V5h8v3m-13 5h18m-11-1v3h4v-3"/>',
    ai: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z"/>',
    deposit: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    bulb: '<path d="M9 18h6m-5 3h4M8 14a6 6 0 1 1 8 0l-1 2H9z"/>',
    grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'
  };
  const iconKeys = { calendar: 'sched', contract: 'doc', onbo: 'doc', appr: 'doc', consult: 'inbox',
    workdocs: 'doc', confid: 'lock', owner: 'lock', aicost: 'deposit', pay: 'deposit',
    suggestions: 'bulb', actlog: 'lock' };
  const icon = key => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (icons[iconKeys[key] || key] || icons.doc) + '</svg>';
  let app, sidebar, dock, toolMenu, actions, menuTrigger;

  function setMenu(open, trigger) {
    if (open) menuTrigger = trigger;
    app.classList.toggle('hub2-menu-open', open);
    for (const button of [toolMenu, dock.querySelector('[data-hub2-menu]')]) {
      button?.setAttribute('aria-expanded', String(open));
    }
    toolMenu.textContent = text(open ? 'close_menu' : 'open_menu');
    if (open) (sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('button'))?.focus();
  }

  function mount() {
    app = document.getElementById('app');
    const header = app.querySelector('header');
    sidebar = document.createElement('nav');
    sidebar.id = 'hub2-sidebar';
    sidebar.className = 'hub2-sidebar';
    dock = document.createElement('nav');
    dock.className = 'hub2-bottom-tabs';
    toolMenu = document.createElement('button');
    toolMenu.type = 'button';
    toolMenu.className = 'hbtn hub2-tool-menu';
    toolMenu.setAttribute('aria-controls', sidebar.id);
    toolMenu.setAttribute('aria-expanded', 'false');
    actions = document.createElement('button');
    actions.type = 'button';
    actions.className = 'hbtn hub2-header-actions';
    const account = header.querySelector('.me');
    account.id = 'hub2-account';
    actions.setAttribute('aria-controls', account.id);
    actions.setAttribute('aria-expanded', 'false');
    header.append(toolMenu, actions);
    header.after(sidebar);
    app.append(dock);
    document.body.classList.add('hub2');
    toolMenu.addEventListener('click', () => setMenu(!app.classList.contains('hub2-menu-open'), toolMenu));
    actions.addEventListener('click', () => {
      const open = app.classList.toggle('hub2-actions-open');
      actions.setAttribute('aria-expanded', String(open));
    });
    const navigate = event => {
      const button = event.target.closest('button');
      if (button?.hasAttribute('data-hub2-menu')) {
        setMenu(!app.classList.contains('hub2-menu-open'), button);
      } else if (button?.dataset.hub2Tab && visibleTabKeys().has(button.dataset.hub2Tab)) {
        const wasOpen = app.classList.contains('hub2-menu-open');
        const returnToDock = menuTrigger?.hasAttribute('data-hub2-menu');
        if (wasOpen) setMenu(false);
        go(button.dataset.hub2Tab);
        if (wasOpen && returnToDock) dock.querySelector('[aria-current="page"], [data-hub2-menu]')?.focus();
      }
    };
    sidebar.addEventListener('click', navigate);
    dock.addEventListener('click', navigate);
    app.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (app.classList.contains('hub2-menu-open')) {
        const fromDock = menuTrigger?.hasAttribute('data-hub2-menu');
        setMenu(false);
        (fromDock ? dock.querySelector('[data-hub2-menu]') : menuTrigger)?.focus();
      } else if (app.classList.contains('hub2-actions-open')) {
        actions.click();
        actions.focus();
      }
    });
  }

  function button(key, title) {
    const count = BADGE[key] || 0;
    return '<button type="button" data-hub2-tab="' + esc(key) + '"' + (key === TAB ? ' aria-current="page"' : '') + '>' +
      icon(key) + '<span>' + esc(label(title)) + '</span>' +
      (count ? '<span class="hub2-count">' + esc(count) + '</span>' : '') + '</button>';
  }

  function menuHtml(visible) {
    const remaining = new Set(visible);
    const take = key => remaining.delete(key) ? button(key, tabLabel(key)) : '';
    const groups = MENU.map(entry => {
      const first = entry.kind === 'tab' ? take(entry.key) : '';
      const children = entry.children.map(take).join('');
      if (!children) return first;
      if (entry.kind === 'tab') return first + children;
      return '<div class="hub2-group"><p>' + esc(label(menuGroupLabel(entry))) + '</p>' + children + '</div>';
    });
    return groups.join('') + Array.from(remaining, take).join('');
  }

  function renderNav(visible) {
    if (!HUB_SHELL_ON) return;
    if (!app) mount();
    const activeKey = document.activeElement?.dataset.hub2Tab;
    const focusedNav = document.activeElement?.closest('.hub2-sidebar,.hub2-bottom-tabs');
    const focusedAll = document.activeElement?.hasAttribute('data-hub2-menu');
    sidebar.setAttribute('aria-label', text('navigation'));
    dock.setAttribute('aria-label', text('navigation'));
    sidebar.innerHTML = menuHtml(visible);
    const dockTabs = [['home',text('today')], ['sched',tabLabel('sched')], ['onbo',text('documents')]];
    const open = app.classList.contains('hub2-menu-open');
    dock.innerHTML = dockTabs.filter(([key]) => visible.has(key)).map(([key, title]) => button(key, title)).join('') +
      '<button type="button" data-hub2-menu aria-controls="hub2-sidebar" aria-expanded="' + open + '">' +
      icon('grid') + '<span>' + esc(text('all')) + '</span></button>';
    toolMenu.textContent = text(open ? 'close_menu' : 'open_menu');
    actions.textContent = text('actions');
    const noticeCount = app.querySelector('[data-hub2-notice-count]');
    if (noticeCount) noticeCount.textContent = BADGE.notice || 0;
    if (focusedNav && activeKey) focusedNav.querySelector('[data-hub2-tab="' + activeKey + '"]')?.focus();
    if (focusedAll) dock.querySelector('[data-hub2-menu]').focus();
  }

  function syncView(main) {
    if (!HUB_SHELL_ON || !app) return;
    const treatment = TAB === 'tools' && TOOLS_OPEN === 'treatment_plan';
    main.toggleAttribute('data-hub2-treatment', treatment);
    if (!treatment && app.classList.contains('hub2-menu-open') && menuTrigger === toolMenu) setMenu(false);
  }

  async function attendanceFor(date) {
    const [manual, fingerprint] = await Promise.all([
      sb.from('attendance_manual_entries').select('*').eq('user_id', ME.id).eq('work_date', date)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle(),
      sb.from('attendance').select('work_date').eq('user_id', ME.id).eq('work_date', date).eq('source', 'fp').limit(1).maybeSingle()
    ]);
    if (manual.error || fingerprint.error) throw manual.error || fingerprint.error;
    return { row: manual.data || {}, locked: !!fingerprint.data };
  }

  function attendanceCard(main) {
    if (!ME.approved || !visibleTabKeys().has('att')) return;
    const card = document.createElement('section');
    card.className = 'card hub2-attendance';
    card.innerHTML = '<div class="hub2-att-heading"><h2>' + icon('att') + esc(text('attendance')) +
      '</h2><button type="button" class="mini" data-other-date>' + esc(text('other_date')) + '</button></div>' +
      '<form><label>' + esc(hubT('att.manual.f_in','출근')) + '<input type="time" name="clockIn"></label>' +
      '<label>' + esc(hubT('att.manual.f_out','퇴근')) + '<input type="time" name="clockOut"></label>' +
      '<button type="submit" class="hbtn pri" disabled>' + esc(text('save')) + '</button></form><p role="status" class="hub2-att-status"></p>';
    main.prepend(card);
    card.querySelector('[data-other-date]').addEventListener('click', () => go('att'));
    const form = card.querySelector('form');
    const submit = form.querySelector('button');
    const status = card.querySelector('[role="status"]');
    const clockIn = form.elements.namedItem('clockIn');
    const clockOut = form.elements.namedItem('clockOut');
    let date, ready = false;

    function state(key, message = '', error = false) {
      status.textContent = message;
      status.classList.toggle('hub2-att-error', error);
      submit.textContent = text(key);
    }

    async function load() {
      ready = false;
      submit.disabled = clockIn.disabled = clockOut.disabled = true;
      date = today();
      try {
        const { row, locked } = await attendanceFor(date);
        if (locked) { card.remove(); return; }
        clockIn.value = String(row.clock_in || '').slice(0, 5);
        clockOut.value = String(row.clock_out || '').slice(0, 5);
        ready = true;
        clockIn.disabled = clockOut.disabled = false;
        state('save');
      } catch (error) {
        state('retry', text('load_error', { msg: error.message || String(error) }), true);
      } finally {
        submit.disabled = false;
      }
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      if (!ready) { await load(); return; }
      if (date !== today()) {
        ready = false;
        clockIn.disabled = clockOut.disabled = true;
        state('retry', text('date_changed'), true);
        return;
      }
      submit.disabled = clockIn.disabled = clockOut.disabled = true;
      state('saving');
      try {
        const { row, locked } = await attendanceFor(date);
        if (locked) { card.remove(); return; }
        const args = manualWeekPayload({
          date, clockIn: clockIn.value, clockOut: clockOut.value,
          late: row.late_min, early: row.early_min, lunch: row.lunch_overtime_raw_text,
          clockout: row.clockout_overtime_raw_text, evening: row.evening_overtime_raw_text,
          reason: row.reason, required: row.reason_required, note: row.manual_note,
          half: row.half_day, otPlan: row.overtime_plan_reason, otActual: row.overtime_actual_work
        });
        const invalid = manualWeekValidate(args);
        if (invalid) { state('retry', invalid, true); return; }
        setStatus('saving');
        const [result] = await saveManualWeekRows([{ args, fingerprint: false }]);
        if (result.status !== 'saved') throw new Error(result.error);
        setStatus('saved');
        state('save', text('saved'));
      } catch (error) {
        setStatus('error');
        state('retry', text('save_error', { msg: error.message || String(error) }), true);
      } finally {
        submit.disabled = clockIn.disabled = clockOut.disabled = false;
      }
    });
    void load();
  }

  function home(main) {
    if (!HUB_SHELL_ON || !main.isConnected) return;
    const summary = main.firstElementChild;
    const inbox = main.querySelector('button[onclick="go(\'inbox\')"]')?.closest('.card');
    const columns = document.createElement('div');
    const tasks = document.createElement('div');
    columns.className = 'hub2-home-columns';
    tasks.className = 'hub2-home-tasks';
    summary.classList.add('hub2-home-summary');
    summary.querySelectorAll('.stat .big')[1]?.setAttribute('data-hub2-notice-count','');
    if (inbox) {
      inbox.classList.add('hub2-home-inbox');
      tasks.append(inbox);
    }
    for (const card of [...main.children]) if (card !== summary) tasks.append(card);
    columns.append(tasks, summary);
    main.append(columns);
    attendanceCard(main);
  }

  return { renderNav, syncView, home, textDefinitions: Object.entries(HUB_SHELL_ON ? words : {}).map(([key, fallback]) =>
    ['shell.' + key, fallback]) };
})();
