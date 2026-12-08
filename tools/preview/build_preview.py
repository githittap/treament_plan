"""Build a network-isolated employee hub preview with fictional data."""

import argparse
from html import escape
import re
from pathlib import Path


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
UUID = re.compile(r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b", re.I)
EMAIL = re.compile(r"\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b", re.I)
PHONE = re.compile(r"(?<!\w)0(?:10|2|[3-6]\d)[ -]?\d{3,4}[ -]?\d{4}(?!\w)")
KEY = re.compile(r"\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|sb_(?:secret|publishable)_[\w-]+)\b")
SEAL = re.compile(r"data:image/[^;,'\"\s]+;base64,[\w+/=]+")
EMPLOYEE_ALIAS = re.compile(r"Bakirova|정용태", re.I)
SUPABASE = re.compile(r"\b[\w.-]+\.supabase\.(?:co|com|in)\b", re.I)
EXTERNAL = re.compile(r'https?://[^\s\'"`<>()\\]+')
CSP = (
    '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; '
    "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    "connect-src 'none'; img-src 'self' data: blob:; frame-src 'self' blob:; "
    "object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'\">"
)
FAVICON = (
    '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22'
    'http://www.w3.org/2000/svg%22 viewBox=%220 0 1 1%22/%3E">'
)
BLANK_IMAGE = 'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E'


def employee_pattern():
    sql = (ROOT / 'db' / 'employee_job_groups.sql').read_text(encoding='utf-8')
    names = set()
    for block in re.findall(r"\bname\s+NOT\s+IN\s*\((.*?)\)", sql, re.I | re.S):
        names.update(re.findall(r"'((?:[^']|'')*)'", block))
    confirmed = re.search(r"SELECT \* FROM \(VALUES(.*?)\) AS confirmed\(name, job_group\)", sql, re.I | re.S)
    if confirmed:
        names.update(re.findall(r"\(\s*'((?:[^']|'')*)'\s*,", confirmed[1]))
    if len(names) < 10:
        raise ValueError("employee identifier inventory could not be read")
    return re.compile('|'.join([EMPLOYEE_ALIAS.pattern, *(re.escape(name.replace("''", "'")) for name in sorted(names))]), re.I)


def sanitize(text):
    text = re.sub(r'<script\b[^>]*\bsrc=["\']https?://[^>]*>\s*</script>', '', text)
    text = re.sub(r'<link\b[^>]*\brel=["\'](?:manifest|apple-touch-icon)["\'][^>]*>', '', text)
    text = re.sub(r"<script>[^\n]*serviceWorker\.register\([^\n]*</script>", "", text)
    text = re.sub(r"\bconst (SB_URL|SB_KEY)\s*=\s*['\"][^\n]+", r"const \1 = '';", text)
    text = re.sub(r"\bconst CLINIC_SEAL\s*=\s*['\"][^\n]+", "const CLINIC_SEAL='data:image/svg+xml,%3Csvg/%3E';", text)
    text = EXTERNAL.sub(lambda m: m[0] if m[0].startswith("http://www.w3.org/") else "about:blank", text)
    text = UUID.sub('preview-removed-id', text)
    return EMPLOYEE_ALIAS.sub('시험 사용자', text)


def audit(text, name, employee):
    for label, pattern in (
        ('account UUID', UUID), ('email', EMAIL), ('phone', PHONE),
        ('employee name', employee), ('Supabase URL', SUPABASE),
        ('credential', KEY), ('embedded seal', SEAL)
    ):
        if pattern.search(text):
            raise ValueError(f"{name}: {label} found in preview")


def build(out, shell_off=False, hosted=False):
    employee = employee_pattern()
    html = sanitize((ROOT / 'hr.html').read_text(encoding='utf-8'))
    html = re.sub(r'<script src="hub-activity\.js[^"]*"></script>', '', html)
    dependencies = re.findall(r'<script src="([\w-]+\.js)(?:\?[^"]*)?"', html)
    output = {name: sanitize((ROOT / name).read_text(encoding='utf-8')) for name in dependencies}
    # The original help screenshots can include account details.
    output['hub-texts.js'] = re.sub(r'help-img/[a-z0-9.-]+', '', output['hub-texts.js'])
    output['hr.html'] = html.replace(
        '<head>', '<head>' + CSP + FAVICON +
        '<script src="sample-data.js"></script><script src="mock-supabase.js"></script>', 1
    )
    for name in ('치료계획.html', 'ortho.html'):
        output[name] = sanitize((ROOT / name).read_text(encoding='utf-8')).replace(
            '<head>', '<head>' + CSP + FAVICON + '<script src="mock-supabase.js"></script>', 1
        )
        if name == 'ortho.html':
            output[name] = output[name].replace(
                '<script src="mock-supabase.js">', '<script src="sample-data.js"></script><script src="mock-supabase.js">', 1
            )
    tool = output['치료계획.html']
    marker = "<!-- 왼쪽 하단: 치과 소식 미리보기 (카테고리별 2건) -->"
    start = tool.index('<script>', tool.index(marker))
    end = tool.index('</script>', start) + len('</script>')
    output['치료계획.html'] = (tool[:start] + tool[end:]).replace('src="preview.png"', f'src="{BLANK_IMAGE}"')
    tools = html[html.index('const TOOL_CARDS=['):html.index('let TOOLS_OPEN=')]
    for name, title in re.findall(r"file:'([^'/\\]+\.html)',title:'([^']+)'", tools):
        output.setdefault(name, (
            '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
            CSP + FAVICON + f'<title>{escape(title)}</title></head><body>' +
            f'<h1>{escape(title)}</h1><p>시험판 — 가짜 자료</p></body></html>'
        ))
    for name in ('sample-data.js', 'mock-supabase.js'):
        output[name] = (HERE / name).read_text(encoding='utf-8')
    if (ROOT / 'hub-shell.css').is_file():
        output['hub-shell.css'] = (ROOT / 'hub-shell.css').read_text(encoding='utf-8')
    if shell_off and 'hub-shell.js' in output:
        output['hub-shell.js'] = output['hub-shell.js'].replace(
            'const HUB_SHELL_ON=true;', 'const HUB_SHELL_ON=false;', 1
        )
    if hosted:
        # 게시 서버가 자체 보안 규칙을 걸므로 넣어 둔 CSP 를 빼고, 첫 화면(index.html)을 허브로 둔다.
        output = {name: content.replace(CSP, '') for name, content in output.items()}
        output['index.html'] = output['hr.html']
    # Audit before writing and audit the actual files on disk after the build.
    for name, content in output.items():
        audit(content, name, employee)
    out.mkdir(parents=True, exist_ok=True)
    for entry in out.iterdir():
        if entry.is_symlink() or entry.is_junction():
            raise ValueError(f"linked output entry: {entry.name}")
        if entry.name not in output and not (entry.name == 'shots' and entry.is_dir()):
            raise ValueError(f"unexpected existing output: {entry.name}")
    for extra in (out / 'shots').rglob('*'):
        if extra.is_symlink() or (extra.is_file() and extra.suffix.lower() not in ('.png', '.jpg')):
            raise ValueError(f"unexpected file in shots: {extra.name}")
    for name, content in output.items():
        (out / name).write_text(content, encoding='utf-8')
    for name in output:
        audit((out / name).read_text(encoding='utf-8'), name, employee)
    return len(output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--shell-off', action='store_true', help='use the original layout')
    parser.add_argument('--hosted', action='store_true', help='build for a hosted private preview page')
    args = parser.parse_args()
    out = args.out.resolve()
    if out == ROOT or ROOT in out.parents or out in ROOT.parents:
        parser.error('--out must be a separate directory outside the source tree')
    print(f'{build(out, args.shell_off, args.hosted)} preview files written to {out}')
