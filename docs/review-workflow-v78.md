# Review dan historical SND — V78

Perubahan berlaku setelah `Code.js` dan `Index.html` diperbarui bersama pada deployment Apps Script. Spreadsheet live belum diubah oleh pekerjaan lokal ini.

## Penyimpanan

Save tetap memakai spreadsheet database yang ditentukan aplikasi, dengan sheet ID project dan mekanisme staging/commit/rollback yang sudah ada.

- BASE memakai 12 kolom: `TYPE`, `RecordID`, `Branch`, `Store`, `PLU`, `NPlusCalculated`, `TargetQtyToko`, `NPlusAdjusted`, `NPlusFinal`, `ReviewStatus`, `Reason`, `ContextJSON`.
- `NPlusCalculated` tetap merupakan hasil kalkulasi awal. Review dan SND tidak menimpanya.
- `ContextJSON` menyimpan classification, warning awal, konteks review, nama store, periode setting, serta keputusan/nilai SND. Nilai canonical tetap berasal dari kolom BASE.
- TARGET tetap menyimpan TargetOGM, C2, dan TargetQtyCabang per branch × PLU. TargetQtyToko tetap di BASE.
- WORKFLOW menyimpan checkpoint consolidation, feedback SND per area, keputusan NOT_REQUIRED, dan status resume. Referensi record sementara tidak ikut disimpan. JSON dibagi menjadi potongan maksimal 30.000 karakter.
- Client baru tidak menulis record OVERRIDE. Header/footer lama tetap didukung untuk kompatibilitas rolling deployment dan pembacaan V70/V73/V74.

## Review

Tombol **Accept All Without Adjustment** di toolbar Product Review mencakup seluruh produk dan area, terlepas dari filter yang sedang ditampilkan. Setelah konfirmasi, record yang wajib direview ditandai RESOLVED, nilai N+ tetap, alasan tersimpan di record, dan audit diringkas per branch × PLU.

Proses memberi kesempatan browser memperbarui tampilan setiap 750 record, menolak klik ganda, dan melakukan satu refresh akhir. Produk menjadi Reviewed bila tidak ada review wajib tertunda. C2 cleanup tetap ditampilkan sebagai pemeriksaan terpisah.

## Historical dan SND

Historical dimuat menjadi state aktif. Checkpoint dipulihkan, lalu feedback SND dihubungkan kembali ke record melalui indeks area × branch × PLU. Matching, WH preview, dan Resume Branch memakai state tersebut; melihat Resume tidak mewajibkan Save.

Snapshot lama tanpa WORKFLOW mencoba memulihkan keputusan PROCESSED dari context per-record. Pemulihan hanya menganggap satu kelompok branch × PLU selesai jika seluruh record kelompok itu memiliki aksi yang sama dan status PROCESSED. Data yang tidak pernah tersimpan—termasuk detail anomaly pada snapshot lama—tidak dapat direkonstruksi secara pasti; keterangan keterbatasan tetap tampil.

## Kapasitas spreadsheet

Penyebab yang ditemukan: endpoint legacy mencoba menambahkan RECORD_HEADERS ke sheet snapshot ringkas. Guard sekarang menolak jalur itu sebelum menambah kolom. Historical diarahkan ke workflow state aktif sehingga matching tidak mengalokasikan cell spreadsheet.

Cell yang telanjur dialokasikan di spreadsheet lama tidak otomatis hilang. Jalankan `debugWorkbookCellUsageV61()` dari editor Apps Script untuk melihat laporan di execution log: total cell teralokasi, ukuran setiap sheet, area berisi data, serta area grid kosong. Laporan hanya membaca data. Tinjau inventaris tersebut sebelum menghapus sheet atau memangkas grid; jangan menghapus BASE/TARGET atau backup yang belum diketahui statusnya.

Save tetap membutuhkan ruang untuk staging. Perubahan terbaru memakai fallback ke spreadsheet khusus project jika kapasitas database tidak cukup; referensi tersimpan di PROJECTS. Lihat [save-container.md](save-container.md). Snapshot sebelumnya tetap aman sampai commit berhasil.

## Verifikasi

`npm.cmd test` dan `npm.cmd run test:dashboard` mencakup data 102.372 record, transaction rollback/capacity, parser target, BASE/context, workflow JSON terpotong, historical SND rebind, WH preview, accept global, idempotensi SND, dan guard migrasi kolom. Uji DOM memakai harness lokal; deploy dan pengujian browser Apps Script live tetap diperlukan.
