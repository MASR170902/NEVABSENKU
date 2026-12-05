# Audit Integrasi Prototipe UI NEV Absenku

Tanggal: 2026-11-28  
Basis audit: `main` pada `01a2be6f76040bfd0859632a11789976b1f8d535` dan file prototipe `nev_absenku_prototipe_ui_interaktif.html`.  
Branch implementasi: `ui/full-app-prototype-integration`.

## Keputusan integrasi

Prototipe diperlakukan sebagai referensi visual dan alur, bukan sebagai source code produksi. Struktur aplikasi yang sudah berjalan tetap menjadi sumber kebenaran untuk autentikasi, hak akses, navigasi, presensi, penyimpanan, dan sinkronisasi.

## Pemetaan layar dan fitur

| Area prototipe | Kondisi pada aplikasi produksi | Keputusan |
|---|---|---|
| Mobile dashboard STAF | Sudah ada dashboard STAF berbasis data aplikasi | Terapkan bahasa visual prototipe; ganti seluruh contoh statis dengan data aktual |
| Scan QR fullscreen | Scanner QR nyata sudah tersedia melalui `startScanner()` dan `processAttendance()` | Integrasikan desain viewfinder ke scanner eksisting; tidak memakai tombol simulasi deteksi QR |
| Verifikasi selfie | `geo-selfie.js` dan backend `addAttendance` sudah memproses selfie/lokasi | Pertahankan validasi, izin kamera/lokasi, dan konfirmasi server |
| Jadwal, kalender, riwayat | Halaman STAF sudah tersedia | Gunakan rute dan data yang ada; jangan menampilkan jadwal/riwayat hard-coded |
| Evaluasi, izin/sakit, SP, dokumen | Modul produksi sudah tersedia | Hubungkan kartu cepat ke halaman existing; Pusat Dokumen sudah merged melalui PR #46 |
| Lainnya | Navigasi dan pengaturan sudah tersedia; beberapa item prototipe hanya toast | Isi dengan halaman panduan/informasi yang nyata, atau sembunyikan item yang belum memiliki konten resmi |
| Aspirasi STAF | Belum ditemukan halaman, action Apps Script, atau sheet aspirasi pada source `main` | Fitur baru; perlu rancangan endpoint, sheet baru, otorisasi, privasi anonim, tanggapan HRD, dan lampiran privat sebelum ditampilkan |
| Dashboard desktop HRD | Dashboard, rekap, persetujuan, SP, akun, lokasi, analitik dan dokumen tersedia | Terapkan gaya visual tanpa mengganti alur pengelolaan yang ada |
| Navigasi HRD dan KOOR KP | Sidebar dinamis dan bottom navigation per role sudah tersedia | Pertahankan role-specific routes dan validasi `showPage()`; jangan mengganti dengan menu demo prototipe |

## Simulasi yang tidak boleh masuk ke produksi

- Tombol `Simulasi Deteksi QR Rapat` dan fungsi `triggerQrDetected()` tidak boleh memanggil pencatatan absensi.
- `confirmAttendance()` pada prototipe hanya mengubah state lokal; produksi wajib melalui scanner, geofence/selfie, `cloudPost("addAttendance")`, dan konfirmasi backend.
- Data identitas, jadwal, status hadir, riwayat, aspirasi, dan tanggapan contoh tidak boleh ditampilkan sebagai data pengguna nyata.
- Tombol toast-only untuk evaluasi, izin, SP, navigasi desktop, dan lampiran harus diarahkan ke modul produksi atau diberi empty/error state yang jujur.
- Flash, zoom, dan kamera depan/belakang harus menggunakan kemampuan perangkat yang benar-benar didukung; overlay visual bukan flash hardware dan CSS zoom bukan optical zoom.

## Risiko dan batasan yang ditemukan

1. Sinkronisasi cloud masih memiliki risiko bootstrap snapshot dan konflik antar-perangkat yang sudah didokumentasikan dalam `docs/audit/FRONTEND-SYNC-INTEGRITY-AUDIT.md`. Perubahan UI tidak boleh mengubah queue, payload, localStorage key, atau kontrak API.
2. Backend `addAttendance` mewajibkan foto selfie dan melakukan validasi sesi/token/divisi/jadwal. UI scanner baru harus tetap mengikuti kontrak ini.
3. PR #33 masih terbuka tetapi branch-nya divergen: 3 commit di depan dan 94 commit di belakang `main`. Implementasi baru tidak menggunakan branch tersebut sebagai basis.
4. Pusat Dokumen PR #46 sudah merged ke `main`; jangan mengulang implementasinya.
5. Prototipe Aspirasi berisi identitas dan contoh aspirasi hard-coded, lampiran simulasi, status, serta balasan HRD yang hanya tersimpan di JavaScript. Semua ini memerlukan backend nyata dan aturan privasi eksplisit di server.

## Urutan implementasi aman

### Tahap 1 — Fondasi visual dan regresi
- Tambahkan lapisan CSS presentasional terpisah.
- Pertahankan navigasi, halaman, autentikasi, scanner, sinkronisasi, dan komponen existing.
- Uji viewport 360, 390, 430, 768, 1024, 1440, dan 1920 px untuk tiga role.

### Tahap 2 — Penyatuan UI per role
- STAF: dashboard, kartu cepat, kalender, scanner, riwayat, profil/pengaturan, Lainnya.
- HRD: dashboard, anggota, persetujuan, QR, SP, lokasi, evaluasi, dokumen, akun dan pengaturan.
- KOOR KP: dashboard, QR Ngoprek, absensi, anggota, evaluasi, persetujuan izin, SP, dokumen, akun dan pengaturan.
- Setiap tombol harus membuka rute atau aksi existing yang berwenang; tidak ada aksi dummy.

### Tahap 3 — Aspirasi sebagai fitur baru
- Tambahkan sheet baru terpisah tanpa mengubah header sheet operasional.
- Server memverifikasi sesi dan role untuk setiap read/write.
- STAF hanya membaca aspirasi miliknya; HRD mengelola status dan tanggapan; KOOR KP tidak memperoleh akses kecuali ditetapkan oleh kebijakan.
- Identitas anonim harus disembunyikan di respons HRD, bukan hanya disembunyikan oleh CSS.
- Lampiran, bila diaktifkan, disimpan privat dan diunduh melalui endpoint berotorisasi.
- Tambahkan uji otorisasi, validasi, privasi, dan retensi.

### Tahap 4 — Verifikasi rilis
- Jalankan seluruh GitHub Actions dan browser regression tests.
- Uji alur tiap role dengan akun uji dan backend uji.
- Deployment Apps Script dan merge ke `main` tetap memerlukan persetujuan terpisah.

## Cakupan commit pertama

Commit pertama hanya menambahkan lapisan CSS presentasional dan dokumentasi audit. Tidak ada perubahan pada data, endpoint, autentikasi, alur presensi, atau Apps Script.
