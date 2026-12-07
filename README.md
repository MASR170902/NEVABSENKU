# NEV Absenku

Aplikasi absensi digital berbahasa Indonesia untuk jadwal kegiatan, QR attendance, laporan, geofencing, selfie, izin/sakit, surat peringatan, pengaduan, aspirasi staf, penilaian, dan pusat dokumen.

Frontend yang sudah ada dipertahankan. Backend dibangun ulang menggunakan Node.js dan MariaDB; aplikasi tidak lagi memanggil Google Apps Script, Google Sheets, atau Google Drive. File foto dan dokumen baru disimpan privat di database MariaDB.

## Fitur

- **STAF:** jadwal, absensi QR, kalender dan riwayat, pengajuan izin/sakit, profil, surat peringatan, pengaduan, aspirasi, dokumen, dan penilaian milik sendiri.
- **HRD:** akun, jadwal dan QR, rekap/ekspor, persetujuan, pengaturan lokasi, surat peringatan, audit, analitik, penilaian, pengaduan dan aspirasi staf, serta pengelolaan dokumen.
- **KOOR KP:** pengelolaan kegiatan Ngoprek dan absensi sesuai divisi, penyerahan rekap, serta pemantauan data yang menjadi kewenangannya.
- UI responsif, antrean sinkronisasi lokal, kamera, selfie, dan validasi geofence di server.

Aspirasi dapat dikirim oleh STAF; hanya pengirim dan HRD yang dapat melihatnya. Identitas pengirim terlihat oleh HRD, yang dapat memperbarui status dan memberi tanggapan.

## Menjalankan dengan Docker

Perlu Docker Compose. Dari direktori proyek:

1. Salin `.env.example` menjadi `.env`.
2. Ganti `DB_PASSWORD`, `DB_ROOT_PASSWORD`, dan `INITIAL_ADMIN_PASSWORD` dengan nilai rahasia yang unik. Password awal HRD harus minimal 8 karakter dan mengandung huruf serta angka. Jangan commit `.env`.
3. Jalankan `docker compose up --build`.
4. Buka `http://localhost:3000` dan masuk menggunakan akun `HRD001` dengan password `INITIAL_ADMIN_PASSWORD`.
5. Ganti password awal setelah login. Foto, kamera, dan geolocation di perangkat lain memerlukan HTTPS.

Schema MariaDB dibuat dari [db/schema.sql](./db/schema.sql) saat volume database pertama kali dibuat. Data database bertahan pada volume Docker `nev_mariadb`.

Index absensi `(session_id, user_id)` sengaja non-unique agar baris historis duplikat dari ekspor lama tetap tersimpan; API mengunci check-in baru untuk mencegah duplikasi berikutnya. Jika memperbarui volume dari build sebelumnya yang memiliki index `uq_attendance_session_user`, jalankan sekali `ALTER TABLE attendance DROP INDEX uq_attendance_session_user, ADD INDEX idx_attendance_session_user (session_id, user_id);` sebelum deploy. Instalasi baru tidak memerlukan langkah ini.

Jika memperbarui instalasi yang sudah memiliki volume database, jalankan [db/migrations/001-create-aspirations.sql](./db/migrations/001-create-aspirations.sql) pada database MariaDB sebelum menggunakan fitur Aspirasi.

## Backup manual MariaDB

HRD dapat membuka **Pengaturan** untuk mengunduh dua file dari database utama:

- **Backup lengkap (`.sql.gz`)** berisi skema, seluruh tabel, hash password, sesi autentikasi, dan BLOB foto/dokumen. File ini yang diperlukan untuk pemulihan database lengkap.
- **Snapshot (`.xlsx`)** berisi data tabular dan metadata ukuran media agar mudah dibaca. File ini tidak menyertakan hash password, data sesi login, atau konten biner file.

Backup berjalan manual saat tombol ditekan; tidak ada backup terjadwal. Akses hanya tersedia untuk HRD dan tetap divalidasi oleh server. File unduhan tidak dienkripsi: simpan di lokasi terbatas, enkripsi sebelum mengirim/menyimpan di luar perangkat, dan jangan commit ke GitHub. Uji pemulihan `.sql.gz` pada database terisolasi terlebih dahulu; restore dapat mengganti tabel pada database yang tercantum di dalam dump. Jangan jalankan restore langsung pada database produksi tanpa rencana pemulihan dan jendela pemeliharaan.

## Penghapusan foto bukti lama

HRD dapat membuka **Pengaturan → Hapus Foto Bukti Lama**, melihat pratinjau jumlah dan ukuran foto bukti absensi/izin yang diunggah lebih dari satu bulan lalu, lalu mengonfirmasi penghapusan secara manual. Catatan absensi dan izin tetap disimpan, tetapi tautan foto bukti yang dihapus dikosongkan. Foto profil dan file dokumen tidak termasuk. Fitur ini tidak berjalan otomatis; unduh backup lengkap sebelum menghapus karena penghapusan foto tidak dapat dibatalkan dari aplikasi. MariaDB dapat menggunakan kembali ruang internal yang kosong, tetapi ukuran file database pada disk belum tentu langsung mengecil.

## Migrasi data lama

Clone ini tidak menyertakan workbook/ekspor Google Sheets maupun file Google Drive, sehingga data produksi tidak dapat dipindah otomatis dari repositori. Sebelum migrasi:

1. Ekspor sheet `Users`, `Sessions`, `Attendance`, `Settings`, `Permits`, `Warnings`, `Documents`, `Complaints`, `Aspirations`, `StaffEvaluations`, `AttendanceCorrections`, `ProfilePhotos`, dan `AuditLog` ke satu berkas JSON sesuai nama key/header tersebut.
2. Ekspor isi file privat yang masih dipakai menjadi `mediaFiles`, dengan setiap entri berisi `id` (ID file lama), `mimeType`, `fileName`, `base64`, dan `ownerId` bila diketahui. Impor sengaja dibatalkan bila ada referensi foto/dokumen tanpa file medianya.
3. Jalankan database terlebih dahulu: `docker compose up -d database`. Pastikan database kosong.
4. Jalankan `npm install`, atur koneksi host lokal ke port `DB_HOST_PORT` pada `.env` (default `3307`), lalu jalankan `npm run db:import -- ./legacy-export.json`.
5. Setelah import berhasil, jalankan `docker compose up --build` dan uji seluruh role serta rekap sebelum memindahkan trafik produksi.

Format impor menerima array records dengan nama sheet seperti pada daftar di atas; `Settings` dapat berupa object atau array satu baris. Password akun yang diekspor harus tetap ter-hash. Impor data dan media berjalan dalam satu transaksi dan menolak database yang sudah berisi akun.

## Struktur utama

| Path | Fungsi |
| --- | --- |
| `index.html`, `*.css`, `*.js` | UI dan fitur browser, dipertahankan dari aplikasi sebelumnya |
| `cloud-sync.js` | Login, antrean retry, sinkronisasi ke `/api` |
| `server/index.mjs` | API Node.js, autentikasi, validasi, dan otorisasi |
| `db/schema.sql` | Schema MariaDB |
| `compose.yaml`, `Dockerfile` | Deployment aplikasi dan database |
| `scripts/import-legacy-json.mjs` | Import ekspor lama ke MariaDB |

## Verifikasi

```sh
npm install
npm test
node --check server/index.mjs
node --check scripts/import-legacy-json.mjs
```

Uji alur login, attendance QR, geofence, pengajuan izin, persetujuan, pengelolaan pengguna, dokumen, serta hak akses setiap role menggunakan data uji sebelum rilis. Lihat [TESTING.md](./TESTING.md) dan [SECURITY.md](./SECURITY.md).
