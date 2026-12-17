// Kho đồng bộ CT01: máy chủ kiểu CouchDB để app (PouchDB) tự đồng bộ. Chạy trên LG V35 trong Termux.
// Biến môi trường: MATKHAU (bắt buộc), HOST (IP Tailscale của máy), PORT, ORIGIN, CERT/KEY (bỏ trống = chạy http, chỉ để thử).
const fs = require('fs');
const path = require('path');
const PouchDB = require('pouchdb-node');

const { MATKHAU, HOST = '127.0.0.1', PORT = '5984', ORIGIN = 'https://henryuseai-svg.github.io', CERT, KEY } = process.env;
if (!MATKHAU || MATKHAU.length < 12) { console.error('Cần đặt MATKHAU (ít nhất 12 ký tự)'); process.exit(1); }
const DATA = path.join(__dirname, 'data') + path.sep;
fs.mkdirSync(DATA, { recursive: true });

const pouch = require('express-pouchdb')(PouchDB.defaults({ prefix: DATA }), { mode: 'minimumForPouchDB', logPath: DATA + 'log.txt', configPath: DATA + 'config.json' });
const AUTH = 'Basic ' + Buffer.from('ct01:' + MATKHAU).toString('base64');
const origins = ORIGIN.split(',');

function handle(req, res) {
  // chứng chỉ gốc là phần công khai: để iPad/laptop tải về cài, không cần mật khẩu
  if (req.url === '/ca.crt') return res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert' }).end(fs.readFileSync(path.join(__dirname, 'ca.crt')));
  const o = req.headers.origin;
  if (o && origins.includes(o)) {
    res.setHeader('Access-Control-Allow-Origin', o);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, HEAD');
    res.setHeader('Access-Control-Allow-Private-Network', 'true'); // Chrome hỏi trước khi trang web gọi địa chỉ mạng riêng
    return res.writeHead(204).end();
  }
  if (req.headers.authorization !== AUTH) return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"unauthorized"}');
  if (!/^\/(ct01(\/|$|\?)|$)/.test(req.url)) return res.writeHead(403).end(); // chỉ mở kho ct01
  pouch(req, res);
}

const server = CERT ? require('https').createServer({ cert: fs.readFileSync(CERT), key: fs.readFileSync(KEY) }, handle) : require('http').createServer(handle);
server.listen(+PORT, HOST, () => console.log(`Kho CT01 đang chạy: ${CERT ? 'https' : 'http'}://${HOST}:${PORT}/ct01`));
