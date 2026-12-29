# KPSS 2026-3 SB Tercih Rehberi (Tablo 3 - Lisans)

Sağlık Bakanlığı KPSS 2026-3 Tablo 3 (Lisans) sözleşmeli personel pozisyonları için etkileşimli filtreleme, geçmiş taban puan takibi, favoriler, 30 tercih listesi ve Excel/PDF çıktı aracı.

## Özellikler
- **3.252 kadro / 16.857 kontenjan** tam filtrelenebilir tablo (`data/positions.json`)
- **Görsel dağılım grafikleri** (Meslek, İl ve Nitelik koduna göre tıklanabilir filtreleme)
- **Hazır geçmiş puan verisi:** İstanbul `4605` (Hemşire) kapsamındaki **46 hastane** için 6 dönemlik (`2025/5`, `2025/4`, `2024/5`, `2023/5`, `2022/11`, `2022/5`) taban puanları (`data/user_data.json`)
- **Esnek puan kutucukları:** Her pozisyona özel yıl/dönem puanı ve not ekleme
- **Favoriler & 30 Tercih Listesi:** Sürükle-bırak ve sıra numarasıyla sıralama
- **Excel (`.xlsx`) ve PDF / Yazdır** çıktısı (hem yerel sunucuda hem GitHub Pages / tablette doğrudan tarayıcıda çalışır)

## GitHub Pages Üzerinden Yayınlama (Tablet / Telefon Erişimi)
1. Bu klasörü GitHub'da yeni bir depoya (`repo`) gönderin (`git push`).
2. GitHub'da **Settings → Pages → Source** bölümünden **Deploy from a branch** → **`main` / `(root)`** seçip kaydedin.
3. Oluşan `https://<kullanici-adi>.github.io/<repo-adi>/` adresini tabletinizden, telefonunuzdan veya bilgisayarınızdan açabilirsiniz.

## Yerel Bilgisayarda Çalıştırma
```bash
python server.py --port 8765 --open
```
veya Windows'ta `start_rehber.bat` dosyasına çift tıklayın.
