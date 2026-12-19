# CatatDuit — Bot Telegram Pencatat Keuangan

Bot pribadi untuk mencatat pemasukan dan pengeluaran lewat chat Telegram
dengan bahasa sehari-hari, lengkap dengan rekap, anggaran, dan ekspor CSV.

Contoh catat:

- `keluar 20 ribu makan siang`
- `makan 15000`
- `masuk 500rb dari ibu`
- `gaji 2jt`
- `bayar kos 800.000`
- `transport 10k bensin`

Perintah: `/start`, `/help`, `/menu`, `/rekap` (`hari`/`minggu`/`bulan`),
`/terakhir`, `/hapus <nomor>`, `/saldo`, `/anggaran`, `/ekspor`, `/reset`.
Data tiap pengguna terpisah dan hanya bisa dilihat pemiliknya.

## Cara memasang

### 1. Buat bot di BotFather

1. Buka **@BotFather** di Telegram, kirim `/newbot`.
2. Beri nama tampilan, misalnya `CatatDuit`.
3. Beri username berakhiran `bot`, misalnya `catatduit_bagus_bot`.
4. Salin tokennya. **Jangan kirim token ke chat mana pun.**

### 2. Buat repo GitHub dan upload proyek ini

Buat repo baru (private disarankan), lalu upload isi folder ini.

### 3. Deploy ke Vercel

1. Di **vercel.com**, import repo tersebut sebagai proyek baru.
2. Di **Settings → Environment Variables**, isi:
   - `TELEGRAM_BOT_TOKEN` — token dari BotFather
   - `WEBHOOK_SECRET` — kata rahasia buatanmu sendiri
   - `OWNER_TELEGRAM_ID` — ID Telegram-mu (opsional, untuk `/pengguna`)
   - `CRON_SECRET` — kata rahasia untuk pengingat malam (opsional)
   - `GROQ_API_KEY` — opsional, membantu membaca catatan yang rumit
3. Tambahkan database gratis: **Storage → Create Database → Upstash Redis**
   (Free, region Singapore), hubungkan ke proyek ini. Vercel otomatis
   memasang `KV_REST_API_URL` dan `KV_REST_API_TOKEN`.
   Tanpa database bot tetap jalan, tetapi data hilang saat server restart.
4. Deploy, tunggu status **Ready**.

### 4. Pasang webhook

Buka di browser (ganti dengan domain dan kata rahasiamu):

```
https://proyekmu.vercel.app/api/setup?secret=WEBHOOK_SECRET_KAMU
```

Kalau muncul `{"ok":true,...}`, buka botmu di Telegram dan kirim `/start`.

### 5. Pengingat malam (opsional)

`vercel.json` sudah menjadwalkan `/api/cron` tiap hari pukul 21.00 WIB
(14.00 UTC) untuk pengingat catat dan rekap hari itu. Cron Vercel
memanggil endpoint ini otomatis; pastikan `CRON_SECRET` terisi.
Alternatif gratis: buat job harian di **cron-job.org** yang membuka
`https://proyekmu.vercel.app/api/cron?secret=CRON_SECRET_KAMU`.

## Catatan

- Ekspor berupa file CSV yang bisa dibuka dan diolah di Excel/Google Sheets.
- Zona waktu memakai Asia/Jakarta.
- Nominal divalidasi harus lebih dari 0 dan masuk akal.
