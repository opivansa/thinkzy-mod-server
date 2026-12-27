'use strict';
/*
 * Thinkzy G5 Plus MOD — server verifikasi aktivasi (STATELESS).
 *
 * Alur:
 *  - Aplikasi (GateActivity) minta kode    -> POST /request  {deviceId, label}
 *      server hitung kode 8 digit (HMAC rahasia server + deviceId + jendela waktu),
 *      lalu kirim ke pemilik via Telegram. TIDAK ada penyimpanan.
 *  - Aplikasi kirim kode yang diketik user  -> POST /verify  {deviceId, code}
 *      server hitung ulang kode utk jendela sekarang & sebelumnya; cocok -> {ok:true}.
 *
 * Kode berganti tiap CODE_TTL_MS (default 10 menit). Karena ditandatangani dengan
 * CODE_SECRET yang HANYA ada di server (tidak di APK), pengguna tak bisa membuat
 * kode sendiri — pemilik tetap yang memegang kode.
 *
 * Stateless => jalan di serverless (Vercel) maupun server biasa. Tanpa dependency.
 * Rute & struktur sengaja dipertahankan (http.createServer) agar kompatibel di Vercel.
 */

const http = require('http');
const https = require('https');
const crypto = require('crypto');

// ---- Konfigurasi dari environment ----
const PORT = parseInt(process.env.PORT || '8080', 10);
const BOT_TOKEN = process.env.BOT_TOKEN || '';          // dari @BotFather
const OWNER_CHAT_ID = process.env.OWNER_CHAT_ID || '';   // chat id pemilik
const APP_KEY = process.env.APP_KEY || '';              // kunci anti-spam, sama dgn di APK
const CODE_SECRET = process.env.CODE_SECRET || '';       // RAHASIA SERVER (bukan di APK)
const CODE_TTL_MS = parseInt(process.env.CODE_TTL_MS || '600000', 10); // 10 menit
const DIGITS = 8;

function windowNow() { return Math.floor(Date.now() / CODE_TTL_MS); }
function safeId(s) { return String(s || '').replace(/[^A-Za-z0-9_.:-]/g, '').slice(0, 64); }

function codeFor(deviceId, win) {
  const mac = crypto.createHmac('sha256', CODE_SECRET).update(deviceId + ':' + win).digest();
  const n = mac.readUInt32BE(0) % (10 ** DIGITS);
  return String(n).padStart(DIGITS, '0');
}

function sendTelegram(text) {
  return new Promise((resolve) => {
    if (!BOT_TOKEN || !OWNER_CHAT_ID) return resolve(false);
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
    if (req.body && typeof req.body === 'object') return resolve(req.body); // Vercel kadang sudah parse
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

const handler = async (req, res) => {
  const url = (req.url || '').split('?')[0];

  if (req.method === 'GET' && (url === '/' || url === '/health')) {
    return json(res, 200, { ok: true, service: 'thinkzy-mod-server', mode: 'stateless' });
  }

  if (req.method === 'POST' && (url === '/request' || url === '/verify')) {
    if ((req.headers['x-app-key'] || '') !== APP_KEY || !APP_KEY) {
      return json(res, 401, { ok: false, error: 'unauthorized' });
    }
    if (!CODE_SECRET) return json(res, 500, { ok: false, error: 'server_misconfig' });
    const body = await readJson(req);
    if (!body) return json(res, 400, { ok: false, error: 'bad_request' });
    const deviceId = safeId(body.deviceId);
    if (!deviceId) return json(res, 400, { ok: false, error: 'no_device' });

    if (url === '/request') {
      const code = codeFor(deviceId, windowNow());
      const label = safeId(body.label) || deviceId;
      const ttlMin = Math.round(CODE_TTL_MS / 60000);
      const sent = await sendTelegram(
        `🔐 <b>Permintaan MOD — Thinkzy G5 Plus</b>\n\nDevice: <code>${label}</code>\nKode verifikasi: <b>${code}</b>\n\nBerlaku ~${ttlMin} menit. Berikan kode ini hanya bila kamu mengizinkan MOD ini.`
      );
      if (!sent) return json(res, 502, { ok: false, error: 'telegram_failed' });
      return json(res, 200, { ok: true, sent: true, ttlMs: CODE_TTL_MS });
    }

    if (url === '/verify') {
      const code = String(body.code || '').trim();
      const w = windowNow();
      const ok = code.length === DIGITS && (code === codeFor(deviceId, w) || code === codeFor(deviceId, w - 1));
      if (ok) {
        sendTelegram(`✅ Kode terverifikasi untuk device <code>${deviceId}</code>. MOD dibuka.`);
        return json(res, 200, { ok: true, verified: true });
      }
      return json(res, 200, { ok: false, error: 'wrong' });
    }
  }

  json(res, 404, { ok: false, error: 'not_found' });
};

// Server biasa (lokal / host non-serverless). Di Vercel, modul ini tetap dilayani
// lewat http.createServer yang sama seperti versi sebelumnya.
const server = http.createServer(handler);
server.listen(PORT, () => console.log(`[thinkzy-mod-server] stateless, listening on :${PORT}`));

// Juga diekspor sebagai handler, agar kompatibel bila platform memanggil fungsi langsung.
module.exports = handler;
