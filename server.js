const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const KEY = process.env.MIDTRANS_SERVER_KEY;
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PROD = process.env.MIDTRANS_PRODUCTION === 'true';
const SNAP = process.env.SNAP_URL ||
  `https://app.${PROD ? '' : 'sandbox.'}midtrans.com/snap/v1/transactions`;
if (!KEY) { console.error('MIDTRANS_SERVER_KEY belum diisi di file .env'); process.exit(1); }

// Harga resmi ada di sini. Harga dari browser tidak pernah dipakai.
const PRODUK = {
  1: ['Mawar Senja', 85000], 2: ['Putih Teduh', 110000], 3: ['Matahari Wisuda', 95000],
  4: ['Lavender Kering', 75000], 5: ['Satin Abadi', 65000], 6: ['Toga Ceria', 120000],
};
const ONGKIR = 10000;

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'pesanan.db'));
db.exec(`CREATE TABLE IF NOT EXISTS pesanan(
  id TEXT PRIMARY KEY, dibuat TEXT DEFAULT CURRENT_TIMESTAMP, status TEXT DEFAULT 'menunggu',
  total INTEGER, nama TEXT, wa TEXT, tgl TEXT, antar INTEGER, alamat TEXT, ucapan TEXT, isi TEXT)`);

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readJson = req => new Promise((ok, fail) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > 20000) { fail(new Error('terlalu besar')); req.destroy(); } });
  req.on('end', () => { try { ok(JSON.parse(s)); } catch (e) { fail(e); } });
  req.on('error', fail);
});
const teks = (v, max) => String(v ?? '').trim().slice(0, max);

async function buatPesanan(req, res) {
  const b = await readJson(req);
  const items = [];
  for (const [id, q] of Object.entries(b.cart || {})) {
    if (!Object.hasOwn(PRODUK, id) || !Number.isInteger(q) || q < 1 || q > 20)
      return send(res, 400, { error: 'Isi keranjang tidak valid' });
    items.push({ id, name: PRODUK[id][0], price: PRODUK[id][1], quantity: q });
  }
  const antar = b.antar === true;
  const nama = teks(b.nama, 50), wa = teks(b.wa, 19), tgl = teks(b.tgl, 10);
  const alamat = teks(b.alamat, 300), ucapan = teks(b.ucapan, 300);
  const hariIni = new Date().toLocaleDateString('sv', { timeZone: 'Asia/Jakarta' });
  if (!items.length || !nama || !/^[0-9+ -]{8,19}$/.test(wa) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(tgl) || tgl < hariIni || (antar && !alamat))
    return send(res, 400, { error: 'Data pesanan belum lengkap atau tidak valid' });
  if (antar) items.push({ id: 'ongkir', name: 'Ongkir', price: ONGKIR, quantity: 1 });

  const total = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const id = 'BK-' + crypto.randomBytes(12).toString('hex');
  db.prepare(`INSERT INTO pesanan(id,total,nama,wa,tgl,antar,alamat,ucapan,isi)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(id, total, nama, wa, tgl, +antar, alamat, ucapan, JSON.stringify(items));

  const r = await fetch(SNAP, {
    method: 'POST',
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json',
      Authorization: 'Basic ' + Buffer.from(KEY + ':').toString('base64'),
    },
    body: JSON.stringify({
      transaction_details: { order_id: id, gross_amount: total },
      item_details: items,
      customer_details: { first_name: nama, phone: wa },
      callbacks: { finish: `${BASE}/selesai` },
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.redirect_url) {
    console.error('Midtrans menolak:', r.status, data.error_messages);
    return send(res, 502, { error: 'Pembayaran belum bisa dibuat. Coba lagi.' });
  }
  send(res, 200, { url: data.redirect_url });
}

async function notifikasi(req, res) {
  const n = await readJson(req);
  const harus = crypto.createHash('sha512')
    .update(`${n.order_id}${n.status_code}${n.gross_amount}${KEY}`).digest('hex');
  const ada = String(n.signature_key || '');
  if (ada.length !== harus.length || !crypto.timingSafeEqual(Buffer.from(ada), Buffer.from(harus)))
    return send(res, 403, { error: 'signature salah' });

  const p = db.prepare('SELECT total,status FROM pesanan WHERE id=?').get(String(n.order_id));
  if (!p || Number(n.gross_amount) !== p.total) return send(res, 200, { ok: true });

  const t = n.transaction_status;
  let status = null;
  if (t === 'settlement' || (t === 'capture' && n.fraud_status === 'accept')) status = 'lunas';
  else if (['deny', 'cancel', 'expire', 'failure'].includes(t)) status = 'gagal';
  else if (['refund', 'partial_refund'].includes(t)) status = 'refund';
  // Notifikasi yang datang terlambat tidak boleh menurunkan status "lunas".
  if (status && !(p.status === 'lunas' && status === 'gagal'))
    db.prepare('UPDATE pesanan SET status=? WHERE id=?').run(status, String(n.order_id));
  send(res, 200, { ok: true });
}

function selesai(url, res) {
  const p = db.prepare('SELECT status,total FROM pesanan WHERE id=?').get(url.searchParams.get('order_id') || '');
  if (!p) return send(res, 404, 'Pesanan tidak ditemukan', 'text/plain');
  const pesan = { lunas: 'Pembayaran diterima. Terima kasih!', gagal: 'Pembayaran gagal atau kedaluwarsa.',
    refund: 'Pembayaran dikembalikan.', menunggu: 'Menunggu pembayaran. Muat ulang halaman ini sebentar lagi.' }[p.status];
  send(res, 200, `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Status pesanan</title><body style="font-family:system-ui;max-width:420px;margin:60px auto;padding:0 20px">
<h1>Booket</h1><p>${pesan}</p><p>Total: Rp${p.total.toLocaleString('id-ID')}</p><a href="/">Kembali ke toko</a>
${p.status === 'lunas' ? "<script>try{localStorage.removeItem('booket')}catch(e){}</script>" : ''}`, 'text/html');
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/api/order') return await buatPesanan(req, res);
    if (req.method === 'POST' && url.pathname === '/api/notifikasi') return await notifikasi(req, res);
    if (req.method === 'GET' && url.pathname === '/selesai') return selesai(url, res);
    if (req.method === 'GET' && url.pathname === '/')
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'public/index.html')), 'text/html');
    const foto = req.method === 'GET' && url.pathname.match(/^\/foto\/(hero|[0-9]+)\.jpg$/);
    if (foto) {
      const file = path.join(__dirname, 'public/foto', foto[1] + '.jpg');
      if (fs.existsSync(file)) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        return res.end(fs.readFileSync(file));
      }
    }
    send(res, 404, { error: 'tidak ada' });
  } catch (e) {
    console.error(e.message);
    if (!res.headersSent && !res.destroyed) send(res, 500, { error: 'Terjadi kesalahan di server' });
  }
}).listen(process.env.PORT || 3000, () => console.log('Booket jalan di ' + BASE));
