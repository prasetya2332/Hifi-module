# HiFi Lossless + LRCLIB (Mochy Music Module)

Backend serverless Vercel untuk **Mochy Music** yang menyediakan pencarian lagu, stream audio FLAC Lossless (cluster HiFi-API dengan auto-discovery + failover), dan lirik tersinkronisasi dari LRCLIB.

## Struktur Repositori
```text
.
├── .gitignore
├── package.json
├── vercel.json
├── README.md
└── api/
    └── index.js
```

## Cara Deploy ke Vercel
1. Unggah seluruh isi repositori ini ke GitHub.
2. Buka [vercel.com](https://vercel.com) -> **Add New Project**.
3. Pilih repositori GitHub ini lalu klik **Deploy** (tanpa perlu ubah pengaturan build atau install dependensi).
4. Setelah aktif, uji di browser dengan membuka:
   - `https://<project-anda>.vercel.app/manifest.json`
   - `https://<project-anda>.vercel.app/search?q=Get+Lucky`

## Cara Pasang di Mochy Music
1. Buka **Settings -> Modules -> Add Module**.
2. Tempel URL deployment Vercel Anda: `https://<project-anda>.vercel.app`.
3. Aktifkan modul dan uji pemutaran lagu beserta liriknya.
