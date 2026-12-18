// Cho app chạy không cần mạng sau lần mở đầu tiên.
// File của app: lấy bản mới khi có mạng, mất mạng thì dùng bản đã lưu.
// Thư viện CDN (đã ghim phiên bản) và phông chữ: dùng bản đã lưu.
const CACHE = 'ct01-v30';
const FONTS = ['ibm-plex-sans-latin-400', 'ibm-plex-sans-latin-500', 'ibm-plex-sans-latin-600', 'ibm-plex-sans-vietnamese-400', 'ibm-plex-sans-vietnamese-500', 'ibm-plex-sans-vietnamese-600', 'ibm-plex-mono-latin-400', 'ibm-plex-mono-latin-500'].map(n => `fonts/${n}-normal.woff2`);
const APP = ['./', 'index.html', 'style.css', 'app.js', 'dvc-fill.js', 'manifest.webmanifest', 'icon.svg', 'templates/CT01.docx', ...FONTS];
const LIBS = [
  'https://cdn.jsdelivr.net/npm/pizzip@3.1.7/dist/pizzip.min.js',
  'https://cdn.jsdelivr.net/npm/docxtemplater@3.47.4/build/docxtemplater.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/docx-preview@0.3.2/dist/docx-preview.min.js',
  'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
  'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js',
  'https://cdn.jsdelivr.net/npm/pouchdb@9.0.0/dist/pouchdb.min.js',
  'https://cdn.jsdelivr.net/npm/barcode-detector@2.3.1/dist/iife/pure.js',
  'https://cdn.jsdelivr.net/npm/zxing-wasm@1.3.4/dist/reader/zxing_reader.wasm',
];

self.addEventListener('install', e => {
  // cache: 'reload' -> tải thẳng từ máy chủ, không lấy bản cũ trong bộ nhớ đệm HTTP của trình duyệt
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([...APP, ...LIBS].map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const sameOrigin = new URL(req.url).origin === location.origin;
  if (sameOrigin) {
    // no-cache: luôn hỏi lại máy chủ, tránh trình duyệt lấy index.html cũ đi với app.js mới (lệch phiên bản)
    e.respondWith(fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then(res => {
      const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); return res;
    }).catch(() => caches.match(req, { ignoreSearch: true })));
  } else if (new URL(req.url).host === 'cdn.jsdelivr.net') { // chỉ thư viện CDN; yêu cầu tới kho đồng bộ đi thẳng mạng
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  }
});
