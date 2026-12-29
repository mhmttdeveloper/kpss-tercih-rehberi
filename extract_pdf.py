import json
import os
import re
import pdfplumber

PDF_PATH = "tablo-3-9q439x-29124654.pdf"
OUT_DIR = "data"
OUT_PATH = os.path.join(OUT_DIR, "positions.json")


def clean_text(val):
    if val is None:
        return ""
    # Replace newlines and multiple spaces with single space
    return re.sub(r"\s+", " ", str(val)).strip()


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    positions = []
    anomalies = []
    max_cols = 0

    with pdfplumber.open(PDF_PATH) as pdf:
        total_pages = len(pdf.pages)
        print(f"PDF opened: {total_pages} pages")

        for page_idx, page in enumerate(pdf.pages):
            page_num = page_idx + 1
            tables = page.extract_tables()
            if not tables:
                anomalies.append(f"Page {page_num}: No tables found")
                continue
            if len(tables) > 1:
                anomalies.append(f"Page {page_num}: Found {len(tables)} tables")

            for t in tables:
                for row_idx, row in enumerate(t):
                    max_cols = max(max_cols, len(row))
                    c0 = clean_text(row[0]) if len(row) > 0 else ""
                    c1 = clean_text(row[1]) if len(row) > 1 else ""

                    # Skip header rows
                    if c0 == "" or c0 == "ÖSYM KODU" or "ARANAN NİTELİKLER" in " ".join(clean_text(x) for x in row):
                        continue

                    # Verify OSYM KODU is numeric (9 digits typically)
                    if not re.match(r"^\d{6,12}$", c0):
                        anomalies.append(f"Page {page_num} row {row_idx}: Unexpected OSYM KODU '{c0}' -> {row}")
                        continue

                    if len(row) < 10:
                        anomalies.append(f"Page {page_num} row {row_idx}: Only {len(row)} columns -> {row}")
                        # Pad to 10
                        row = list(row) + [None] * (10 - len(row))

                    kurum = clean_text(row[2])
                    unvan = clean_text(row[3])
                    il = clean_text(row[4])
                    teskilat = clean_text(row[5])
                    poz_sayisi_str = clean_text(row[6])
                    nit1 = clean_text(row[7])
                    nit2 = clean_text(row[8])
                    aciklama = clean_text(row[9])

                    try:
                        poz_sayisi = int(poz_sayisi_str)
                    except ValueError:
                        anomalies.append(f"Page {page_num} OSYM {c0}: Non-int pozisyon sayisi '{poz_sayisi_str}'")
                        poz_sayisi = 0

                    nitelikler = [n for n in [nit1, nit2] if n]
                    # Check if there are extra columns > 10 with data
                    for extra_idx in range(10, len(row)):
                        extra_val = clean_text(row[extra_idx])
                        if extra_val:
                            anomalies.append(f"Page {page_num} OSYM {c0}: Extra col {extra_idx} = '{extra_val}'")

                    positions.append({
                        "osym_kodu": c0,
                        "sb_kodu": c1,
                        "kurum_adi": kurum,
                        "pozisyon_unvani": unvan,
                        "il_adi": il,
                        "teskilat": teskilat,
                        "pozisyon_sayisi": poz_sayisi,
                        "nitelik_1": nit1,
                        "nitelik_2": nit2,
                        "nitelikler": nitelikler,
                        "aciklamalar": aciklama,
                        "sayfa": page_num,
                    })

    # Check duplicates
    osym_codes = [p["osym_kodu"] for p in positions]
    unique_codes = set(osym_codes)
    total_quota = sum(p["pozisyon_sayisi"] for p in positions)
    unvanlar = sorted(set(p["pozisyon_unvani"] for p in positions))
    iller = sorted(set(p["il_adi"] for p in positions))
    teskilatlar = sorted(set(p["teskilat"] for p in positions))
    nitelikler = sorted(set(n for p in positions for n in p["nitelikler"]))

    print(f"Extracted positions: {len(positions)}")
    print(f"Unique OSYM codes: {len(unique_codes)}")
    print(f"Total quota (pozisyon sayisi): {total_quota}")
    print(f"Max cols seen: {max_cols}")
    print(f"Unique iller ({len(iller)}): {iller[:10]} ...")
    print(f"Unique unvanlar ({len(unvanlar)}): {unvanlar}")
    print(f"Unique teskilatlar: {teskilatlar}")
    print(f"Unique nitelikler ({len(nitelikler)}): {nitelikler}")
    print(f"Anomalies ({len(anomalies)}):")
    for a in anomalies[:20]:
        print("  -", a)

    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(positions, f, ensure_ascii=False, indent=2)
    print(f"Saved to {OUT_PATH}")


if __name__ == "__main__":
    main()
