# Catatan keamanan — NEV Absenku

Backend aktif menggunakan Node.js dan MariaDB. Dokumen ini merupakan panduan operasional, bukan laporan audit keamanan atau bukti kesiapan produksi.

## Konfigurasi wajib

- Simpan `.env` di luar version control. Gunakan password unik dan kuat untuk MariaDB root, akun database aplikasi, dan akun HRD awal.
- Jalankan backend dan browser melalui HTTPS di luar localhost. Jangan publikasikan port MariaDB ke internet; Compose hanya mengikat port database ke loopback.
- Batasi akses host database, enkripsi file backup sebelum penyimpanan atau pemindahan, uji pemulihan pada database terisolasi, dan tentukan retensi foto/lokasi/riwayat sesuai kebijakan organisasi.
- Ganti password HRD awal setelah login. Jangan membagikan akun bersama atau mengirim kredensial dalam tiket/log.
- Periksa log dan backup karena payload MariaDB berisi data kehadiran sensitif dan media privat.

## Batas keamanan yang perlu dipahami

- Token sesi disimpan di `localStorage`; XSS dapat membocorkannya. Pertahankan escaping output dan tinjau perubahan HTML/JS dinamis.
- Server memverifikasi token, masa berlaku, role, kepemilikan data, token QR, jadwal, duplikasi, dan geofence yang dikonfigurasi. Data browser tetap tidak tepercaya.
- Koordinat perangkat dapat dimanipulasi. Geofence menambah pemeriksaan, tetapi bukan bukti lokasi yang tahan pemalsuan.
- Foto dan dokumen baru disimpan dalam MariaDB dan hanya diambil melalui API terautentikasi. Lindungi dump/volume database dan endpoint dengan kontrol jaringan yang sesuai.
- Backup manual dari halaman Pengaturan hanya tersedia untuk HRD. File `.sql.gz` memuat hash password, sesi autentikasi, serta media; unduhan tidak dienkripsi dan harus diperlakukan sebagai data rahasia.
- Password baru menggunakan scrypt; hash SHA-256 lama tetap diterima selama migrasi dan akan diperbarui saat password diganti. Migrasikan data lama melalui jalur offline yang terlindungi.
- Jangan aktifkan debug/body logging di reverse proxy atau aplikasi untuk request autentikasi, selfie, bukti izin, atau dokumen.

## Sebelum rilis

1. Isi variabel rahasia melalui secret manager atau file `.env` yang tidak dilacak.
2. Tinjau akses endpoint per role, termasuk request langsung tanpa UI.
3. Uji batas upload, format input, sesi kedaluwarsa, logout, reset password, dan semua tindakan purge menggunakan database uji.
4. Verifikasi pemulihan backup MariaDB dan bahwa media ikut dipulihkan.
5. Jalankan pengujian pada [TESTING.md](./TESTING.md) dan lakukan review keamanan independen sebelum menyimpan data produksi.
