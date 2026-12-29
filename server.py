import datetime
import html
import io
import json
import mimetypes
import os
import re
import subprocess
import tempfile
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "data")
STATIC_DIR = os.path.join(BASE_DIR, "static")
POSITIONS_FILE = os.path.join(DATA_DIR, "positions.json")
USER_DATA_FILE = os.path.join(DATA_DIR, "user_data.json")

DEFAULT_PRESET_LABELS = [
    "2025",
    "2024",
    "2023",
    "2022",
    "2021",
    "2025/4",
    "2024/5",
    "2024/3",
]

DATA_LOCK = threading.Lock()
POSITIONS = []
POSITIONS_BY_OSYM = {}
METADATA = {}


def turkish_lower(text):
    if not text:
        return ""
    return text.replace("İ", "i").replace("I", "ı").lower()


def load_positions():
    global POSITIONS, POSITIONS_BY_OSYM, METADATA
    with open(POSITIONS_FILE, "r", encoding="utf-8") as f:
        POSITIONS = json.load(f)
    POSITIONS_BY_OSYM = {p["osym_kodu"]: p for p in POSITIONS}

    iller = sorted(set(p["il_adi"] for p in POSITIONS), key=turkish_lower)
    unvanlar = sorted(set(p["pozisyon_unvani"] for p in POSITIONS), key=turkish_lower)
    teskilatlar = sorted(set(p["teskilat"] for p in POSITIONS), key=turkish_lower)
    nitelikler = sorted(set(n for p in POSITIONS for n in p["nitelikler"]))

    METADATA = {
        "total_positions": len(POSITIONS),
        "total_quota": sum(p["pozisyon_sayisi"] for p in POSITIONS),
        "iller": iller,
        "unvanlar": unvanlar,
        "teskilatlar": teskilatlar,
        "nitelikler": nitelikler,
        "source_title": "KPSS 2026-3 SB - Tablo 3 (Lisans Sözleşmeli Personel Pozisyonları)",
    }


def default_user_data():
    return {
        "favorites": [],
        "preferences": [],
        "scores": {},
        "position_notes": {},
        "preset_labels": list(DEFAULT_PRESET_LABELS),
        "updated_at": datetime.datetime.now().isoformat(timespec="seconds"),
    }


def load_user_data():
    with DATA_LOCK:
        if not os.path.exists(USER_DATA_FILE):
            data = default_user_data()
            save_user_data_unlocked(data)
            return data
        try:
            with open(USER_DATA_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (json.JSONDecodeError, OSError):
            data = default_user_data()

        # Ensure required keys exist
        defaults = default_user_data()
        for k, v in defaults.items():
            if k not in data:
                data[k] = v
        return data


def save_user_data_unlocked(data):
    os.makedirs(DATA_DIR, exist_ok=True)
    data["updated_at"] = datetime.datetime.now().isoformat(timespec="seconds")
    # Deduplicate and cap preferences at 30
    seen_pref = set()
    clean_prefs = []
    for code in data.get("preferences", []):
        if code in POSITIONS_BY_OSYM and code not in seen_pref:
            seen_pref.add(code)
            clean_prefs.append(code)
        if len(clean_prefs) >= 30:
            break
    data["preferences"] = clean_prefs

    seen_fav = set()
    clean_favs = []
    for code in data.get("favorites", []):
        if code in POSITIONS_BY_OSYM and code not in seen_fav:
            seen_fav.add(code)
            clean_favs.append(code)
    data["favorites"] = clean_favs

    tmp_path = USER_DATA_FILE + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, USER_DATA_FILE)
    return data


def save_user_data(data):
    with DATA_LOCK:
        return save_user_data_unlocked(data)


def find_browser_executable():
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for path in candidates:
        if os.path.exists(path):
            return path
    return None


def prepare_export_rows(scope, osym_codes, user_data):
    favorites_set = set(user_data.get("favorites", []))
    pref_rank = {code: idx + 1 for idx, code in enumerate(user_data.get("preferences", []))}
    scores_map = user_data.get("scores", {})
    notes_map = user_data.get("position_notes", {})

    if scope == "preferences":
        target_codes = user_data.get("preferences", [])
    elif scope == "favorites":
        target_codes = user_data.get("favorites", [])
    else:
        target_codes = osym_codes or []

    rows = []
    score_labels_ordered = []
    seen_labels = set()

    for code in target_codes:
        pos = POSITIONS_BY_OSYM.get(code)
        if not pos:
            continue
        pos_scores = scores_map.get(code, [])
        score_dict = {}
        for entry in pos_scores:
            lbl = str(entry.get("label", "")).strip()
            if not lbl:
                continue
            val = str(entry.get("score", "")).strip()
            note = str(entry.get("note", "")).strip()
            display = val if not note else f"{val} ({note})"
            if lbl in score_dict and score_dict[lbl]:
                score_dict[lbl] = f"{score_dict[lbl]} | {display}"
            else:
                score_dict[lbl] = display
            if lbl not in seen_labels:
                seen_labels.add(lbl)
                score_labels_ordered.append(lbl)

        rows.append({
            "rank": pref_rank.get(code),
            "is_fav": code in favorites_set,
            "pos": pos,
            "score_dict": score_dict,
            "scores_list": pos_scores,
            "personal_note": notes_map.get(code, ""),
        })

    # Sort score labels nicely (newest years first if numeric-like)
    def label_sort_key(lbl):
        m = re.match(r"^(\d{4})(?:[/.-](\d+))?", lbl)
        if m:
            yr = int(m.group(1))
            sub = int(m.group(2)) if m.group(2) else 99
            return (0, -yr, -sub, lbl)
        return (1, 0, 0, lbl)

    score_labels_ordered.sort(key=label_sort_key)
    return rows, score_labels_ordered


def build_excel_bytes(scope, osym_codes, title, filter_summary, user_data):
    rows, score_labels = prepare_export_rows(scope, osym_codes, user_data)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Tercih Listesi" if scope == "preferences" else ("Favoriler" if scope == "favorites" else "Kadrolar")

    # Styles
    header_fill = PatternFill("solid", fgColor="0F4C81")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
    sub_font = Font(name="Calibri", size=10, italic=True, color="475569")
    title_font = Font(name="Calibri", size=14, bold=True, color="0F172A")
    score_header_fill = PatternFill("solid", fgColor="1E6B52")
    zebra_fill = PatternFill("solid", fgColor="F8FAFC")
    white_fill = PatternFill("solid", fgColor="FFFFFF")
    thin_side = Side(style="thin", color="CBD5E1")
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    # Title banner rows
    ws.cell(row=1, column=1, value=title or "KPSS 2026-3 SB Tercih Rehberi Çıktısı").font = title_font
    now_str = datetime.datetime.now().strftime("%d.%m.%Y %H:%M")
    total_quota = sum(r["pos"]["pozisyon_sayisi"] for r in rows)
    meta_line = f"Oluşturulma: {now_str} | Kayıt Sayısı: {len(rows)} | Toplam Kontenjan: {total_quota}"
    if filter_summary:
        meta_line += f" | Filtre: {filter_summary}"
    ws.cell(row=2, column=1, value=meta_line).font = sub_font

    headers = []
    if scope == "preferences":
        headers.append(("Tercih Sırası", False))
    headers.extend([
        ("Favori", False),
        ("ÖSYM Kodu", False),
        ("SB Kodu", False),
        ("İl Adı", False),
        ("Pozisyon Ünvanı", False),
        ("Kurum Adı", False),
        ("Teşkilat", False),
        ("Kontenjan", False),
        ("Nitelik 1", False),
        ("Nitelik 2", False),
    ])
    for lbl in score_labels:
        headers.append((f"Puan: {lbl}", True))
    headers.append(("Kişisel Not", False))
    headers.append(("Kılavuz Açıklaması", False))

    header_row_idx = 4
    for col_idx, (h_text, is_score) in enumerate(headers, start=1):
        cell = ws.cell(row=header_row_idx, column=col_idx, value=h_text)
        cell.fill = score_header_fill if is_score else header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = cell_border
    ws.row_dimensions[header_row_idx].height = 28

    for idx, r in enumerate(rows, start=1):
        row_num = header_row_idx + idx
        pos = r["pos"]
        vals = []
        if scope == "preferences":
            vals.append(r["rank"] or idx)
        vals.extend([
            "★" if r["is_fav"] else "",
            pos["osym_kodu"],
            pos["sb_kodu"],
            pos["il_adi"],
            pos["pozisyon_unvani"],
            pos["kurum_adi"],
            pos["teskilat"],
            pos["pozisyon_sayisi"],
            pos["nitelik_1"],
            pos["nitelik_2"],
        ])
        for lbl in score_labels:
            vals.append(r["score_dict"].get(lbl, ""))
        vals.append(r["personal_note"])
        vals.append(pos["aciklamalar"])

        fill = zebra_fill if idx % 2 == 0 else white_fill
        for col_idx, val in enumerate(vals, start=1):
            c = ws.cell(row=row_num, column=col_idx, value=val)
            c.fill = fill
            c.border = cell_border
            c.font = Font(name="Calibri", size=10, color="0F172A")
            h_name = headers[col_idx - 1][0]
            if h_name in ("Tercih Sırası", "Favori", "ÖSYM Kodu", "SB Kodu", "Teşkilat", "Kontenjan", "Nitelik 1", "Nitelik 2") or h_name.startswith("Puan: "):
                c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            else:
                c.alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)

    # Column widths
    width_map = {
        "Tercih Sırası": 13,
        "Favori": 8,
        "ÖSYM Kodu": 14,
        "SB Kodu": 11,
        "İl Adı": 16,
        "Pozisyon Ünvanı": 24,
        "Kurum Adı": 42,
        "Teşkilat": 10,
        "Kontenjan": 11,
        "Nitelik 1": 10,
        "Nitelik 2": 10,
        "Kişisel Not": 28,
        "Kılavuz Açıklaması": 48,
    }
    for col_idx, (h_text, _) in enumerate(headers, start=1):
        col_letter = get_column_letter(col_idx)
        ws.column_dimensions[col_letter].width = width_map.get(h_text, 16)

    ws.freeze_panes = f"A{header_row_idx + 1}"
    last_col_letter = get_column_letter(len(headers))
    ws.auto_filter.ref = f"A{header_row_idx}:{last_col_letter}{header_row_idx + len(rows)}"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def build_pdf_html(scope, osym_codes, title, filter_summary, user_data):
    rows, score_labels = prepare_export_rows(scope, osym_codes, user_data)
    now_str = datetime.datetime.now().strftime("%d.%m.%Y %H:%M")
    total_quota = sum(r["pos"]["pozisyon_sayisi"] for r in rows)
    safe_title = html.escape(title or "KPSS 2026-3 SB Tercih Rehberi")
    safe_filter = html.escape(filter_summary or "Tümü")

    body_rows = []
    for idx, r in enumerate(rows, start=1):
        pos = r["pos"]
        scores_html = ""
        if r["scores_list"]:
            badges = []
            for s in r["scores_list"]:
                lbl = html.escape(str(s.get("label", "")))
                sc = html.escape(str(s.get("score", "")))
                nt = html.escape(str(s.get("note", "")))
                extra = f" <small>({nt})</small>" if nt else ""
                badges.append(f'<span class="badge"><b>{lbl}:</b> {sc}{extra}</span>')
            scores_html = " ".join(badges)
        else:
            scores_html = '<span class="muted">—</span>'

        personal_note = html.escape(r["personal_note"]) if r["personal_note"] else ""
        note_block = f'<div class="pnote">Not: {personal_note}</div>' if personal_note else ""
        aciklama = html.escape(pos["aciklamalar"])
        if len(aciklama) > 220:
            aciklama = aciklama[:217] + "..."

        rank_cell = f'<td class="c bold">{r["rank"] or idx}</td>' if scope == "preferences" else f'<td class="c">{idx}</td>'
        fav_mark = "★" if r["is_fav"] else ""
        nitelik_str = ", ".join(pos["nitelikler"])

        body_rows.append(f"""
        <tr>
            {rank_cell}
            <td class="c fav">{fav_mark}</td>
            <td class="c mono">{html.escape(pos["osym_kodu"])}</td>
            <td class="c mono">{html.escape(pos["sb_kodu"])}</td>
            <td>{html.escape(pos["il_adi"])}</td>
            <td><b>{html.escape(pos["pozisyon_unvani"])}</b></td>
            <td>{html.escape(pos["kurum_adi"])}</td>
            <td class="c bold">{pos["pozisyon_sayisi"]}</td>
            <td class="c mono">{html.escape(nitelik_str)}</td>
            <td>{scores_html}{note_block}</td>
            <td class="desc">{aciklama}</td>
        </tr>
        """)

    rank_header = "<th>Tercih #</th>" if scope == "preferences" else "<th>#</th>"

    return f"""<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<title>{safe_title}</title>
<style>
  @page {{
    size: A4 landscape;
    margin: 10mm 9mm;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: "Segoe UI", Arial, sans-serif;
    color: #0f172a;
    margin: 0;
    font-size: 9pt;
    line-height: 1.35;
  }}
  .header {{
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-bottom: 2px solid #0f4c81;
    padding-bottom: 6px;
    margin-bottom: 10px;
  }}
  h1 {{
    margin: 0;
    font-size: 14pt;
    color: #0f4c81;
  }}
  .meta {{
    font-size: 8.5pt;
    color: #475569;
    margin-top: 3px;
  }}
  .stats {{
    font-size: 9pt;
    font-weight: 600;
    color: #0f172a;
    text-align: right;
  }}
  table {{
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
  }}
  thead {{ display: table-header-group; }}
  tr {{ page-break-inside: avoid; }}
  th {{
    background: #0f4c81;
    color: #ffffff;
    font-weight: 600;
    font-size: 8pt;
    padding: 5px 4px;
    border: 1px solid #0c3d68;
    text-align: left;
  }}
  td {{
    padding: 4px 5px;
    border: 1px solid #cbd5e1;
    vertical-align: top;
    font-size: 8pt;
    word-wrap: break-word;
  }}
  tbody tr:nth-child(even) {{
    background: #f8fafc;
  }}
  .c {{ text-align: center; }}
  .bold {{ font-weight: 700; }}
  .mono {{ font-family: Consolas, monospace; font-size: 7.8pt; }}
  .fav {{ color: #d97706; font-size: 10pt; }}
  .muted {{ color: #94a3b8; }}
  .badge {{
    display: inline-block;
    background: #ecfdf5;
    border: 1px solid #a7f3d0;
    color: #065f46;
    border-radius: 4px;
    padding: 1px 4px;
    margin: 1px 2px 1px 0;
    font-size: 7.5pt;
  }}
  .pnote {{
    margin-top: 2px;
    color: #1e40af;
    font-style: italic;
    font-size: 7.5pt;
  }}
  .desc {{
    font-size: 7.2pt;
    color: #475569;
  }}
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>{safe_title}</h1>
      <div class="meta">Tarih: {now_str} &bull; Filtre / Kapsam: {safe_filter}</div>
    </div>
    <div class="stats">
      Kadro Sayısı: {len(rows)} &nbsp;|&nbsp; Toplam Kontenjan: {total_quota}
    </div>
  </div>
  <table>
    <colgroup>
      <col style="width: 4%">
      <col style="width: 3%">
      <col style="width: 8%">
      <col style="width: 6%">
      <col style="width: 9%">
      <col style="width: 11%">
      <col style="width: 22%">
      <col style="width: 5%">
      <col style="width: 7%">
      <col style="width: 13%">
      <col style="width: 12%">
    </colgroup>
    <thead>
      <tr>
        {rank_header}
        <th class="c">Fav</th>
        <th class="c">ÖSYM Kodu</th>
        <th class="c">SB Kodu</th>
        <th>İl</th>
        <th>Ünvan</th>
        <th>Kurum Adı</th>
        <th class="c">Kont.</th>
        <th class="c">Nitelik</th>
        <th>Geçmiş Puanlar &amp; Not</th>
        <th>Açıklama</th>
      </tr>
    </thead>
    <tbody>
      {"".join(body_rows)}
    </tbody>
  </table>
</body>
</html>"""


def render_pdf_bytes(html_str):
    browser = find_browser_executable()
    if not browser:
        return None, "PDF oluşturucu (Edge/Chrome) bulunamadı."

    with tempfile.TemporaryDirectory() as tmpdir:
        html_path = os.path.join(tmpdir, "report.html")
        pdf_path = os.path.join(tmpdir, "report.pdf")
        with open(html_path, "w", encoding="utf-8") as f:
            f.write(html_str)

        file_url = "file:///" + html_path.replace("\\", "/")
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--no-pdf-header-footer",
            f"--print-to-pdf={pdf_path}",
            file_url,
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
            if os.path.exists(pdf_path) and os.path.getsize(pdf_path) > 0:
                with open(pdf_path, "rb") as f:
                    return f.read(), None
            return None, f"PDF oluşturulamadı: {proc.stderr or proc.stdout}"
        except Exception as exc:
            return None, str(exc)


class RehberHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Quiet clean logs
        pass

    def send_json(self, payload, status=HTTPStatus.OK):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def send_bytes(self, raw, content_type, filename=None, status=HTTPStatus.OK):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/positions":
            self.send_json({
                "metadata": METADATA,
                "positions": POSITIONS,
            })
            return

        if path == "/api/user-data":
            self.send_json(load_user_data())
            return

        if path == "/" or path == "/index.html":
            self.serve_file(os.path.join(BASE_DIR, "index.html"))
            return

        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            self.serve_from_dir(STATIC_DIR, rel)
            return

        if path.startswith("/data/"):
            rel = path[len("/data/"):]
            self.serve_from_dir(DATA_DIR, rel)
            return

        self.send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/user-data":
            try:
                body = self.read_json_body()
                saved = save_user_data(body)
                self.send_json({"ok": True, "data": saved})
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/export/excel":
            try:
                body = self.read_json_body()
                scope = body.get("scope", "filtered")
                osym_codes = body.get("osym_codes", [])
                title = body.get("title", "KPSS 2026-3 SB Tercih Rehberi")
                filter_summary = body.get("filter_summary", "")
                user_data = load_user_data()
                xlsx_bytes = build_excel_bytes(scope, osym_codes, title, filter_summary, user_data)
                stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M")
                fname = f"kpss_2026_3_{scope}_{stamp}.xlsx"
                self.send_bytes(
                    xlsx_bytes,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    filename=fname,
                )
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/export/pdf":
            try:
                body = self.read_json_body()
                scope = body.get("scope", "filtered")
                osym_codes = body.get("osym_codes", [])
                title = body.get("title", "KPSS 2026-3 SB Tercih Rehberi")
                filter_summary = body.get("filter_summary", "")
                user_data = load_user_data()
                html_str = build_pdf_html(scope, osym_codes, title, filter_summary, user_data)
                pdf_bytes, err = render_pdf_bytes(html_str)
                if err:
                    self.send_json({"ok": False, "error": err}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
                    return
                stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M")
                fname = f"kpss_2026_3_{scope}_{stamp}.pdf"
                self.send_bytes(pdf_bytes, "application/pdf", filename=fname)
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path == "/api/export/print-html":
            try:
                body = self.read_json_body()
                scope = body.get("scope", "filtered")
                osym_codes = body.get("osym_codes", [])
                title = body.get("title", "KPSS 2026-3 SB Tercih Rehberi")
                filter_summary = body.get("filter_summary", "")
                user_data = load_user_data()
                html_str = build_pdf_html(scope, osym_codes, title, filter_summary, user_data)
                self.send_bytes(html_str.encode("utf-8"), "text/html; charset=utf-8")
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        self.send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)

    def serve_from_dir(self, root_dir, rel_path):
        safe_rel = os.path.normpath(rel_path).lstrip("\\/")
        if safe_rel.startswith(".."):
            self.send_json({"error": "Forbidden"}, status=HTTPStatus.FORBIDDEN)
            return
        full_path = os.path.join(root_dir, safe_rel)
        self.serve_file(full_path)

    def serve_file(self, full_path):
        if not os.path.isfile(full_path):
            self.send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)
            return
        ctype, _ = mimetypes.guess_type(full_path)
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        with open(full_path, "rb") as f:
            raw = f.read()
        self.send_bytes(raw, ctype)


def run_server(port=8765, open_browser=False):
    load_positions()
    load_user_data()
    server = ThreadingHTTPServer(("127.0.0.1", port), RehberHandler)
    url = f"http://127.0.0.1:{port}"
    print(f"KPSS 2026-3 Tercih Rehberi sunucusu baslatildi: {url}")
    print(f"Yuklenen kadro sayisi: {len(POSITIONS)} (Toplam kontenjan: {METADATA['total_quota']})")
    if open_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSunucu durduruluyor...")
        server.server_close()


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="KPSS 2026-3 SB Tercih Rehberi Sunucusu")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--open", action="store_true", help="Tarayiciyi otomatik ac")
    args = parser.parse_args()
    run_server(port=args.port, open_browser=args.open)
