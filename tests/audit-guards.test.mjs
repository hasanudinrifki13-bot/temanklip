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
