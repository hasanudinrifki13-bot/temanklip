import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('feed wajib login dan profil wajib lengkap sebelum share', () => {
  const posts = read('src/pages/api/posts.ts');
  assert.match(posts, /Masuk dulu untuk melihat feed/);
  assert.match(posts, /profile_completed_at/);
  assert.match(posts, /has_more/);
});

test('domain platform tidak memakai suffix longgar', () => {
  const db = read('src/lib/db.ts');
  assert.match(db, /host\.endsWith\(`\.\$\{domain\}`\)/);
  assert.doesNotMatch(db, /host\.includes\('shopee\.'\)/);
});

test('login sederhana, password toggle, dan lupa password tersedia', () => {
  const masuk = read('src/pages/masuk.astro');
  assert.doesNotMatch(masuk, /Portal member/);
  assert.match(masuk, /data-password-toggle="loginPassword"/);
  assert.match(masuk, /Lupa password\?/);
  assert.match(masuk, /\/api\/auth\/reset/);
});

test('PBKDF2 tidak melewati batas Cloudflare Workers', () => {
  const db = read('src/lib/db.ts');
  const login = read('src/pages/api/auth/login.ts');
  assert.match(db, /PASSWORD_PBKDF2_ITERATIONS = 100_000/);
  assert.doesNotMatch(db, /120_000|120000/);
  assert.doesNotMatch(login, /120000/);
});

test('rate limit pendaftaran dihitung setelah validasi dan hashing', () => {
  const register = read('src/pages/api/auth/register.ts');
  assert.ok(register.indexOf('await hashPassword(password)') < register.indexOf("checkRateLimit(db, request, 'register-v2'"));
  assert.doesNotMatch(register, /checkRateLimit\(db, request, 'register', email, 5/);
});

test('sesi admin dapat dicabut dan laporan selesai tidak dibuka lagi', () => {
  assert.match(read('src/lib/admin-auth.ts'), /admin_sessions/);
  assert.match(read('src/pages/api/report.ts'), /tidak dapat dibuka lagi/);
});

test('share pertama memakai first_post_cost dan berikutnya post_cost', () => {
  const posts = read('src/pages/api/posts.ts');
  assert.match(posts, /const cost = isFirstPost \? settings\.first_post_cost : settings\.post_cost;/);
  assert.match(posts, /if \(balance < cost\)/);
  assert.match(posts, /INSERT INTO point_ledger\(id, user_id, amount, kind, status, reference_id, idempotency_key, note, created_at\)/);
  assert.match(posts, /-cost, postId, `post-cost:\$\{postId\}`/);
  assert.match(posts, /balance: balance - cost/);
  const app = read('src/pages/app.astro');
  assert.match(app, /Share link pertama/);
  assert.match(app, /first_post_cost/);
  assert.match(app, /submitButton\.disabled = true/);
});

test('tampilan HP tidak overflow horizontal', () => {
  const css = read('src/styles/global.css');
  assert.match(css, /html, body \{ overflow-x: hidden; overflow-x: clip; \}/);
  assert.match(css, /\.landing-hero, \.points-section \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /\.preview-nav span \{ min-width: 0;/);
  assert.match(css, /\.hero-preview \{ width: 100%; max-width: 100%;/);
  assert.match(css, /\.landing-header \.brand > span \{ display: block;/);
  assert.match(css, /\.landing-header \.brand > span > span \{ display: none; \}/);
  const landing = read('src/pages/index.astro');
  assert.match(landing, /id="landingLogin" href="\/masuk">Masuk<\/a>/);
  assert.doesNotMatch(landing, /landingRegister/);
});


test('platform pendaftaran mengunci tugas feed dan profil publik tersedia', () => {
  const masuk = read('src/pages/masuk.astro');
  const register = read('src/pages/api/auth/register.ts');
  const posts = read('src/pages/api/posts.ts');
  const feedback = read('src/pages/api/feedback.ts');
  assert.match(masuk, /id="registerPlatform"/);
  assert.match(masuk, /id="registerProfileUrl"/);
  assert.match(register, /social_platform, social_profile_url/);
  assert.match(posts, /platformSlug\(user\.social_platform\)/);
  assert.match(feedback, /Tugasmu mengikuti platform utama/);
  assert.match(read('src/pages/kreator/[username].astro'), /Profil publik kreator/);
});

test('akun hanya dapat dihapus permanen setelah diblokir', () => {
  const adminApi = read('src/pages/api/admin.ts');
  const admin = read('src/pages/admin.astro');
  assert.match(adminApi, /action === 'user_delete'/);
  assert.ok(adminApi.includes("String(user.status) !== 'blocked'"));
  assert.match(admin, /data-user-delete/);
  assert.match(admin, /Ketik HAPUS/);
});

test('cron memperbarui sesi tanpa menunggu request pengguna', () => {
  assert.match(read('cloudflare.config.ts'), /triggers\.scheduled/);
  assert.match(read('src/worker.ts'), /async scheduled/);
  assert.match(read('src/worker.ts'), /refreshScheduledPosts/);
});
