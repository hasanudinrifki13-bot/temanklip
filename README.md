# TemanKlip

Website komunitas kreator berbasis **Astro + Turso/libSQL** untuk TikTok, Facebook Reels, YouTube Shorts, dan Shopee Video.

Struktur halaman:

- `/` — halaman utama penjelasan fungsi, alur penggunaan, sistem poin, dan aturan. Tidak ada feed operasional di halaman ini.
- `/masuk` — login member yang sudah diterima dan formulir pendaftaran manual yang menunggu verifikasi admin.
- `/app` — halaman operasi setelah login: beranda member, feed scroll, share link, videoku, feedback masuk, dan poin.
- `/admin` — panel pengelola komunitas; admin masuk melalui form login yang sama di `/masuk`.

Fitur utama:

- Feed scroll vertikal satu video per layar.
- Feed tugas mengikuti platform utama member dan dapat difilter berdasarkan niche.
- Pendaftaran manual hanya dengan nama, username, email, WhatsApp, catatan, dan password.
- Saat daftar, member memilih platform utama, niche, dan link/nama profil. Setelah login, platform dapat diganti dari Profil dan tugas feed langsung menyesuaikan. Profil publik tersedia di `/kreator/[username]`.
- Akun baru berstatus `pending`; admin menerima atau menolak dari panel `/admin`. Akun pending/ditolak tidak bisa masuk.
- Poin selamat datang diberikan hanya setelah pendaftaran diterima admin.
- Login Google/OTP tidak ditampilkan untuk saat ini; kode provider lama tetap tunduk pada verifikasi admin bila diaktifkan kembali.
- Poin selamat datang.
- Feedback terstruktur berdasarkan aspek video.
- Poin hanya untuk feedback spesifik, bukan klik/like/follow eksternal.
- Share link pertama memakai `first_post_cost` (default 20, sama dengan poin selamat datang), berikutnya memakai `post_cost` (default 50). Keduanya dan `daily_post_limit` dapat diatur admin; poin langsung dipotong dan tercatat di ledger.
- Video yang sama boleh dimasukkan lagi tanpa larangan duplikat dan tanpa cooldown.
- Batas feedback harian dan batas poin dari kreator yang sama.
- Ledger poin di database.
- Laporan video dan penyembunyian otomatis setelah 3 laporan terbuka.
- Panel admin untuk pengaturan poin, kelola sesi tampil, moderasi postingan, laporan, dan status pengguna.
- Sesi tampil berulang setiap hari (WIB): admin mengatur nama, jam mulai, jam selesai, kuota, dan status aktif. Member memilih sesi saat share link; postingan terjadwal otomatis tampil pada jam mulai dan berhenti pada jam selesai melalui Cloudflare Cron setiap menit, dan sesi penuh tidak dapat dipilih. Default awal: Sesi 1 09.00–11.00 kuota 20, Sesi 2 13.00–15.00 kuota 20, Sesi 3 19.00–21.00 kuota 30.
- Embed resmi YouTube/TikTok/Facebook bila tersedia; Shopee memakai tombol buka asli.

## Environment variable

Buat file `.env` untuk script cek/init Turso, lalu salin isinya ke `.dev.vars` untuk server lokal Astro + Cloudflare. Di Cloudflare production, atur sebagai secret:

```env
TURSO_DATABASE_URL=libsql://nama-database-organisasi.turso.io
TURSO_AUTH_TOKEN=token-turso-kamu
ADMIN_USERNAME=admin
ADMIN_PASSWORD=password-admin-yang-kuat
SESSION_SECRET=string-acak-panjang
GOOGLE_CLIENT_ID=client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=client-secret-google
RESEND_API_KEY=api-key-resend
EMAIL_FROM=TemanKlip <noreply@mail.domainkamu.com>
```

Jangan commit `.env` atau `.dev.vars`, dan jangan menaruh token Turso, Google Client Secret, atau Resend API Key di kode/chat. File `cloudflare.config.ts` hanya mendeklarasikan nama secret, bukan nilainya.

### Menyiapkan login Google

1. Buka Google Cloud Console, buat project, lalu **APIs & Services → OAuth consent screen**.
2. Buat **OAuth Client ID** tipe **Web application**.
3. Tambahkan Authorized redirect URI lokal:
   - `http://127.0.0.1:4321/api/auth/google/callback`
   - `http://localhost:4321/api/auth/google/callback` bila kamu membuka situs lewat localhost.
4. Setelah deploy, tambahkan juga `https://domainkamu.com/api/auth/google/callback`.
5. Salin Client ID dan Client Secret ke `.env` serta `.dev.vars` lokal, atau ke Cloudflare Secrets saat production.

Untuk lokal di Windows, helper berikut meminta Client ID dan Client Secret secara tersembunyi lalu menulis `.env` dan `.dev.vars` tanpa mengirim secret ke chat:

```powershell
powershell -ExecutionPolicy Bypass -File D:\temanklip\scripts\setup-google-login.ps1
```

TemanKlip hanya meminta scope dasar `openid email profile`.

### Menyiapkan OTP email

1. Buat akun Resend dan verifikasi domain pengirim, idealnya subdomain seperti `mail.domainkamu.com`.
2. Buat API Key dengan akses pengiriman.
3. Isi `RESEND_API_KEY` dan `EMAIL_FROM`, misalnya `TemanKlip <noreply@mail.domainkamu.com>`.
4. OTP berlaku 10 menit, hanya sekali pakai, maksimal 5 percobaan, dan kirim ulang dibatasi 60 detik.

Untuk lokal di Windows, jalankan helper yang meminta API key secara tersembunyi lalu menulis `.env` dan `.dev.vars` tanpa mengirim secret ke chat:

```powershell
powershell -ExecutionPolicy Bypass -File D:\temanklip\scripts\setup-otp-email.ps1
```

Mode tes memakai `TemanKlip <onboarding@resend.dev>` dan hanya dapat mengirim OTP ke email akun Resend pemilik. Mode publik harus memakai domain sendiri yang sudah terverifikasi.

Jika konfigurasi Google/OTP belum lengkap, tombol terkait tampil nonaktif dengan penjelasan di halaman `/masuk`; login username lama tetap tersedia untuk akun lama.

> Jika token pernah dikirim lewat chat, buat token baru di Turso dan cabut token lama sebelum website dipakai publik.

## Menjalankan lokal

```bash
npm install
npm run init:turso
npm run check:turso
bun run dev -- --host 127.0.0.1 --port 4321
```

Buka `http://127.0.0.1:4321` untuk halaman penjelasan, lalu daftar/masuk untuk membuka `http://127.0.0.1:4321/app`.

Database dan tabel dibuat otomatis saat request pertama. Empat kartu contoh akan dibuat hanya jika tabel postingan masih kosong. Kartu contoh tidak memberi poin feedback.

## Deploy ke Cloudflare

Proyek ini memakai Astro server output dengan adapter Cloudflare.

1. Push folder ini ke GitHub.
2. Buat project Cloudflare Workers/Pages dari repo tersebut.
3. Build command: `npm run build`.
4. Atur environment variable:
   - `TURSO_DATABASE_URL`
   - `TURSO_AUTH_TOKEN`
   - `ADMIN_PASSWORD`
   - `SESSION_SECRET`
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `RESEND_API_KEY`
   - `EMAIL_FROM`
5. Deploy ulang setelah environment variable disimpan.
6. Buka website, lalu masuk dari `/masuk` memakai username `admin` dan `ADMIN_PASSWORD`; sistem otomatis mengarahkan admin ke `/admin`, sedangkan member diarahkan ke `/app`.

Jika memakai Wrangler langsung:

```bash
npm install
npm run build
npx wrangler deploy
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN
npx cf deploy --secrets-file .secrets
npx wrangler secret put SESSION_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
```

Setelah secret ditambahkan, deploy ulang bila Cloudflare memintanya.

## Struktur

- `src/pages/index.astro` — halaman utama penjelasan fungsi dan alur.
- `src/pages/masuk.astro` — login/daftar member.
- `src/pages/app.astro` — portal operasi setelah login dan feed scroll.
- `src/pages/admin.astro` — panel admin.
- `src/pages/api/` — auth, feed, posting, feedback, laporan, admin.
- `src/lib/db.ts` — koneksi Turso, skema database, session, parser link, dan helper poin.
- `src/styles/global.css` — desain TemanKlip.

## Catatan keamanan

- Login Google memakai Authorization Code + PKCE, state, nonce, dan verifikasi tanda tangan ID token.
- OTP email disimpan sebagai HMAC hash, bukan kode asli.
- Password akun lama tetap disimpan dengan PBKDF2.
- Session token disimpan dalam bentuk hash di Turso.
- Poin dicatat sebagai ledger, bukan angka saldo yang bisa diubah browser.
- Aktivitas di aplikasi eksternal tidak dijadikan dasar poin karena tidak bisa diverifikasi secara andal.
- Untuk skala lebih besar, tambahkan Turnstile, verifikasi email, dan rate limit Cloudflare.

### Profil dan password admin

Admin dan member memakai satu form login di `/masuk`; tidak ada panel login admin terpisah. Username awal admin adalah `admin` dan dapat diganti dari Profil Admin. Jika username/password admin benar, sistem membuka `/admin`; akun member membuka `/app`. Tab **Profil Admin** di `/admin` dapat mengubah username, nama, jabatan/peran, email, WhatsApp, bio, dan foto profil. Foto dikecilkan otomatis menjadi persegi 512×512 sebelum disimpan di Turso.

Password admin juga dapat diganti dari tab tersebut dengan memasukkan password saat ini. Setelah diganti, password hash di Turso menggantikan `ADMIN_PASSWORD` dari environment untuk login berikutnya. Jika password baru lupa, pemilik database dapat menghapus setting `admin_username`, `admin_password_hash`, dan `admin_password_version` dari tabel `settings` di Turso agar login kembali memakai `ADMIN_PASSWORD`.


### Deploy ke Cloudflare Workers

TemanKlip memakai `@astrojs/cloudflare` v15, jadi deploy-nya ke **Cloudflare Workers**, bukan Cloudflare Pages. Adapter ini tidak menghasilkan folder `dist`; hasil build berada di `.cloudflare/output/v1`. Karena itu, project Pages yang mencari output directory `dist` akan gagal dengan pesan `Output directory "dist" not found`.

Pengaturan Workers Builds dari GitHub:

- Build command: `npm run build`
- Deploy command: `npx cf deploy --prebuilt`
- Root directory: kosong / `/`
- Jangan isi output directory `dist` seperti Pages.

Secret production yang wajib diatur di Cloudflare Worker: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_PASSWORD`, dan `SESSION_SECRET`. Secret Google/Resend hanya diperlukan bila login Google/OTP diaktifkan lagi; saat itu tambahkan kembali binding `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, dan `EMAIL_FROM` ke `cloudflare.config.ts`. Username admin awal tetap `admin` dan diganti dari Profil Admin, jadi `ADMIN_USERNAME` tidak wajib diatur.


## Keamanan dan operasional

- Feed `/api/posts` wajib login; member wajib melengkapi profil sebelum share link.
- Domain video divalidasi persis/subdomain resmi; domain mirip seperti `fakeyoutube.com` ditolak.
- Login, pendaftaran, dan reset password memakai rate limit. Sesi admin disimpan di database dan dicabut saat logout/ganti username/ganti password.
- Admin dapat menyembunyikan kartu contoh dari Pengaturan Poin, menyesuaikan poin dengan alasan, membuat kode reset password member, mencari/filter/pagination data, dan melihat riwayat aktivitas admin.
- Member mempunyai notifikasi, riwayat poin, ganti password, keluar dari semua perangkat, serta lupa password melalui kode sekali pakai dari admin via WhatsApp terdaftar.
- Halaman `/syarat`, `/privasi`, dan `/aturan` tersedia.
- Health check: `GET /api/health` (hubungkan ke UptimeRobot/monitoring eksternal).
- Backup manual: `npm run backup` menghasilkan JSON di `backups/` (folder ini diabaikan Git). Jadwalkan backup berkala dan simpan salinannya di tempat aman.
- Test penjaga audit: `npm test`.
- Sebelum publik: rotasi token Turso yang pernah terkirim di chat, isi secret Cloudflare Workers, matikan kartu contoh bila komunitas sudah berjalan, lalu uji dari domain produksi.
