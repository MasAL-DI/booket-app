const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(require('node:path').join(__dirname, 'pesanan.db'));
console.table(db.prepare('SELECT dibuat,status,total,nama,wa,tgl,antar,alamat,ucapan,isi FROM pesanan ORDER BY dibuat DESC').all());
