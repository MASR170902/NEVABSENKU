# NEV Absenku 2.0

## Status arsitektur

- Frontend menggunakan UI/UX dan alur browser yang sudah ada.
- Backend menggunakan Node.js dan API same-origin di `/api`.
- MariaDB menyimpan akun, sesi, absensi, izin, pengaturan, surat peringatan, dokumen, pengaduan, evaluasi, koreksi, media, serta audit.
- `compose.yaml` menjalankan aplikasi dan MariaDB; `db/schema.sql` menjadi schema awal.
- Tidak ada lagi runtime Google Apps Script, Google Sheets, atau Google Drive.

## Rencana sebelum produksi

1. Dapatkan ekspor resmi workbook dan file media yang dibutuhkan dari pemilik sistem lama.
2. Jalankan import ke database kosong; cocokkan jumlah baris, pasangan sesi/staf, pengaturan, dan file media dengan sumber.
3. Uji semua peran dan alur menggunakan data uji, termasuk request API langsung, retry, konflik multi-perangkat, serta pemulihan backup.
4. Pasang HTTPS dan reverse proxy, amankan rahasia, batasi jaringan database, dan tetapkan retensi data sensitif.
5. Migrasikan trafik hanya setelah hasil rekonsiliasi dan uji akses disetujui pemilik data.

## Catatan migrasi

Repositori tidak berisi workbook atau berkas Google Drive produksi. Importer menerima JSON gabungan dan menghentikan transaksi bila referensi foto/dokumen tidak mempunyai media yang diekspor. Lihat petunjuk di [README](../README.md).

Laporan dalam `docs/audit/` adalah catatan historis untuk versi lama; jangan gunakan sebagai deskripsi konfigurasi backend aktif.
