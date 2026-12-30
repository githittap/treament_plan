"""Permanent Playwright Visual & Functional QA Suite for Employee Hub (#traffic).

PERMANENT SEPARATION RULE:
- This suite is the permanent automated QA suite (M4, 12+ scenarios, 100% offline
  via Playwright `page.route()` with anonymized fixtures).
- It is COMPLETELY SEPARATE from the 1-week temporary Telegram check
  (`weekly_watch_check.py`, END_DATE="2027-01-05"). Never merge or couple them.
- Each time a new owner screenshot bug is reported and fixed, add a permanent
  regression test scenario here so the same defect class never regresses.
"""

from __future__ import annotations

import json
import mimetypes
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from playwright.sync_api import sync_playwright

KST = timezone(timedelta(hours=9))
ROOT_DIR = Path(__file__).resolve().parents[2]
FIXTURE_PATH = Path(__file__).resolve().parent / "fixtures" / "traffic_qa_fixtures.json"
QA_ORIGIN = "https://hub-qa.local"


def _load_base_fixtures() -> dict[str, Any]:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def _build_dynamic_state(overrides: dict[str, Any] | None = None) -> dict[str, Any]:
    fx = _load_base_fixtures()
    now_utc = datetime.now(timezone.utc)
    now_kst = now_utc.astimezone(KST)
    today_kst = now_kst.strftime("%Y-%m-%d")
    ym_kst = now_kst.strftime("%Y-%m")

    def iso_ago_utc(minutes: float) -> str:
        return (now_utc - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")

    def iso_ago_kst(minutes: float) -> str:
        return (now_kst - timedelta(minutes=minutes)).isoformat(timespec="seconds")

    th = dict(fx["tracker_health"])
    th["checked_at"] = iso_ago_kst(th.pop("age_min", 10))

    hb = dict(fx["worker_heartbeat"])
    hb["checked_at"] = iso_ago_kst(hb.pop("age_min", 5))

    fo = dict(fx["fail_open_summary"])

    items = []
    for raw_it in fx["report_items"]:
        it = dict(raw_it)
        it["last_seen"] = iso_ago_kst(15)
        it["visit_dates"] = [today_kst]
        if isinstance(it.get("visit_timeline"), list):
            vt_out = []
            for v in it["visit_timeline"]:
                vc = dict(v)
                off = int(vc.pop("offset_min", -30))
                dur = int(vc.pop("duration_sec", 42))
                st_dt = now_kst + timedelta(minutes=off)
                en_dt = st_dt + timedelta(seconds=dur)
                vc["started_at"] = st_dt.isoformat(timespec="seconds")
                vc["ended_at"] = en_dt.isoformat(timespec="seconds")
                evs_out = []
                for ev in vc.get("events", []):
                    evc = dict(ev)
                    eoff = int(evc.pop("offset_min", off))
                    evc["at"] = (now_kst + timedelta(minutes=eoff)).isoformat(timespec="seconds")
                    evs_out.append(evc)
                vc["events"] = evs_out
                vt_out.append(vc)
            it["visit_timeline"] = vt_out
        items.append(it)

    ban_arch = {"updated_at": iso_ago_kst(20), "items": []}
    for b in fx["ban_archive"]["items"]:
        bc = dict(b)
        bc["banned_at"] = iso_ago_kst(1440)
        ban_arch["items"].append(bc)

    report = {
        "generated_at": iso_ago_kst(8),
        "mode": "all",
        "dry_run": False,
        "jev_disabled": False,
        "config_ok": True,
        "labels_truncated": False,
        "mkstat_status": "ok",
        "fail_open_summary": fo,
        "sync_health": {
            "cf_sync": {"ok": True, "status": "synced", "age_min": 4},
            "ban_wal": {"ok": True, "unresolved_total": 0, "stale_30m": False},
            "feed_truncated": False,
        },
        "tracker_health": th,
        "summary": {
            "total_clusters": 4,
            "candidates": 3,
            "immediate_count": 1,
            "warning_count": 1,
            "digest_count": 2,
            "dropped_count": 1,
        },
        "items": items,
    }

    ip_shared = "211.249.40.101"
    landing_events = [
        # Visit 1: homepage -> homepage_ru (within 2 min, same vid -> stays 1 visit)
        {
            "id": 1001,
            "created_at": iso_ago_utc(120),
            "ip": ip_shared,
            "ad": "homepage",
            "session_id": "qa_s1",
            "event_type": "page_view",
            "stay_sec": 30,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {
                "site": "homepage",
                "path": "/",
                "vid": "v_qa_shared_a",
                "inflow_channel": "naver_search",
                "clarity_id": "qa11111",
                "clarity_session_id": "sessqa1",
            },
        },
        {
            "id": 1002,
            "created_at": iso_ago_utc(118),
            "ip": ip_shared,
            "ad": "homepage",
            "session_id": "qa_s1",
            "event_type": "page_view",
            "stay_sec": 45,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {
                "site": "homepage_ru",
                "page_lang": "ru",
                "path": "/index_rs.php",
                "vid": "v_qa_shared_a",
            },
        },
        # Cross-vid intruder on same shared IP (must be excluded)
        {
            "id": 1003,
            "created_at": iso_ago_utc(117),
            "ip": ip_shared,
            "ad": "landing",
            "session_id": "qa_intruder",
            "event_type": "page_view",
            "stay_sec": 99,
            "country": "KR",
            "city": "Seoul",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/intruder_only_page", "vid": "v_intruder_999"},
        },
        # Visit 2: landing (splits) + all 9 previously-untranslated events
        {
            "id": 1004,
            "created_at": iso_ago_utc(114),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "ctrl_shortcut",
            "stay_sec": 12,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1005,
            "created_at": iso_ago_utc(113),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "contextmenu",
            "stay_sec": 15,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1006,
            "created_at": iso_ago_utc(112),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "copy",
            "stay_sec": 16,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1007,
            "created_at": iso_ago_utc(111),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "print",
            "stay_sec": 18,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1008,
            "created_at": iso_ago_utc(110),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "device_fp_v6",
            "stay_sec": 20,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1009,
            "created_at": iso_ago_utc(109),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "form_input",
            "stay_sec": 24,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1010,
            "created_at": iso_ago_utc(108),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "lead_submit",
            "stay_sec": 28,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        {
            "id": 1011,
            "created_at": iso_ago_utc(107),
            "ip": ip_shared,
            "ad": "implant",
            "session_id": "qa_s2",
            "event_type": "consult_submit",
            "stay_sec": 30,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "landing", "path": "/implant", "vid": "v_qa_shared_a"},
        },
        # Visit 3: relay (splits)
        {
            "id": 1012,
            "created_at": iso_ago_utc(105),
            "ip": ip_shared,
            "ad": "relay",
            "session_id": "qa_s3",
            "event_type": "relay_log",
            "stay_sec": 5,
            "country": "KR",
            "city": "Cheonan",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "relay", "path": "/r/naver", "vid": "v_qa_shared_a"},
        },
        # Tistory visitor 221.142.107.80 (Clarity id only, no session)
        {
            "id": 1020,
            "created_at": iso_ago_utc(90),
            "ip": "221.142.107.80",
            "ad": "tistory",
            "session_id": "qa_ts_1",
            "event_type": "page_view",
            "stay_sec": 57,
            "country": "KR",
            "city": "Asan",
            "user_agent": "Mozilla/5.0 (iPhone)",
            "detail": {
                "site": "tistory",
                "path": "/46",
                "title": "치아교정 부작용 안내",
                "vid": "v_qa_tistory_1",
                "clarity_id": "16x1j64",
            },
        },
        # Reentry blocked visitor today (211.249.40.22 -> fp3 -> origin 211.249.40.23)
        {
            "id": 1030,
            "created_at": iso_ago_utc(40),
            "ip": "211.249.40.22",
            "ad": "homepage",
            "session_id": "qa_blk_1",
            "event_type": "banned_blocked",
            "stay_sec": 0,
            "country": "KR",
            "city": "Seoul",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "homepage", "path": "/", "reason": "fp3", "device_fp_v3": "fp3_389dbe0d198ba9f3"},
        },
        # Prior visit for origin 211.249.40.23 (3 days ago)
        {
            "id": 1031,
            "created_at": (now_utc - timedelta(days=3)).strftime("%Y-%m-%dT04:00:00Z"),
            "ip": "211.249.40.23",
            "ad": "homepage",
            "session_id": "qa_prior_1",
            "event_type": "page_view",
            "stay_sec": 48,
            "country": "KR",
            "city": "Seoul",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "homepage", "path": "/price.php", "section_key": "pricing_non_covered", "clarity_id": "1r5gnrp", "clarity_session_id": "j2eyf0"},
        },
        # Yesterday row for calendar race guard test
        {
            "id": 1040,
            "created_at": (now_utc - timedelta(days=1)).strftime("%Y-%m-%dT04:00:00Z"),
            "ip": "198.51.100.44",
            "ad": "homepage",
            "session_id": "qa_yday_1",
            "event_type": "page_view",
            "stay_sec": 20,
            "country": "KR",
            "city": "Daejeon",
            "user_agent": "Mozilla/5.0",
            "detail": {"site": "homepage", "path": "/"},
        },
    ]

    app_settings = {
        "visitor_watch.config": json.dumps(fx["config"], ensure_ascii=False),
        "visitor_watch.latest_report": json.dumps(report, ensure_ascii=False),
        "visitor_watch.tracker_health": json.dumps(th, ensure_ascii=False),
        "visitor_watch.worker_heartbeat": json.dumps(hb, ensure_ascii=False),
        "visitor_watch.ban_archive": json.dumps(ban_arch, ensure_ascii=False),
        "hr_tab_roles": "{}",
        "hr_tab_overrides": "{}",
    }

    feed_sessions = [
        {
            "mk_id": "mk-qa-push-1",
            "ip": "175.209.10.55",
            "last_dt": now_kst.strftime("%Y-%m-%d %H:%M:%S"),
            "channel": "direct",
            "entry_path": "/price.php",
            "has_push": 1,
            "consented": 1,
            "push_at": now_kst.strftime("%Y-%m-%d %H:%M:%S"),
            "push_ep_hash": fx["push_ep_hash"],
            "events": 2,
        }
    ]

    state: dict[str, Any] = {
        "today_kst": today_kst,
        "yesterday_kst": (now_kst - timedelta(days=1)).strftime("%Y-%m-%d"),
        "ym_kst": ym_kst,
        "owner_profile": fx["owner_profile"],
        "app_settings": app_settings,
        "visitor_ip_labels": list(fx["visitor_ip_labels"]),
        "landing_events": landing_events,
        "feed_sessions": feed_sessions,
        "fail_open_summary": fo,
        "report": report,
        "tracker_health": th,
        "worker_heartbeat": hb,
        "delay_all_visitors_by_date": {},
        "fail_vid_timeline": False,
        "empty_timeline_ips": [],
    }
    if overrides:
        state.update(overrides)
    return state


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True)
        yield b
        b.close()


SUPABASE_MOCK_JS = r"""
(function(){
  function makeQuery(table) {
    const state = { table, selectCols: '*', selectOpts: null, filters: [], orderBy: null, rangeArgs: null, limitVal: null, singleMode: null };
    const exec = async () => {
      const resp = await fetch('https://mock-sb.local/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state)
      });
      return await resp.json();
    };
    const q = {
      select(cols, opts) { state.selectCols = cols || '*'; state.selectOpts = opts || null; return q; },
      eq(c, v) { state.filters.push(['eq', c, v]); return q; },
      neq(c, v) { state.filters.push(['neq', c, v]); return q; },
      in(c, v) { state.filters.push(['in', c, v]); return q; },
      gte(c, v) { state.filters.push(['gte', c, v]); return q; },
      lt(c, v) { state.filters.push(['lt', c, v]); return q; },
      lte(c, v) { state.filters.push(['lte', c, v]); return q; },
      filter(c, op, v) { state.filters.push(['filter', c, op, v]); return q; },
      or(expr) { state.filters.push(['or', expr]); return q; },
      order(c, opts) { state.orderBy = { col: c, opts: opts || {} }; return q; },
      range(a, b) { state.rangeArgs = [a, b]; return q; },
      limit(n) { state.limitVal = n; return q; },
      maybeSingle() { state.singleMode = 'maybe'; return exec(); },
      single() { state.singleMode = 'single'; return exec(); },
      insert() { return Promise.resolve({ data: [], error: null }); },
      update() { return q; },
      upsert() { return Promise.resolve({ data: [], error: null }); },
      delete() { return q; },
      then(resolve, reject) { return exec().then(resolve, reject); }
    };
    return q;
  }
  window.supabase = {
    createClient() {
      const sess = {
        user: { id: 'owner-qa-0001', email: 'owner@jung-plant.com', user_metadata: { full_name: '원장QA' } },
        access_token: 'qa-jwt-token'
      };
      return {
        auth: {
          onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
          async getSession() { return { data: { session: sess }, error: null }; },
          async signOut() { return { error: null }; }
        },
        from(tbl) { return makeQuery(tbl); },
        async rpc(fn, args) {
          const resp = await fetch('https://mock-sb.local/rpc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fn, args })
          });
          return await resp.json();
        }
      };
    }
  };
})();
"""


def _filter_rows(rows: list[dict[str, Any]], filters: list[Any], state: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for r in rows:
        keep = True
        for f in filters:
            op = f[0]
            if op == "eq":
                col, val = f[1], f[2]
                if col == "detail->>vid":
                    rv = ((r.get("detail") or {}) if isinstance(r.get("detail"), dict) else {}).get("vid", "")
                    if str(rv) != str(val):
                        keep = False
                elif col == "detail->>device_fp_v3":
                    rv = ((r.get("detail") or {}) if isinstance(r.get("detail"), dict) else {}).get("device_fp_v3", "")
                    if str(rv) != str(val):
                        keep = False
                elif str(r.get(col, "")) != str(val):
                    keep = False
            elif op == "in":
                col, vals = f[1], set(str(x) for x in (f[2] or []))
                if str(r.get(col, "")) not in vals:
                    keep = False
            elif op == "gte":
                col, val = f[1], f[2]
                if str(r.get(col, "")) < str(val):
                    keep = False
            elif op == "lt":
                col, val = f[1], f[2]
                if str(r.get(col, "")) >= str(val):
                    keep = False
            elif op == "or":
                keep = False
        if keep:
            out.append(r)
    return out


def _open_qa_page(browser, state: dict[str, Any], *, width: int = 1440, height: int = 900, url_qs: str = "?tab=traffic&tr_tab=suspect"):
    context = browser.new_context(viewport={"width": width, "height": height})
    context.add_init_script("""
      localStorage.setItem('hub_intro_seen_owner-qa-0001', '1');
      window.__qaClipboard = [];
      try {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (txt) => { window.__qaClipboard.push(String(txt)); }
          }
        });
      } catch (_) {}
      window.__qaScrolls = [];
      const origSiv = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function(opts) {
        window.__qaScrolls.push({ id: this.id || '', opts: opts || null });
        if (typeof origSiv === 'function') return origSiv.apply(this, arguments);
      };
    """)
    page = context.new_page()
    console_errors: list[str] = []
    page_errors: list[str] = []
    page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: page_errors.append(str(e)))

    def handle_route(route):
        url = route.request.url
        if url.startswith(QA_ORIGIN + "/"):
            rel = url[len(QA_ORIGIN + "/"):].split("?")[0].split("#")[0] or "hr.html"
            fp = (ROOT_DIR / rel).resolve()
            if fp.is_file() and str(fp).startswith(str(ROOT_DIR.resolve())):
                ct, _ = mimetypes.guess_type(str(fp))
                route.fulfill(status=200, content_type=ct or "application/octet-stream", body=fp.read_bytes())
            else:
                route.fulfill(status=404, body="not found")
            return
        if "cdn.jsdelivr.net/npm/@supabase/supabase-js" in url:
            route.fulfill(status=200, content_type="application/javascript", body=SUPABASE_MOCK_JS)
            return
        if "cdn.jsdelivr.net/npm/xlsx" in url:
            route.fulfill(status=200, content_type="application/javascript", body="window.XLSX={};")
            return
        if "jungplantdental.co.kr/plugin/track/panel.js" in url:
            route.fulfill(status=200, content_type="application/javascript", body="window.__mkFeedMount = window.__mkFeedMount || function(){};")
            return
        if "lp.jung-plant.com/api/my-ip" in url:
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ip": "112.222.12.123"}))
            return
        if "jungplantdental.co.kr/plugin/track/feed.php" in url:
            if "ban_hits=1" in url:
                payload = {
                    "ok": True,
                    "by_day": {state["today_kst"]: {"211.249.40.22": {"count": 1, "crawler_count": 0, "last_ts": "12:00:00", "paths": ["/"]}}},
                    "fail_open_summary": state["fail_open_summary"],
                }
            elif "session_id=" in url:
                payload = {"ok": True, "events": []}
            else:
                payload = {"ok": True, "summary": {"push_sessions": len(state["feed_sessions"])}, "sessions": state["feed_sessions"]}
            route.fulfill(status=200, content_type="application/json", body=json.dumps(payload, ensure_ascii=False))
            return
        if url == "https://mock-sb.local/query":
            req = json.loads(route.request.post_data or "{}")
            tbl = req.get("table", "")
            filters = req.get("filters") or []
            if tbl == "app_settings":
                rows = [{"key": k, "value": v} for k, v in state["app_settings"].items()]
                rows = _filter_rows(rows, filters, state)
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": rows, "error": None}, ensure_ascii=False))
                return
            if tbl == "profiles":
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": [state["owner_profile"]], "error": None}, ensure_ascii=False))
                return
            if tbl == "confidential_access":
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": {"user_id": state["owner_profile"]["user_id"]}, "error": None}))
                return
            if tbl == "visitor_ip_labels":
                rows = _filter_rows(state["visitor_ip_labels"], filters, state)
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": rows, "count": len(rows), "error": None}, ensure_ascii=False))
                return
            if tbl == "landing_events":
                for f in filters:
                    if f[0] == "eq" and f[1] == "detail->>vid" and state.get("fail_vid_timeline"):
                        route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": None, "error": {"message": "vid timeout"}}))
                        return
                for f in filters:
                    if f[0] == "gte" and f[1] == "created_at":
                        gte_s = str(f[2])
                        for d_prefix, delay_s in (state.get("delay_all_visitors_by_date") or {}).items():
                            if d_prefix in gte_s:
                                time.sleep(delay_s)
                rows = _filter_rows(state["landing_events"], filters, state)
                for empty_ip in (state.get("empty_timeline_ips") or []):
                    rows = [r for r in rows if r.get("ip") != empty_ip]
                ob = req.get("orderBy") or {}
                if ob.get("col") == "created_at":
                    desc = bool((ob.get("opts") or {}).get("ascending") is False)
                    rows = sorted(rows, key=lambda r: str(r.get("created_at", "")), reverse=desc)
                ra = req.get("rangeArgs")
                if isinstance(ra, list) and len(ra) == 2:
                    rows = rows[int(ra[0]):int(ra[1]) + 1]
                elif req.get("limitVal"):
                    rows = rows[:int(req["limitVal"])]
                route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": rows, "count": len(rows), "error": None}, ensure_ascii=False))
                return
            data = None if req.get("singleMode") else []
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": data, "count": 0, "error": None}))
            return
        if url == "https://mock-sb.local/rpc":
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"data": [], "error": None}))
            return
        route.abort()

    page.route("**/*", handle_route)
    page.goto(f"{QA_ORIGIN}/hr.html{url_qs}#traffic", wait_until="domcontentloaded")
    page.wait_for_selector("#trafficHealthStrip", timeout=15000)
    page.wait_for_selector("#jevWatchReportCard", state="attached", timeout=15000)
    return context, page, console_errors, page_errors


def test_qa_01_initial_load_and_health_strip(browser):
    """1) #traffic 초기 진입 & 1줄 상태 띠 렌더링."""
    state = _build_dynamic_state()
    th = json.loads(state["app_settings"]["visitor_watch.tracker_health"])
    th["clarity_coverage"] = {"total": 3, "linked": 3}
    state["app_settings"]["visitor_watch.tracker_health"] = json.dumps(th, ensure_ascii=False)
    ba = json.loads(state["app_settings"]["visitor_watch.ban_archive"])
    for b in ba.get("items", []):
        if isinstance(b.get("ad_sync"), dict):
            b["ad_sync"] = {k: ("not_applicable" if v == "not_applicable" else "synced") for k, v in b["ad_sync"].items()}
    state["app_settings"]["visitor_watch.ban_archive"] = json.dumps(ba, ensure_ascii=False)
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        strip = page.locator("#trafficHealthStrip")
        assert strip.is_visible()
        txt = strip.inner_text()
        assert "건강점수 100점" in txt
        assert "측정커버리지 100%" in txt
        assert "🟢 정상" in txt
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_02_health_tab_8_signals_override_drilldown_and_fail_open(browser):
    """2) 🩺 관제 상태 8대 신호등 정상/주의/치명결함 오버라이드 + 2클릭 드릴다운 + Signal #5 fail_open_summary."""
    state = _build_dynamic_state()
    rep = json.loads(state["app_settings"]["visitor_watch.latest_report"])
    rep["sync_health"]["cf_sync"] = {"ok": False, "status": "stale_60m", "stale_60m": True, "age_min": 74}
    rep["fail_open_summary"] = {"total_hits": 3, "today_hits": 3, "days": 7}
    state["app_settings"]["visitor_watch.latest_report"] = json.dumps(rep, ensure_ascii=False)

    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        strip_txt = page.locator("#trafficHealthStrip").inner_text()
        assert "🔴 치명 고장" in strip_txt
        page.locator("#trafficHealthStrip button").click()
        assert page.locator("#trafficHealthPanel").is_visible()
        assert page.locator("#trafficHealthPanel [data-health-card]").count() == 8
        assert "치명 결함 오버라이드 발동" in page.locator("#trafficHealthPanel").inner_text()
        assert "Fail-Open 3건" in page.locator('[data-health-card="cafe24_mkstat"]').inner_text()
        page.locator('[data-health-drill="cf_waf_sync"]').click()
        assert page.locator("#trafficTablesWrap").get_attribute("data-tr-active") == "ban"
        assert c_err == [] and p_err == []
    finally:
        ctx.close()

    state2 = _build_dynamic_state()
    rep2 = json.loads(state2["app_settings"]["visitor_watch.latest_report"])
    rep2["mkstat_status"] = "fetch_error:HTTP Error 500"
    state2["app_settings"]["visitor_watch.latest_report"] = json.dumps(rep2, ensure_ascii=False)
    ctx2, page2, c_err2, p_err2 = _open_qa_page(browser, state2)
    try:
        assert "🔴 치명 고장" in page2.locator("#trafficHealthStrip").inner_text()
        page2.locator("#trafficHealthStrip button").click()
        assert "자체통계 수집 실패" in page2.locator('[data-health-card="cafe24_mkstat"]').inner_text()
        assert c_err2 == [] and p_err2 == []
    finally:
        ctx2.close()


def test_qa_03_05_timeline_chronological_vid_isolation_and_9_ko_events(browser):
    """3) 의심 감시 타임라인(과거→최신순) + 공용 IP 타 vid 격리 & 5) 미번역 9종 한글화(영어 원시코드 0건)."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        page.wait_for_selector(".jw-tl-visit", timeout=10000)
        tl_text = page.locator("#jevWatchSplitDetail .jw-tl-card").inner_text()
        assert "/intruder_only_page" not in tl_text
        visits_loc = page.locator("#jevWatchSplitDetail .jw-tl-visit")
        assert visits_loc.count() == 3
        assert "1회차" in visits_loc.nth(0).inner_text()
        assert "2회차" in visits_loc.nth(1).inner_text()
        assert "3회차" in visits_loc.nth(2).inner_text()
        for ko in ("Ctrl 단축키", "우클릭", "복사 시도", "인쇄 시도", "기기지문 v6 확인", "중계링크 기록", "상담 폼 입력", "상담 신청 제출", "상담 접수 완료"):
            assert ko in tl_text, f"Missing Korean label: {ko}"
        for raw in ("ctrl_shortcut", "contextmenu", "device_fp_v6", "relay_log", "form_input", "lead_submit", "consult_submit", "undefined", "NaN"):
            assert raw not in tl_text, f"Raw token leaked: {raw}"
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_04_tistory_ru_clarity_and_copy_toast(browser):
    """4) 티스토리(ztdrdbe1m8) & homepage_ru Clarity 링크 + 녹화목록 클릭 시 ID 자동 복사 토스트."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        page.locator('tr.jw-row[data-jw-rowkey="ip:221.142.107.80"]').click()
        page.wait_for_timeout(150)
        rec_link = page.locator('#jevWatchSplitDetail a:has-text("📺 Clarity 녹화목록")').first
        assert rec_link.is_visible()
        href = rec_link.get_attribute("href") or ""
        assert "ztdrdbe1m8/impressions" in href
        assert "//impressions" not in href
        page.evaluate("() => { const a = document.querySelector('#jevWatchSplitDetail a[href*=\"ztdrdbe1m8/impressions\"]'); a.removeAttribute('target'); a.addEventListener('click', e => e.preventDefault()); a.click(); }")
        page.wait_for_selector("#jevWatchToast", timeout=5000)
        assert "16x1j64" in page.locator("#jevWatchToast").inner_text()
        assert page.evaluate("() => window.__qaClipboard") == ["16x1j64"]
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_06_timeline_4_states_loading_error_fallback_empty(browser):
    """6) 타임라인 4상태 분리(loading / error / summary fallback / empty)."""
    state = _build_dynamic_state({"fail_vid_timeline": True, "empty_timeline_ips": ["175.209.10.55", "221.142.107.80"]})
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        page.wait_for_selector(".jw-tl-visit", timeout=10000)
        assert "일부 브라우저(vid) 추가 이력 조회 실패" in page.locator("#jevWatchSplitDetail").inner_text()
        page.locator('tr.jw-row[data-jw-rowkey="ip:175.209.10.55"]').click()
        page.wait_for_timeout(150)
        det3 = page.locator("#jevWatchSplitDetail").inner_text()
        assert "요약본" in det3 and "비급여 수가 안내" in det3
        page.locator('tr.jw-row[data-jw-rowkey="ip:221.142.107.80"]').click()
        page.wait_for_timeout(150)
        det2 = page.locator("#jevWatchSplitDetail").inner_text()
        assert "저장된 상세 방문 이벤트 기록이 없습니다" in det2
        loading_html = page.evaluate("""() => jevWatchVisitorTimelineHtml({
            item: { ip: '9.9.9.9', ips: ['9.9.9.9'], sites: ['homepage'] },
            timelineEntry: { status: 'loading', visits: [] }
        })""")
        assert "불러오는 중" in loading_html and "기록이 없습니다" not in loading_html
        err_html = page.evaluate("""() => jevWatchVisitorTimelineHtml({
            item: { ip: '9.9.9.9', ips: ['9.9.9.9'], sites: ['homepage'] },
            timelineEntry: { status: 'error', error: '네트워크 오류', visits: [] }
        })""")
        assert "조회 실패: 네트워크 오류" in err_html
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_07_calendar_race_guard_and_ban_history_drawer(browser):
    """7) 달력 빠른 연타 경합 차단 및 기존 차단 이력 드로어."""
    state = _build_dynamic_state()
    today_dt = datetime.now(timezone.utc).astimezone(KST)
    yesterday_kst = (today_dt - timedelta(days=1)).strftime("%Y-%m-%d")
    yesterday_utc_prefix = (datetime.strptime(yesterday_kst, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
    state["delay_all_visitors_by_date"] = {yesterday_utc_prefix: 0.4}
    ctx, page, c_err, p_err = _open_qa_page(browser, state, url_qs="?tab=traffic&tr_tab=cal")
    try:
        page.evaluate("""() => {
            trafficCalSetQuick('yesterday');
            trafficCalSetQuick('today');
        }""")
        page.wait_for_timeout(700)
        cal_text = page.locator("#trafficCalCard").inner_text()
        assert state["today_kst"] in cal_text
        # Confirm stale yesterday IP 198.51.100.44 did not overwrite today's results
        assert "198.51.100.44" not in page.locator("#trafficCalResultsBody").inner_text()
        row_22 = page.locator('#trafficCalResultsBody tr.jw-cal-row:has-text("211.249.40.22")')
        assert row_22.is_visible()
        row_22.click()
        btn_hist = page.locator('#trafficCalResultsBody button:has-text("기존 차단·진입 기록 보기")')
        assert btn_hist.is_visible()
        btn_hist.click()
        page.wait_for_timeout(200)
        hist_txt = page.locator("#trafficCalResultsBody").inner_text()
        assert "① 차단 원본:" in hist_txt and "211.249.40.23" in hist_txt
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_08_warning_count_parity(browser):
    """8) 경고 건수 일치 (warnRepCnt == warnMatchedCnt, mobile_region_ref_label 제외)."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        rep_txt = page.locator("#jevWatchReportCard").inner_text()
        assert "⚠️ 위험경고 1건" in rep_txt
        page.locator('[data-tr-tab="cal"]').click()
        page.locator('#trafficCalCard button:has-text("오늘")').click()
        page.wait_for_timeout(200)
        cal_txt = page.locator("#trafficCalCard").inner_text()
        assert "⚠️ 위험경고 (1)" in cal_txt
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_09_ban_archive_remove_pending_and_push_hash_kpi(browser):
    """9) BAN 기록부(remove_pending 포함) & push_ep_hash · jevWatchPushKpi 표시."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        kpi = page.locator("#jevWatchPushKpi")
        assert kpi.is_visible()
        assert "1건" in kpi.inner_text()
        page.locator('tr.jw-row[data-jw-rowkey="ip:175.209.10.55"]').click()
        page.wait_for_timeout(150)
        det_txt = page.locator("#jevWatchSplitDetail").inner_text()
        assert "🔔 알림구독" in det_txt
        assert "알림해시 a1b2c3d4" in det_txt
        page.locator('[data-tr-tab="ban"]').click()
        ban_txt = "\n".join(page.locator('[data-tr-sec="ban"]').all_inner_texts())
        assert "211.249.40.23" in ban_txt
        arch_det = page.locator(".ban-arch-card details").first
        if arch_det.count() > 0:
            arch_det.evaluate("d => d.open = true")
            arch_txt = page.locator(".ban-arch-card").inner_text()
            assert "203.244.80.11" in arch_txt
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_10_config_tab_strict_bool_and_worker_heartbeat_cfg(browser):
    """10) 설정 탭 _strict_bool 체크박스 무결성 및 #trafficWorkerHeartbeatCfgCard 노출."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state, url_qs="?tab=traffic&tr_tab=cfg")
    try:
        assert page.locator("#jevWatchAutoBanOn").is_checked() is True
        assert page.locator("#jevWatchReentry2TrackOn").is_checked() is True
        assert page.locator("#jevWatchAbReqSens30").is_checked() is True
        assert page.locator("#jevWatchAbReqSens").is_checked() is False
        assert page.locator("#jevWatchCtrlWarnZoom").is_checked() is True
        assert page.locator("#jevWatchFp4Auto").is_checked() is False
        hb_card = page.locator("#trafficWorkerHeartbeatCfgCard")
        assert hb_card.is_visible()
        assert "*/15 * * * *" in hb_card.inner_text()
        assert "HTTP 200" in hb_card.inner_text()
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


@pytest.mark.parametrize("vp_width", [390, 768, 1280, 1440])
def test_qa_11_responsive_zero_horizontal_overflow_and_1280_autoscroll(browser, vp_width):
    """11) 4가지 뷰포트(390px, 768px, 1280px, 1440px) 가로 넘침 0건 + 1280px 이하 선택 시 자동 스크롤."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state, width=vp_width, height=844)
    try:
        for tab in ("suspect", "health", "ban", "memo", "cal", "cfg"):
            page.locator(f'[data-tr-tab="{tab}"]').click()
            page.wait_for_timeout(120)
            overflow = page.evaluate("() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })")
            assert overflow["sw"] <= overflow["iw"], f"Horizontal overflow at {vp_width}px on tab {tab}: {overflow}"

        page.locator('[data-tr-tab="suspect"]').click()
        page.evaluate("() => { window.__qaScrolls = []; }")
        page.locator('tr.jw-row[data-jw-rowkey="ip:221.142.107.80"] td').first.click()
        page.wait_for_timeout(120)
        scrolls = page.evaluate("() => window.__qaScrolls")
        detail_scrolls = [s for s in scrolls if s.get("id") == "jevWatchSplitDetail"]
        if vp_width <= 1280:
            assert len(detail_scrolls) >= 1, f"Expected scrollIntoView to #jevWatchSplitDetail at {vp_width}px"
        else:
            assert len(detail_scrolls) == 0, f"Unexpected scrollIntoView at desktop {vp_width}px"
        assert c_err == [] and p_err == []
    finally:
        ctx.close()


def test_qa_12_zero_console_errors_and_zero_broken_links(browser):
    """12) 전 탭 순회 시 console.error/pageerror 0건 및 깨진 링크(href='', //impressions) 0건."""
    state = _build_dynamic_state()
    ctx, page, c_err, p_err = _open_qa_page(browser, state)
    try:
        for tab in ("suspect", "health", "ban", "memo", "cal", "cfg"):
            page.locator(f'[data-tr-tab="{tab}"]').click()
            page.wait_for_timeout(120)
            bad_links = page.evaluate("""() => {
                const bad = [];
                document.querySelectorAll('#trafficTablesWrap a, #trafficHealthStrip a, .tr-card a').forEach(a => {
                    const href = a.getAttribute('href') || '';
                    if (!href.trim() || href.includes('//impressions') || href.startsWith('javascript:')) {
                        bad.push(href);
                    }
                });
                return bad;
            }""")
            assert bad_links == [], f"Broken links on tab {tab}: {bad_links}"
        assert c_err == [], f"Console errors: {c_err}"
        assert p_err == [], f"Page errors: {p_err}"
    finally:
        ctx.close()
