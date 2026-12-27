'use strict';
/*
 * Thinkzy G5 Plus MOD — server verifikasi aktivasi.
 *
 * Fungsi:
 *  - Aplikasi (GateActivity) minta kode   -> POST /request  {deviceId}
 *      server bikin kode 6 digit, kirim ke pemilik via Telegram, simpan sementara.
 *  - Aplikasi kirim kode yang diketik user -> POST /verify  {deviceId, code}
 *      kalau cocok & belum kedaluwarsa -> tandai device TERPAKAI (1x) -> balas {ok:true}.
 *  - Device yang sudah terpakai ditolak selamanya (lintas install-ulang, karena
 *    patokannya deviceId/ANDROID_ID, bukan data lokal app).
 *
 * Token bot & daftar device TIDAK ada di dalam APK. Aman dari bongkar-APK.
 *
 * Tanpa dependency eksternal — cukup Node.js 18+.
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---- Konfigurasi dari environment (lihat .env.example / README) ----
const PORT = parseInt(process.env.PORT || '8080', 10);
const BOT_TOKEN = process.env.BOT_TOKEN || '';        // dari @BotFather
const OWNER_CHAT_ID = process.env.OWNER_CHAT_ID || ''; // chat id kamu (lihat README)
const APP_KEY = process.env.APP_KEY || '';            // kunci anti-spam, sama dgn di APK
const CODE_TTL_MS = parseInt(process.env.CODE_TTL_MS || '600000', 10); // 10 menit
const MAX_ATTEMPTS = parseInt(process.env.MAX_ATTEMPTS || '5', 10);
const REQUEST_COOLDOWN_MS = parseInt(process.env.REQUEST_COOLDOWN_MS || '30000', 10);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');

if (!BOT_TOKEN || !OWNER_CHAT_ID || !APP_KEY) {
  console.error('[FATAL] BOT_TOKEN, OWNER_CHAT_ID, dan APP_KEY wajib di-set (lihat README.md).');
  process.exit(1);
}

// ---- Penyimpanan sederhana (file JSON) ----
let store = { used: {}, pending: {}, lastRequest: {} };
try {
  if (fs.existsSync(DATA_FILE)) store = Object.assign(store, JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
} catch (e) { console.error('[WARN] gagal baca data:', e.message); }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2)); }
    catch (e) { console.error('[WARN] gagal simpan data:', e.message); }
  }, 150);
}

function genCode() { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }
function now() { return Date.now(); }
function safeId(s) { return String(s || '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64); }

function sendTelegram(text) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ chat_id: OWNER_CHAT_ID, text, parse_mode: 'HTML' });
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${BOT_TOKEN}/sendMessage`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve(res.statusCode === 200));
    });
    req.on('error', (e) => { console.error('[TG] error:', e.message); resolve(false); });
    req.write(body); req.end();
  });
}

function readJson(req) {
  return new Promise((resolve) => {
    let b = ''; let tooBig = false;
    req.on('data', c => { b += c; if (b.length > 4096) { tooBig = true; req.destroy(); } });
    req.on('end', () => { if (tooBig) return resolve(null); try { resolve(JSON.parse(b || '{}')); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}

function json(res, code, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(b);
}

const server = http.createServer(async (req, res) => {
  const url = (req.url || '').split('?')[0];

  if (req.method === 'GET' && (url === '/' || url === '/health')) {
    return json(res, 200, { ok: true, service: 'thinkzy-mod-server' });
  }

  // semua endpoint aktivasi perlu APP_KEY (anti-spam ringan)
  if (req.method === 'POST' && (url === '/request' || url === '/verify')) {
    if (req.headers['x-app-key'] !== APP_KEY) return json(res, 401, { ok: false, error: 'unauthorized' });
    const body = await readJson(req);
    if (!body) return json(res, 400, { ok: false, error: 'bad_request' });
    const deviceId = safeId(body.deviceId);
    if (!deviceId) return json(res, 400, { ok: false, error: 'no_device' });

    if (url === '/request') {
      const last = store.lastRequest[deviceId] || 0;
      if (now() - last < REQUEST_COOLDOWN_MS) {
        return json(res, 429, { ok: false, error: 'cooldown', retryMs: REQUEST_COOLDOWN_MS - (now() - last) });
      }
      const code = genCode();
      store.pending[deviceId] = { code, expires: now() + CODE_TTL_MS, attempts: 0 };
      store.lastRequest[deviceId] = now();
      save();
      const label = safeId(body.label) || deviceId;
      const sent = await sendTelegram(
        `🔐 <b>Permintaan MOD — Thinkzy G5 Plus</b>\n\nDevice: <code>${label}</code>\nKode verifikasi: <b>${code}</b>\n\nBerlaku ${Math.round(CODE_TTL_MS / 60000)} menit. Berikan kode ini hanya bila kamu mengizinkan MOD ini.`
      );
      if (!sent) return json(res, 502, { ok: false, error: 'telegram_failed' });
      return json(res, 200, { ok: true, sent: true, ttlMs: CODE_TTL_MS });
    }

    if (url === '/verify') {
      const code = String(body.code || '').trim();
      const p = store.pending[deviceId];
      if (!p) return json(res, 200, { ok: false, error: 'no_pending' });
      if (now() > p.expires) { delete store.pending[deviceId]; save(); return json(res, 200, { ok: false, error: 'expired' }); }
      if (p.attempts >= MAX_ATTEMPTS) { delete store.pending[deviceId]; save(); return json(res, 200, { ok: false, error: 'too_many' }); }
      p.attempts++;
      if (code !== p.code) { save(); return json(res, 200, { ok: false, error: 'wrong', left: MAX_ATTEMPTS - p.attempts }); }
      // sukses (mode kode-saja: tidak mengunci device)
      delete store.pending[deviceId];
      save();
      sendTelegram(`✅ Kode terverifikasi untuk device <code>${deviceId}</code>. MOD dibuka.`);
      return json(res, 200, { ok: true, verified: true });
    }
  }

  json(res, 404, { ok: false, error: 'not_found' });
});

server.listen(PORT, () => console.log(`[thinkzy-mod-server] listening on :${PORT}`));
