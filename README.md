# Booket

Butuh Node.js 22.13 atau lebih baru. Tidak perlu `npm install`.

## Menjalankan (sandbox)
1. Daftar di dashboard Midtrans, pilih lingkungan Sandbox, salin **Server Key**.
2. Salin `.env.example` menjadi `.env`, isi Server Key.
3. `npm start`, buka http://localhost:3000
4. Bayar memakai simulator Midtrans.
5. Lihat pesanan: `npm run pesanan`

## Mengganti foto
Taruh foto di `public/foto/` dengan nama `1.jpg` sampai `6.jpg` (sesuai nomor produk di `server.js`)
dan `hero.jpg` untuk foto utama. Format JPG, nama huruf kecil, ideal rasio 4:5 (mis. 800x1000).
Yang belum ada fotonya tetap memakai ilustrasi. Muat ulang halaman setelah menambah foto.

## Notifikasi pembayaran
Midtrans tidak bisa menghubungi localhost. Pakai tunnel (mis. ngrok atau cloudflared),
isi `BASE_URL` dengan alamat tunnel, lalu di dashboard Midtrans set
Payment Notification URL ke `BASE_URL/api/notifikasi`.
Tanpa ini status pesanan tetap "menunggu".

## Sebelum dipakai sungguhan
- Ganti nama dan harga produk di `server.js` DAN `public/index.html` (keduanya harus sama).
- Hosting harus punya penyimpanan permanen, kalau tidak `pesanan.db` bisa hilang.
- Wajib HTTPS.
- Tambahkan pembatasan jumlah request di `/api/order`.
- Pakai Server Key produksi dan `MIDTRANS_PRODUCTION=true`.
- Jangan pernah commit `.env`.
