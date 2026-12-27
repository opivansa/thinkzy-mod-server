# Thinkzy G5 Plus MOD — Server Verifikasi

Server kecil yang mengirim **kode verifikasi ke Telegram kamu** saat ada yang mau MOD,
dan memastikan tiap device hanya bisa MOD **1 kali**. Token bot & daftar device hanya
ada di server ini, **tidak** di dalam APK — jadi aman dari bongkar-APK.

## Alur
1. App menampilkan tombol "Minta Kode" → kirim `deviceId` ke server (`/request`).
2. Server membuat kode 6 digit, mengirimnya ke **Telegram kamu**, menyimpan sementara (10 menit).
3. Kamu memberikan kode itu ke pengguna (atau kamu sendiri yang pakai).
4. Pengguna mengetik kode → app kirim ke server (`/verify`).
5. Cocok → server menandai device **terpakai (1x)** → app membuka MOD, lalu terkunci permanen.
6. Device yang sudah terpakai akan **selalu ditolak**, bahkan setelah install ulang APK.

## 1. Buat bot Telegram
1. Buka Telegram, chat **@BotFather** → `/newbot` → ikuti langkahnya.
2. Salin **token**-nya (contoh `1234567890:AAE...`). Ini `BOT_TOKEN`.

## 2. Ambil chat id kamu (OWNER_CHAT_ID)
1. Chat dulu botmu (kirim "halo") supaya bot boleh mengirim pesan ke kamu.
2. Buka di browser: `https://api.telegram.org/bot<TOKEN>/getUpdates`
3. Cari `"chat":{"id":...}` → angka itu `OWNER_CHAT_ID`.
   (Atau chat **@userinfobot** untuk lihat id kamu.)

## 3. Buat APP_KEY
Kunci acak yang HARUS sama dengan yang ditanam di APK. Contoh membuat:
```
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```
Beritahu nilai ini ke saya supaya ditanam di APK.

## 4. Jalankan server
Butuh Node.js 18+.
```
set BOT_TOKEN=...        (Windows: gunakan "set"; Linux/Mac: export)
set OWNER_CHAT_ID=...
set APP_KEY=...
node server.js
```
Atau pakai file `.env` (lihat `.env.example`) + loader apa pun, atau isi env di panel hosting.

## 5. Buat server bisa diakses dari internet (HP)
Pilih salah satu:
- **Render / Railway / Fly.io (gratis-an, selalu online)** — deploy folder ini, set
  environment variable `BOT_TOKEN`, `OWNER_CHAT_ID`, `APP_KEY`. Dapat URL publik `https://...`.
- **Cloudflare Tunnel (untuk uji dari PC)** — jalankan `node server.js` lalu:
  ```
  cloudflared tunnel --url http://localhost:8080
  ```
  Akan muncul URL `https://xxxx.trycloudflare.com`. (URL ini berubah tiap jalan;
  untuk dipakai publik jangka panjang, pakai hosting yang selalu online.)

URL publik itulah yang saya tanam di APK sebagai `SERVER_URL`.

## Endpoint (ringkas)
- `GET /health` → cek hidup.
- `POST /request` header `X-App-Key`, body `{deviceId, label}` → kirim kode ke Telegram.
- `POST /verify` header `X-App-Key`, body `{deviceId, code}` → verifikasi; sukses menandai 1x.

## Reset sebuah device (kalau perlu mengizinkan ulang)
Hentikan server, buka `data.json`, hapus entri device di bagian `"used"`, jalankan lagi.
