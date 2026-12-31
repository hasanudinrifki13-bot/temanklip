# TemanKlip

Website komunitas kreator berbasis **Astro + Turso/libSQL** untuk TikTok, Facebook Reels, YouTube Shorts, dan Shopee Video.

Struktur halaman:

- `/` — halaman utama penjelasan fungsi, alur penggunaan, sistem poin, dan aturan. Tidak ada feed operasional di halaman ini.
- `/masuk` — login member yang sudah diterima dan formulir pendaftaran manual yang menunggu verifikasi admin.
- `/app` — halaman operasi setelah login: beranda member, feed scroll, share link, videoku, feedback masuk, dan poin.
- `/admin` — panel pengelola komunitas dengan password admin terpisah.

Fitur utama:

- Feed scroll vertikal satu video per layar.
- Filter platform dan niche.
- Pendaftaran manual hanya dengan nama, username, email, WhatsApp, catatan, dan password.
- Setelah diterima dan login, member melengkapi profil: platform utama, niche, dan link akun video. Share link dibuka setelah profil lengkap.
- Akun baru berstatus `pending`; admin menerima atau menolak dari panel `/admin`. Akun pending/ditolak tidak bisa masuk.
- Poin selamat datang diberikan hanya setelah pendaftaran diterima admin.
- Login Google/OTP tidak ditampilkan untuk saat ini; kode provider lama tetap tunduk pada verifikasi admin bila diaktifkan kembali.
- Poin selamat datang.
- Feedback terstruktur berdasarkan aspek video.
- Poin hanya untuk feedback spesifik, bukan klik/like/follow eksternal.
- Share link pertama gratis, berikutnya memakai poin.
- Video yang sama boleh dimasukkan lagi tanpa larangan duplikat dan tanpa cooldown.
- Batas feedback harian dan batas poin dari kreator yang sama.
- Ledger poin di database.
- Laporan video dan penyembunyian otomatis setelah 3 laporan terbuka.
- Panel admin untuk pengaturan poin, moderasi postingan, laporan, dan status pengguna.
- Embed resmi YouTube/TikTok/Facebook bila tersedia; Shopee memakai tombol buka asli.

## Environment variable

Buat file `.env` untuk script cek/init Turso, lalu salin isinya ke `.dev.vars` untuk server lokal Astro + Cloudflare. Di Cloudflare production, atur sebagai secret:

```env
TURSO_DATABASE_URL=libsql://nama-database-organisasi.turso.io
TURSO_AUTH_TOKEN=token-turso-kamu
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
6. Buka website, daftar akun pertama, lalu masuk `/admin` dengan `ADMIN_PASSWORD`.

Jika memakai Wrangler langsung:

```bash
npm install
npm run build
npx wrangler deploy
npx wrangler secret put TURSO_DATABASE_URL
npx wrangler secret put TURSO_AUTH_TOKEN
npx wrangler secret put ADMIN_PASSWORD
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
