(function () {
  'use strict';
  const roles = { staff: '직원', desk: '데스크', chief: '실장', owner: '원장' };
  const url = new URL(location.href);
  // 주소에 ?role= 을 못 붙이는 곳(게시한 시험판)에서는 window.name 으로 역할을 기억
  const requestedRole = url.searchParams.get('role') || String(window.name).replace(/^hubrole:/, '');
  const role = Object.hasOwn(roles, requestedRole) ? requestedRole : 'staff';
  const { user, tables } = window.hubPreviewSample?.(role) || { user: { user_id: 'demo', name: '시험 사용자' }, tables: {} };
  const session = { user: { id: user.user_id, email: user.user_id + '@example.invalid', user_metadata: {} } };
  const fakeFailure = () => ({ data: null, error: { message: '시험판에서 저장 실패를 흉내 냈습니다.' } });
  let refuseWrites = false;
  let nextId = 10;

  for (const name of ['localStorage', 'sessionStorage']) {
    const memory = new Map();
    Object.defineProperty(window, name, { value: {
      get length() { return memory.size; },
      key: index => [...memory.keys()][index] ?? null,
      getItem: key => memory.get(String(key)) ?? null,
      setItem: (key, value) => memory.set(String(key), String(value)),
      removeItem: key => memory.delete(String(key)),
      clear: () => memory.clear()
    } });
  }

  try { // 첫 화면 연출(3D)은 시험판에서 끔
    url.searchParams.set('intro', '0');
    if (!url.searchParams.has('tab')) url.searchParams.set('tab', 'home');
    history.replaceState(null, '', url);
  } catch {}
  {
    document.addEventListener('DOMContentLoaded', () => {
      if (!document.getElementById('pendingGate')) return; // 허브 본문에만 띠를 붙임
      const bar = document.createElement('div');
      bar.id = 'preview-banner';
      bar.style.cssText = 'background:#4e3819;color:#fff;padding:6px 12px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px';
      bar.innerHTML = '<strong>시험판 — 가짜 자료</strong><label>역할 <select id="preview-role"></select></label>' +
        '<label><input id="preview-fail" type="checkbox"> 저장 실패 흉내</label>';
      const select = bar.querySelector('select');
      for (const [key, label] of Object.entries(roles)) select.add(new Option(label, key));
      select.value = role;
      select.addEventListener('change', () => {
        window.name = 'hubrole:' + select.value;
        if (!url.searchParams.has('role')) { location.reload(); return; }
        const next = new URL(location.href);
        next.searchParams.set('role', select.value);
        next.searchParams.set('tab', 'home');
        location.href = next.href;
      });
      bar.querySelector('#preview-fail').addEventListener('change', event => { refuseWrites = event.target.checked; });
      document.body.prepend(bar);
    });
  }

  class Query {
    constructor(name) {
      this.rows = tables[name] ??= [];
      this.filters = [];
      this.sorts = [];
      this.start = 0;
      this.end = Infinity;
    }
    select(_fields, options) { this.head = options?.head; return this; }
    where(fn) { this.filters.push(fn); return this; }
    eq(k, v) { return this.where(r => r[k] === v); }
    neq(k, v) { return this.where(r => r[k] !== v); }
    is(k, v) { return this.where(r => (r[k] ?? null) === v); }
    in(k, values) { return this.where(r => values.includes(r[k])); }
    gt(k, v) { return this.where(r => r[k] > v); }
    gte(k, v) { return this.where(r => r[k] >= v); }
    lt(k, v) { return this.where(r => r[k] < v); }
    lte(k, v) { return this.where(r => r[k] <= v); }
    ilike(k, v) { return this.where(r => String(r[k] ?? '').toLowerCase().includes(v.replaceAll('%', '').toLowerCase())); }
    like(k, v) { return this.ilike(k, v); }
    or() { return this; }
    not(k, op, v) { return this.where(r => op !== 'is' || (r[k] ?? null) !== v); }
    order(k, options) { this.sorts.push([k, options?.ascending !== false]); return this; }
    limit(n) { this.end = this.start + n; return this; }
    range(from, to) { this.start = from; this.end = to + 1; return this; }
    maybeSingle() { this.one = true; return this; }
    single() { return this.maybeSingle(); }
    write(action, values, options) { this.mutation = { action, values, options }; return this; }
    insert(values) { return this.write('insert', values); }
    upsert(values, options) { return this.write('upsert', values, options); }
    update(values) { return this.write('update', values); }
    delete() { return this.write('delete'); }
    result() {
      let rows = this.rows.filter(r => this.filters.every(fn => fn(r)));
      if (this.mutation) {
        if (refuseWrites) return fakeFailure();
        const { action, values, options } = this.mutation;
        if (action === 'update') rows.forEach(r => Object.assign(r, values));
        if (action === 'delete') rows.forEach(r => this.rows.splice(this.rows.indexOf(r), 1));
        if (action === 'insert' || action === 'upsert') {
          const keys = (options?.onConflict || 'id').split(',');
          rows = [].concat(values).map(row => {
            const existing = action === 'upsert' && this.rows.find(r => keys.every(k => row[k] !== undefined && r[k] === row[k]));
            if (existing) return Object.assign(existing, row);
            const added = { id: nextId++, ...row };
            this.rows.push(added);
            return added;
          });
        }
      }
      for (const [k, asc] of [...this.sorts].reverse()) {
        rows.sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (asc ? 1 : -1));
      }
      const page = structuredClone(rows.slice(this.start, this.end));
      return { data: this.head ? null : this.one ? page[0] ?? null : page, count: rows.length, error: null };
    }
    then(resolve, reject) { return Promise.resolve().then(() => this.result()).then(resolve, reject); }
  }

  // rpc() 결과에도 .order().range() 같은 이어붙이기가 필요함
  const chain = promise => {
    const wrap = { then: (ok, no) => promise.then(ok, no) };
    for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'order', 'limit', 'range', 'maybeSingle', 'single']) wrap[method] = () => wrap;
    return wrap;
  };
  const rpcResult = async (name, args = {}) => {
      if (name === 'submit_manual_attendance_d') {
        if (refuseWrites) return fakeFailure();
        return new Query('attendance_manual_entries').insert({
          ...Object.fromEntries(Object.entries(args).map(([k, v]) => [k.slice(2), v])),
          created_at: new Date().toISOString(), user_id: user.user_id, status: '대기'
        }).single();
      }
      if (name === 'set_schedule_cell') {
        if (refuseWrites) return fakeFailure();
        const cell = new Query('schedules');
        await cell.eq('person_id', args.p_person_id).eq('week_start', args.p_week_start).eq('day', args.p_day).delete();
        if (args.p_shift) await new Query('schedules').insert({
          person_id: args.p_person_id, user_id: args.p_user_id, week_start: args.p_week_start,
          day: args.p_day, shift: args.p_shift
        });
        await new Query('schedule_weeks').eq('week_start', args.p_week_start).update({ status: '초안' });
        return { data: true, error: null };
      }
      return { data: [], error: null };
  };
  const client = {
    from: name => new Query(name),
    rpc: (name, args) => chain(rpcResult(name, args)),
    auth: {
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user: session.user } }),
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      signOut: async () => ({ error: null })
    },
    functions: { invoke: async () => ({ data: null, error: null }) },
    storage: { from: () => ({
      createSignedUrl: async () => ({ data: null, error: { message: '시험판에는 첨부가 없습니다.' } }),
      list: async () => ({ data: [], error: null })
    }) }
  };
  window.supabase = { createClient: () => client };
})();
