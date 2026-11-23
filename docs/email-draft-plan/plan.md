# Plan: Draft Email untuk Output N+ Final

**Tanggal**: 2026-11-02  
**Sumber kebutuhan**: Permintaan fitur pengguna dalam percakapan  
**Status**: Implementasi memakai otorisasi native Apps Script; setiap user harus memberi izin Gmail dan akses ke sumber data

## Ringkasan

Tambahkan tindakan **Buat Draft Email** untuk project dengan data yang tersedia, tanpa mewajibkan status final. Tindakan ini menghasilkan empat file Excel terpisah—Nasional High, Nasional Middle, Nasional Low, dan Titip—dengan isi N+ Final sesuai periode setting project, membuat draft Gmail tanpa penerima, lalu membuka draft tersebut di tab baru. Subject dan isi email menggunakan template promosi yang dapat diedit dari dashboard dan disimpan untuk penggunaan berikutnya.

Aplikasi menggunakan Google Apps Script Web App dengan `executeAs: USER_ACCESSING` dan `access: ANYONE` (user Google yang login). Draft dibuat oleh `GmailApp.createDraft()` dalam mailbox user yang mengakses, menggunakan izin OAuth Apps Script; tidak memerlukan OAuth Client ID, Gmail API terpisah, atau project Google Cloud. Karena backend kini berjalan sebagai user tersebut, setiap user harus diberi akses yang memadai ke database, master spreadsheet, file, dan folder Drive yang digunakan dashboard.

## Kebutuhan

- **REQ-001**: User dapat membuat draft untuk project apa pun yang memiliki data dan telah menyelesaikan Consolidation; status finalisasi tidak diwajibkan.
- **REQ-002**: Draft menyertakan empat Excel terpisah untuk Nasional High, Nasional Middle, Nasional Low, dan Titip. Nilai yang diekspor harus N+ Final dan mengikuti periode setting project.
- **REQ-003**: Subject dan body email memakai template promosi yang disimpan dan dapat diedit dari dashboard.
- **REQ-004**: Aplikasi membuat draft saja—tidak mengirim email—dengan kolom penerima kosong, dan membuka draft yang tepat di tab baru.
- **REQ-005**: Subject/body memuat konteks promo yang relevan, sekurang-kurangnya nama promo dan periode promo; informasi setting dapat disertakan bila tersedia.
- **REQ-006**: User melihat status dan error yang jelas bila autentikasi, pembuatan workbook, pembuatan draft, batas ukuran lampiran, atau pembukaan tab gagal.

## Konteks Teknis

- **Platform**: Google Apps Script V8; UI utama berada di `Index.html`, backend/persistensi di `Code.js`.
- **Workbook**: SheetJS (`xlsx` 0.18.5) sudah dimuat di UI.
- **Export terkait**: `downloadStageExcelV13_('NAS_TITIP')` membentuk workbook per kelompok; `exportNameV17` menyertakan nama promo dan rentang periode; saat ini kelompok tanpa data dilewati. `downloadExcel` menghasilkan workbook FINAL gabungan yang berbeda.
- **Status final**: halaman Finalization mengecek kesiapan melalui `getFinalizationStatus`; export FINAL mensyaratkan `FINALIZED`/`EXPORTED` atau `finalStatus === 'LOCKED'`.
- **Persistensi template**: template default dan editan disimpan pada spreadsheet database bersama; semua user dashboard dapat mengedit template, tanpa peran admin khusus.
- **Autentikasi/akses data**: `USER_ACCESSING` menempatkan operasi spreadsheet dan Drive dalam konteks user. User perlu mengotorisasi scope Apps Script dan mendapat sharing permission yang sesuai pada seluruh sumber data.
- **Batas eksternal**: Gmail membatasi ukuran pesan/lampiran; validasi ukuran dilakukan di browser dan server. Draft dibuat saja, tidak pernah dikirim otomatis.

## Keputusan dan Asumsi

1. **Diputuskan oleh pengguna**: draft dibuat di mailbox akun user yang mengakses dashboard.
2. **Diputuskan oleh pengguna**: lampiran berupa empat file terpisah: High, Middle, Low, dan Titip.
3. **Diputuskan oleh pengguna**: template default tersedia dan semua user dapat mengedit serta menyimpan template bersama, tanpa aturan admin.
4. **Diputuskan oleh pengguna**: kategori tanpa data dianggap tidak mungkin; bila terjadi, file Excel kategori tetap dibuat kosong.
5. Untuk mematuhi permintaan “user mengisi penerimanya sendiri”, penerima dibiarkan kosong. Aplikasi tidak memanggil fungsi pengiriman email.
6. Klik harus membuka tab kosong secara sinkron pada awal interaksi agar tidak diblokir browser; setelah draft berhasil dibuat, arahkan tab itu ke draft Gmail yang baru. Jika navigasi gagal, tampilkan link draft yang bisa dibuka manual.

## Pemeriksaan Konstitusi

- Tidak mengubah formula, finalisasi, atau aturan bisnis N+ yang sudah ada: **Lulus**.
- Tidak mengirim email atau mengisi penerima otomatis: **Lulus**.
- Draft dibuat oleh Apps Script atas nama user yang mengakses: **Gate wajib** pada deployment `USER_ACCESSING` dan otorisasi scope Gmail Compose.
- Tidak menyimpan OAuth Client ID, token, atau secret di source control: **Lulus**.
- Tidak mengubah alur download yang sudah ada: **Lulus jika builder bersama menghasilkan byte yang sama untuk kategori berisi data dan download lama tetap teruji**.

## Pedoman yang Diterapkan

- Gunakan fungsi ekspor dan penamaan file per-range yang sudah ada sebagai sumber perilaku, bukan menyalin aturan pemilahan N+ Final.
- Pakai keberadaan project tersimpan sebagai sumber kebenaran; status finalisasi tidak menjadi prasyarat pembuatan draft.
- Gunakan error/status dashboard yang eksplisit; jangan tampilkan sukses sebelum Apps Script mengonfirmasi draft.
- Pembukaan tab harus ramah popup blocker; kegagalan otorisasi/ukuran/permintaan Gmail harus terlihat dan dapat dicoba ulang.

## Tahapan Implementasi

### Phase 1 — Prasyarat dan proof-of-concept

#### 1.1 Menggunakan otorisasi Gmail native Apps Script

- **Requirements**: REQ-004, REQ-006
- **Deskripsi**: Jalankan Web App sebagai user yang mengakses; minta scope Gmail Compose melalui manifest Apps Script; buat draft tanpa penerima, dan arahkan tab baru ke draft. Pastikan draft dibuat di mailbox user dan tidak terkirim.
- **Gate**: deployment harus menggunakan `USER_ACCESSING`; semua user harus mengotorisasi Gmail dan memiliki akses ke database, master spreadsheet, serta file/folder Drive yang dipakai backend. Tidak diperlukan OAuth Client ID atau aktivasi Gmail API di Cloud project.

### Phase 2 — Konfigurasi template dan generator lampiran

#### 2.1 Menyediakan editor template promosi

- **Requirements**: REQ-003, REQ-005, REQ-006
- **Deskripsi**: Tambahkan editor subject/body di dashboard, validasi variabel yang didukung, preview hasil substitusi dengan project aktif, dan simpan template bersama pada spreadsheet. Semua user dapat mengubah template tanpa peran admin. Cegah nilai kosong/tidak valid dan tampilkan hasil simpan/gagal.
- **Variabel minimum**: nama promo, periode promo, dan periode setting; variabel lain hanya ditambahkan jika sumber datanya jelas.

#### 2.2 Mengekstrak builder Excel yang dapat dipakai ulang

- **Requirements**: REQ-002, REQ-006
- **Deskripsi**: Pisahkan pembuatan workbook per kategori dari handler download agar builder dapat menghasilkan empat byte/blob XLSX untuk Gmail maupun file download. Pertahankan format kolom, nilai N+ Final, aturan penamaan, dan metadata periode dari exporter sekarang. Kelompok kosong menghasilkan file kosong.
- **Batas**: tidak mengubah workbook FINAL gabungan maupun menandai project sebagai EXPORTED hanya karena draft dibuat.

### Phase 3 — Pengalaman membuat draft

#### 3.1 Menambahkan tindakan setelah finalisasi

- **Requirements**: REQ-001, REQ-006
- **Deskripsi**: Tambahkan tombol pada halaman Finalization ketika project sudah `FINALIZED`/`EXPORTED` dan data final tersimpan. Periksa ulang status dari sumber server sebelum pembuatan, cegah klik ganda, dan jangan mengubah status finalisasi.

#### 3.2 Membuat dan membuka draft Gmail

- **Requirements**: REQ-002, REQ-004, REQ-005, REQ-006
- **Deskripsi**: Saat user mengklik tombol, siapkan tab tujuan, minta otorisasi jika diperlukan, tampilkan mailbox yang aktif, render template untuk project terpilih, hasilkan empat attachment, periksa batas ukuran, lalu buat draft melalui integrasi yang lulus Gate 1. Pastikan to/cc/bcc kosong dan arahkan tab ke draft yang baru dibuat.
- **Kegagalan**: Jika draft gagal, jangan arahkan ke halaman sukses atau mengklaim file terlampir; tampilkan pesan spesifik dan opsi coba lagi. Jika tab baru diblokir, tampilkan URL/link draft setelah draft dibuat.

### Phase 4 — Validasi dan rilis

#### 4.1 Validasi alur dan konfigurasi deployment

- **Requirements**: REQ-001 sampai REQ-006
- **Deskripsi**: Validasi status project, isi dan jumlah lampiran, byte workbook, variabel template, mailbox user, penerima kosong, pembukaan tab, batas ukuran, kegagalan otorisasi, dan perilaku unduh lama. Dokumentasikan konfigurasi manifest, sharing sumber data, dan redeployment.

## Rincian Task

### Phase 1 — Prasyarat dan proof-of-concept

- [ ] T001 [Plan:1.1] Konfigurasikan otorisasi Gmail Compose native Apps Script untuk `USER_ACCESSING`, buat draft tanpa penerima/aksi kirim, dan buka draft; dokumentasikan izin user dan sharing sumber data.
- [ ] T002 [Plan:1.1] Verifikasi dampak mode akses Web App dan akses spreadsheet/Drive sebelum mengubah autentikasi; dokumentasikan keputusan deployment pada `appsscript.json` dan konfigurasi Google Apps Script.

### Phase 2 — Konfigurasi template dan generator lampiran

- [ ] T003 [Plan:2.1] Tambahkan editor, preview variabel promo, dan indikator penyimpanan template di `Index.html`.
- [ ] T004 [Plan:2.1] Tambahkan default template, validasi variabel, dan penyimpanan template bersama yang dapat diedit semua user.
- [ ] T005 [Plan:2.2] Ekstrak builder empat workbook dari `Index.html` agar menghasilkan file yang sama untuk kategori terisi dan melayani alur download serta pembuatan draft.

### Phase 3 — Pengalaman membuat draft

- [ ] T006 [Plan:3.1] Tambahkan tombol dan guard status finalisasi untuk “Buat Draft Email” di halaman Finalization pada `Index.html`.
- [ ] T007 [Plan:3.2] Implementasikan pembuatan draft Gmail per-user dengan empat attachment, subject/body hasil template, penerima kosong, dan navigasi ke draft baru di `Index.html`.
- [ ] T008 [Plan:3.2] Tambahkan preflight ukuran attachment, status progres, penanganan kegagalan otorisasi/API/popup, pencegahan klik ganda, dan aksi coba ulang di `Index.html`.

### Phase 4 — Validasi dan rilis

- [ ] T009 [Plan:4.1] Validasi alur draft untuk project finalized dan perilaku download lama; lengkapi dokumentasi izin dan deployment di `docs/email-draft-plan/plan.md`.

## Kriteria Penerimaan

1. Project belum final tidak dapat membuat draft; project final tetap tidak berubah status setelah membuat draft.
2. Untuk project final, empat attachment `.xlsx` tersedia dengan kategori yang tepat, nilai N+ Final, dan periode setting yang sama seperti exporter per-range.
3. Subject/body menampilkan data promo yang sesuai project; perubahan template dari dashboard tersimpan dan memengaruhi draft berikutnya.
4. Draft ada di mailbox user yang dikonfirmasi, penerima To/Cc/Bcc kosong, dan email tidak terkirim.
5. Tab baru membuka draft yang baru dibuat; jika popup diblokir, tersedia link manual.
6. Error otorisasi Apps Script, ukuran, atau workbook tidak menghasilkan pesan sukses palsu.
7. Download Excel yang lama tetap bekerja dengan perilaku yang sama untuk kategori berisi data.

## Requirement Mapping

| REQ ID | Ringkasan | Plan Items | Bukti Implementasi |
|---|---|---|---|
| REQ-001 | Draft hanya untuk project final | 3.1, 4.1 | Guard finalisasi di `Index.html`; verifikasi sumber data final |
| REQ-002 | Empat workbook N+ Final per range/area | 2.2, 3.2, 4.1 | Builder XLSX reusable di `Index.html` |
| REQ-003 | Template editable dan tersimpan | 2.1, 4.1 | Editor/preview dan penyimpanan template bersama |
| REQ-004 | Draft mailbox user, tanpa penerima/kirim, buka tab baru | 1.1, 3.2, 4.1 | `GmailApp.createDraft()` di backend dan navigasi di `Index.html` |
| REQ-005 | Email memuat konteks promo | 2.1, 3.2 | Renderer template dan metadata project di `Index.html` |
| REQ-006 | Error/limit ditampilkan dengan benar | 1.1, 2.1, 2.2, 3.1, 3.2, 4.1 | Penanganan auth, ukuran, API, dan status UI di `Index.html`/`Code.js` |

## Konfigurasi dan Catatan Rilis

- **Apps Script/deployment**: atur manifest `executeAs` ke `USER_ACCESSING`, pertahankan `access: ANYONE`, lalu deploy versi baru. Setiap user harus mengotorisasi scope yang diminta Apps Script.
- **Scopes**: manifest meminta akses Spreadsheet, Drive, Gmail Compose, dan email user. Scope Drive berarti tindakan Drive berjalan dengan kewenangan user; bagikan hanya kepada user yang memang boleh mengakses sumber data aplikasi.
- **Template**: default tersedia di aplikasi; editan disimpan pada database bersama dan dapat diubah semua user, tanpa pembatasan admin.
- **Kelompok kosong**: tetap dibuat sebagai workbook kosong untuk menjaga empat slot kategori.
- **Ukuran lampiran**: jika empat workbook melebihi batas Gmail, tampilkan ukuran dan hentikan pembuatan; jangan diam-diam mengganti lampiran dengan link Drive.
- **Mailbox yang dipilih**: tampilkan email yang terotorisasi dan minta konfirmasi bila berbeda dari akun yang user maksud sebelum draft dibuat.
- **Validasi produksi**: uji persetujuan Gmail, akses user ke sumber spreadsheet/Drive, pembuatan draft, dan navigasi di deployment aktual; setiap perubahan manifest memerlukan deployment versi baru.
