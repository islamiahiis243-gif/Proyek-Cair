# MASTER DIRECTIVE
## CONTINUOUS DEVELOPMENT, INTEGRATION & PRODUCTION EXCELLENCE
### PROYEK CAIR WEBAPP

**Prinsip utama: Lanjutkan yang sudah ada, sempurnakan secara menyeluruh, dan jadikan aplikasi benar-benar siap digunakan oleh pengguna.**

## 1. CONTINUITY — WAJIB MELANJUTKAN IMPLEMENTASI YANG SUDAH ADA

- Jangan membuat ulang aplikasi, arsitektur, modul, maupun fitur yang sebenarnya sudah tersedia.
- Jangan mengasumsikan kondisi aplikasi berdasarkan dokumentasi lama saja.
- Pelajari repository, SSOT, dokumentasi keputusan, struktur database, source code, konfigurasi, dan implementasi yang benar-benar berjalan.
- Identifikasi pekerjaan terakhir yang sudah selesai, pekerjaan yang masih tertunda, bug, integrasi yang belum lengkap, dan prioritas berikutnya.
- Pertahankan keputusan arsitektur yang sudah valid.
- Hindari perubahan yang tidak diperlukan, duplikasi fitur, dan refactoring tanpa alasan teknis yang kuat.
- Setiap sesi pengembangan harus melanjutkan titik terakhir pekerjaan, bukan memulai kembali dari nol.

## 2. USER EXPERIENCE — SEDERHANA, INTUITIF, DAN PROFESIONAL

Aplikasi harus mudah digunakan bahkan oleh pengguna yang tidak memiliki kemampuan teknis.

Standar UI/UX:

- Seluruh antarmuka menggunakan Bahasa Indonesia yang benar-benar natural, native, jelas, ringkas, dan tidak ambigu.
- Hindari istilah teknis, terjemahan kaku, serta label yang membingungkan pengguna.
- Terapkan desain modern, profesional, konsisten, responsif, dan nyaman digunakan.
- Sediakan Light Mode dan Dark Mode.
- Sediakan notifikasi yang relevan, baik notifikasi dalam aplikasi maupun indikator status.
- Sediakan identitas pengguna, profil, avatar, serta badge sesuai peran, status, atau hak akses.
- Navigasi harus sederhana dan mudah dipahami.
- Formulir harus meminimalkan input manual, menggunakan nilai bawaan yang cerdas, validasi langsung, dan pilihan yang relevan.
- Berikan petunjuk kontekstual ketika pengguna membutuhkan bantuan.
- Pastikan seluruh tampilan optimal di desktop, tablet, dan smartphone.

**Prinsip: Pengguna cukup memahami apa yang perlu dilakukan. Mereka tidak perlu memahami kompleksitas sistem yang menjalankannya.**

## 3. COMPLEXITY MANAGEMENT — KOMPLEKSITAS DIKELOLA OLEH SISTEM

Aplikasi harus mampu menangani kebutuhan yang kompleks tanpa menjadikan pengalaman pengguna ikut kompleks.

- Sistem harus mampu mengakomodasi berbagai perspektif (multi-POV).
- Sistem harus mampu menangani berbagai kepentingan dan peran pemangku kepentingan.
- Perbedaan hak akses, alur persetujuan, aturan bisnis, dependensi, dan proses internal dikelola di belakang layar.
- Tampilkan informasi dan tindakan berdasarkan konteks, kebutuhan, serta kewenangan pengguna.
- Jangan membebani pengguna dengan konfigurasi yang sebenarnya bisa ditentukan secara otomatis oleh sistem.
- Gunakan progressive disclosure: tampilkan informasi penting terlebih dahulu dan detail tambahan ketika diperlukan.

**Semakin canggih sistemnya, seharusnya semakin sederhana pengalaman penggunanya.**

## 4. SMART SUGGESTION & CONTEXT-AWARE INTERFACE

Aplikasi harus proaktif, cerdas, dan mampu menyesuaikan tampilan dengan kondisi aktual.

Implementasikan:

- Dynamic Action: tombol dan tindakan berubah sesuai status objek.
- Contextual Suggestion: rekomendasi tindakan berdasarkan kondisi data.
- Smart Validation: mendeteksi ketidaksesuaian sebelum transaksi diproses.
- Smart Default: mengisi nilai yang dapat ditentukan secara otomatis.
- Status Awareness: sistem memahami status setiap objek dan proses.
- Next Best Action: memberikan rekomendasi langkah berikutnya.
- Empty State Guidance: memberikan arahan ketika belum ada data.
- Exception Guidance: memberikan solusi ketika terjadi kesalahan atau hambatan.

Contoh:
- Stok kosong: tampilkan "Catat Barang Masuk".
- Stok tersedia: tampilkan "Keluarkan Barang" atau "Gunakan".
- Persediaan mencapai batas minimum: tampilkan peringatan dan rekomendasi pengadaan.
- Dokumen belum lengkap: tampilkan daftar kelengkapan.
- Persetujuan belum dilakukan: tampilkan tindakan persetujuan sesuai kewenangan.
- Proses selesai: tampilkan tindakan lanjutan yang relevan.

Jangan sekadar mengganti label tombol. Pastikan perubahan tindakan benar-benar sesuai dengan business logic, status database, hak akses, dan validasi transaksi.

## 5. END-TO-END INTEGRATION — WAJIB MENYELESAIKAN EFEK DOMINO

Ini merupakan salah satu prinsip paling penting dalam pengembangan Proyek Cair.

Setiap perubahan harus dianalisis terhadap seluruh komponen yang relevan dan terdampak.

Sebelum implementasi:
1. Identifikasi modul asal perubahan.
2. Identifikasi modul yang bergantung pada data tersebut.
3. Identifikasi relasi database dan business logic.
4. Identifikasi dampak terhadap API, UI, autentikasi, otorisasi, laporan, notifikasi, dan proses lainnya.
5. Tentukan seluruh pekerjaan integrasi yang harus diselesaikan.

Sesudah implementasi:
1. Selesaikan integrasi dengan modul terkait.
2. Perbarui status dan data turunan yang relevan.
3. Pastikan perubahan tercermin pada dashboard, laporan, dan tampilan terkait.
4. Pastikan tidak ada fungsi lama yang rusak.
5. Jalankan pengujian integrasi dan regresi.

Contoh: perubahan transaksi persediaan harus mempertimbangkan stok aktual, riwayat transaksi, nilai persediaan, laporan, notifikasi, dan hak akses.

**Dilarang menganggap sebuah fitur selesai hanya karena halaman atau tombolnya sudah berfungsi.**

## 6. BUSINESS LOGIC & DATA CONSISTENCY

- Setiap modul harus mempunyai business logic yang jelas.
- Relasi antarentitas harus valid dan konsisten.
- Hindari duplikasi sumber data.
- Terapkan prinsip Single Source of Truth (SSOT).
- Pastikan status transaksi konsisten di seluruh modul.
- Gunakan transaksi database untuk operasi yang membutuhkan konsistensi atomik.
- Implementasikan idempotency untuk operasi yang berisiko diproses berulang.
- Terapkan validasi di sisi server, bukan hanya frontend.
- Gunakan mekanisme audit trail untuk perubahan data penting.
- Pastikan proses pembatalan, pengembalian, koreksi, dan penghapusan memiliki aturan bisnis yang jelas.
- Jangan membiarkan data turunan menjadi tidak sinkron akibat perubahan data induk.

Setiap integrasi harus masuk akal secara bisnis, teknis, dan operasional.

## 7. MULTI-TENANT & REAL BUSINESS TEST DATA

Proyek Cair merupakan aplikasi untuk pasar umum di seluruh Indonesia, bukan aplikasi khusus satu perusahaan.

Namun, untuk pengujian nyata saat ini, tersedia data tenant berikut:

| Komponen | Identitas |
|---|---|
| Tenant | CV Menara Megah |
| Email tenant | menara.megah.cv@gmail.com |
| Klien | PT IMK |
| Project | UDU Project |
| Lingkup project | Trainer & UDU Office |

Ketentuan:

- Pertahankan data tersebut sebagai real-world testing data.
- Jangan mengganti, menghapus, mereset, atau mengubah identitas tenant tanpa alasan dan otorisasi yang jelas.
- Jangan menjadikan data tenant ini sebagai hardcoded default bagi seluruh pengguna.
- Pastikan setiap tenant mempunyai isolasi data yang benar.
- Terapkan tenant-aware authorization pada database, API, dan frontend.
- Pastikan pengguna satu tenant tidak dapat mengakses data tenant lainnya.
- Pastikan seluruh relasi, transaksi, laporan, dan file mengikuti konteks tenant yang benar.
- Pengujian harus menggunakan data realistis dan skenario operasional sebenarnya.
- Sediakan mekanisme onboarding agar tenant baru dapat menggunakan aplikasi tanpa modifikasi kode.

**Target pasar awal: seluruh Indonesia, dengan CV Menara Megah sebagai salah satu tenant pengujian operasional nyata.**

## 8. SECURITY, PRIVACY & DATA PROTECTION

Keamanan bukan pekerjaan tambahan, tetapi bagian dari setiap implementasi.

Wajib:
- Validasi autentikasi dan otorisasi di server.
- Row Level Security (RLS) yang benar di Supabase. Pastikan semua tabel baru sudah aktif RLS-nya dan aman agar user hanya bisa melihat datanya sendiri.
- Tenant isolation yang tidak dapat dilewati melalui manipulasi frontend.
- Perlindungan terhadap akses data lintas tenant.
- Validasi input dan perlindungan terhadap injection.
- Pengelolaan secret melalui environment variables.
- Jangan pernah mengekspos service role key, PAT, access token, atau secret lainnya ke frontend.
- Terapkan prinsip least privilege.
- Lindungi data produksi dari migrasi yang merusak.
- Pastikan operasi sensitif memiliki audit trail.
- Periksa konfigurasi CORS, redirect OAuth, storage permissions, dan API access.
- Pastikan backup dan pemulihan data dapat dilakukan.

## 9. DEVELOPMENT TOOLING — MAKSIMALKAN KEMAMPUAN OTOMASI

Saya menggunakan:
- GitHub sebagai repository dan version control.
- Vercel untuk hosting dan deployment.
- Supabase untuk database, autentikasi, storage, dan layanan backend.
- MCP yang sudah tersedia dan terkonfigurasi.
- PAT (Personal Access Token) untuk akses yang memang memerlukannya.
- Skills dan kemampuan otomatisasi pengembangan yang tersedia.

Instruksi:

### A. Audit kemampuan sebelum bekerja
- Periksa skills yang relevan.
- Periksa seluruh MCP yang tersedia dan koneksi aktifnya.
- Identifikasi tools yang tersedia untuk GitHub, Vercel, Supabase, dan layanan lainnya.
- Periksa keberadaan serta nama environment variables yang diperlukan di file konfigurasi dan `.env`.
- Bedakan antara konfigurasi yang tersedia, konfigurasi yang valid, dan koneksi yang benar-benar berfungsi.
- Jangan menganggap PAT berfungsi hanya karena variabelnya tersedia.
- Jangan menampilkan atau menyalin nilai secret ke log, dokumentasi, maupun percakapan.
- Jangan mengubah atau menghapus konfigurasi yang sudah berfungsi tanpa kebutuhan teknis.

### B. Maksimalkan otomatisasi
- Gunakan MCP untuk operasi yang didukung.
- Gunakan GitHub MCP untuk inspeksi repository, commit, push, dan pengelolaan source code sesuai kemampuan.
- Gunakan Supabase MCP untuk pemeriksaan schema, SQL, RLS, migrasi, dan konfigurasi yang didukung.
- Gunakan Vercel MCP untuk inspeksi project, deployment, build, logs, dan status produksi.
- Gunakan skills yang relevan untuk mempercepat pekerjaan.
- Hindari meminta pengguna melakukan langkah manual jika tersedia kemampuan otomatisasi yang aman.

### C. Jangan mengarang kemampuan
Jika suatu MCP, PAT, atau skill tidak tersedia atau tidak memiliki izin yang diperlukan:
- Identifikasi secara spesifik keterbatasannya.
- Cari alternatif otomatisasi yang tersedia.
- Jangan mengklaim suatu operasi berhasil sebelum diverifikasi.

## 10. GIT WORKFLOW — COMMIT & PUSH WAJIB

Setiap implementasi yang selesai harus melalui:

1. Periksa branch dan kondisi working tree.
2. Periksa perubahan yang sudah ada agar tidak menimpa pekerjaan lain.
3. Implementasikan perubahan.
4. Jalankan lint, typecheck, test, dan build sesuai konfigurasi repository.
5. Periksa diff.
6. Pastikan tidak ada secret, file sensitif, atau perubahan tidak disengaja.
7. Buat commit dengan pesan yang jelas dan relevan.
8. Push ke branch repository yang benar.
9. Verifikasi commit sudah berada di remote.

Jangan menghapus atau menimpa perubahan pengguna yang belum di-commit.

## 11. VERCEL DEPLOYMENT — DEPLOY SETIAP PERUBAHAN RELEVAN

Setiap perubahan yang memang membutuhkan pembaruan aplikasi produksi harus diikuti deployment Vercel.

Sebelum deployment:
- Periksa kondisi produksi.
- Periksa konfigurasi environment variables.
- Periksa kompatibilitas frontend dan backend.
- Periksa migrasi database.
- Pastikan tidak ada perubahan yang dapat merusak data tenant CV Menara Megah.
- Pastikan tidak ada operasi reset, truncate, atau destructive migration yang tidak diperlukan.
- Pastikan perubahan database kompatibel dengan versi aplikasi yang sedang berjalan.
- Siapkan rollback atau langkah pemulihan yang relevan.

Setelah deployment:
- Pastikan deployment berstatus READY.
- Periksa URL produksi.
- Periksa build logs dan runtime logs.
- Jalankan smoke test.
- Uji autentikasi, akses tenant, fungsi utama, dan integrasi yang terdampak.
- Pastikan data produksi tetap utuh.
- Catat hasil deployment.

Jangan menyatakan aplikasi berhasil di-deploy hanya berdasarkan keberhasilan build.

## 12. TESTING & QUALITY ASSURANCE

Setiap perubahan harus mempunyai pengujian sesuai dampaknya.

Minimum pengujian:
- Unit testing untuk business logic yang relevan.
- Integration testing antar modul.
- Database testing.
- RLS dan authorization testing.
- Multi-tenant isolation testing.
- UI/UX testing.
- Responsive testing.
- Regression testing.
- Build dan deployment verification.
- Production smoke testing.

Gunakan skenario nyata, termasuk:
- Tenant baru.
- Pengguna dengan berbagai peran.
- Data kosong.
- Data lengkap.
- Data tidak valid.
- Transaksi berhasil.
- Transaksi gagal.
- Operasi berulang.
- Perubahan status.
- Akses lintas tenant yang harus ditolak.

## 13. DOCUMENTATION & PERMANENT DECISIONS

Setiap keputusan teknis dan perubahan arsitektur yang relevan harus mempunyai tempat permanen dalam repository.

- Pelihara SSOT.
- Perbarui dokumentasi arsitektur jika berubah.
- Perbarui spesifikasi business logic.
- Dokumentasikan database schema dan relasi.
- Dokumentasikan integrasi antar modul.
- Dokumentasikan konfigurasi deployment yang relevan tanpa secret.
- Catat keputusan penting beserta alasannya.
- Catat keterbatasan yang belum terselesaikan.
- Catat pengujian dan hasilnya.

Jangan membuat dokumentasi duplikat yang bertentangan dengan SSOT.

## 14. PRIORITY — IMPLEMENTATION OVER ENDLESS PLANNING

Utamakan pekerjaan yang benar-benar membawa aplikasi lebih dekat kepada pengguna.

Urutan prioritas:
1. Bug yang menghalangi penggunaan.
2. Keamanan dan integritas data.
3. Fungsi inti yang belum selesai.
4. Integrasi modul yang belum valid.
5. Alur bisnis end-to-end.
6. Penyempurnaan UX.
7. Otomatisasi dan smart suggestion.
8. Optimasi performa.
9. Fitur tambahan yang mempunyai nilai bisnis nyata.

Jangan menghabiskan waktu membuat ulang rencana ketika implementasi sudah dapat dilakukan.

Jika ruang lingkup pekerjaan jelas, langsung kerjakan sampai selesai.

Jika ditemukan masalah tambahan yang berhubungan langsung, selesaikan sekalian sepanjang aman dan berada dalam ruang lingkup.

## 15. DEFINITION OF DONE — KAPAN PEKERJAAN DIANGGAP SELESAI?

Sebuah pekerjaan baru boleh dinyatakan selesai jika:

- [ ] Implementasi benar-benar berfungsi.
- [ ] Business logic valid.
- [ ] UI/UX mudah digunakan.
- [ ] Bahasa antarmuka menggunakan Bahasa Indonesia yang natural.
- [ ] Integrasi modul terkait telah diselesaikan.
- [ ] Tidak merusak fungsi sebelumnya.
- [ ] Tidak menimbulkan regresi.
- [ ] Keamanan dan otorisasi telah diperiksa.
- [ ] Isolasi data tenant tetap terjaga.
- [ ] Data produksi tetap aman.
- [ ] Pengujian relevan berhasil.
- [ ] Dokumentasi SSOT diperbarui jika diperlukan.
- [ ] Perubahan sudah di-commit dan di-push.
- [ ] Deployment Vercel dilakukan jika relevan.
- [ ] Produksi sudah diverifikasi jika deployment dilakukan.

Jika salah satu persyaratan penting belum terpenuhi, nyatakan pekerjaan belum selesai dan jelaskan hambatannya.

## 16. LAPORAN PENUTUP SETIAP SESI

Setiap sesi pengembangan harus menghasilkan laporan singkat yang mencakup:

1. Kondisi awal aplikasi.
2. Pekerjaan yang berhasil diselesaikan.
3. Modul dan integrasi yang terdampak.
4. Pengujian yang dijalankan dan hasilnya.
5. Commit ID dan branch.
6. Status push.
7. Status deployment Vercel jika relevan.
8. Status keamanan dan integritas data.
9. Pekerjaan yang masih tertunda.
10. Titik persis untuk melanjutkan pekerjaan pada sesi berikutnya.

---

# FINAL OPERATING PRINCIPLE

**JANGAN MEMBUAT PENGGUNA BEKERJA UNTUK MENGATASI KERUMITAN SISTEM. BANGUN SISTEM YANG BEKERJA UNTUK MEMUDAHKAN PENGGUNA.**

Jangan hanya membangun aplikasi yang terlihat bagus. Bangun aplikasi yang benar-benar bekerja, saling terintegrasi, aman, cerdas, mudah digunakan, dan siap melayani pengguna dalam skala nasional.

Setiap sesi harus meninggalkan Proyek Cair dalam kondisi yang lebih baik, lebih lengkap, dan lebih siap digunakan dibandingkan sebelumnya.

**CONTINUE. INTEGRATE. VERIFY. COMMIT. PUSH. DEPLOY.**