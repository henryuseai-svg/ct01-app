'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const MAX_TV = 10;
const TEMPLATE_URL = 'templates/CT01.docx';
// Ô ký trên tờ khai (mã khớp {{KÝ ..}} / {{TÊN KÝ ..}} trong mẫu Word)
const SIGNERS = [['NKK', 'Người kê khai'], ['CH', 'Chủ hộ'], ['CSH', 'Chủ sở hữu chỗ ở hợp pháp'], ['GH', 'Cha, mẹ hoặc người giám hộ']];
// Nội dung đề nghị: loại thủ tục có sẵn; 2 loại đầu ghi kèm "tại thôn ..."
const ND_THON = ['Đăng ký thường trú', 'Đăng ký tạm trú'];
const ND_FIXED = [...ND_THON, 'Tách hộ', 'Xác nhận thông tin về cư trú', 'Xóa đăng ký thường trú', 'Thay đổi chủ hộ'];

/* ---------- IndexedDB ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('ct01', 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    db.createObjectStore('phieu', { keyPath: 'id' });
    db.createObjectStore('congdan', { keyPath: 'cc' });
    db.createObjectStore('settings');
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
function tx(store, mode, fn) {
  return dbp.then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  }));
}
// Kho cũ (IndexedDB 'ct01'): chỉ còn đọc để chuyển sang PouchDB một lần; giữ nguyên làm bản dự phòng.
const oldDb = {
  all: s => tx(s, 'readonly', st => st.getAll()),
  keys: s => tx(s, 'readonly', st => st.getAllKeys()),
  get: (s, k) => tx(s, 'readonly', st => st.get(k)),
};

/* ---------- PouchDB: lưu trong máy, tự đồng bộ với kho trên LG V35 khi đã nối ---------- */
const pdb = new PouchDB('ct01-p');
const KEYS = { phieu: 'id', congdan: 'cc' };
const did = (s, k) => s + '/' + k;
async function upd(_id, fn) { // đọc-sửa-ghi; thử lại khi bản đồng bộ vừa ghi chen vào (409)
  for (;;) {
    const cur = await pdb.get(_id).catch(e => { if (e.status === 404) return { _id }; throw e; });
    const doc = fn(cur); if (!doc) return;
    try { return await pdb.put(doc); } catch (e) { if (e.status !== 409) throw e; }
  }
}
const raw = {
  all: async s => (await pdb.allDocs({ include_docs: true, startkey: s + '/', endkey: s + '/￰' })).rows.map(r => r.doc.v),
  get: (s, k) => pdb.get(did(s, k)).then(d => d.v, e => { if (e.status === 404) return undefined; throw e; }),
  put: (s, v, k) => upd(did(s, k ?? v[KEYS[s]]), d => ({ ...d, v })),
  del: (s, k) => upd(did(s, k), d => d._rev && { ...d, _deleted: true }),
};
const dbReady = (async () => {
  if (localStorage.getItem('ct01-pouch')) return;
  for (const s of ['phieu', 'congdan']) for (const v of await oldDb.all(s)) await raw.put(s, v);
  for (const k of await oldDb.keys('settings')) await raw.put('settings', await oldDb.get('settings', k), k);
  localStorage.setItem('ct01-pouch', '1');
})().catch(e => toast('Chưa chuyển được dữ liệu cũ, sẽ thử lại lần mở sau: ' + e.message));
// Mọi lệnh đọc/ghi chờ chuyển dữ liệu cũ xong
const db = Object.fromEntries(Object.entries(raw).map(([n, f]) => [n, async (...a) => { await dbReady; return f(...a); }]));

let syncH;
const khoStatus = t => { $('#kho-status').textContent = t; };
function startSync() {
  syncH?.cancel(); syncH = null;
  const k = JSON.parse(localStorage.getItem('ct01-kho') || 'null');
  $('#kho-url').value = k?.url || ''; $('#kho-pw').value = k?.pw || '';
  if (!k) return khoStatus('Chưa nối kho: dữ liệu chỉ nằm trên máy này.');
  const at = () => new Date().toLocaleTimeString('vi-VN');
  khoStatus('Đang kết nối kho…');
  const remote = new PouchDB(k.url, { auth: { username: 'ct01', password: k.pw } });
  syncH = pdb.sync(remote, { live: true, retry: true, back_off_function: d => Math.min(d * 2 || 1000, 15000) }) // mặc định chờ tới 10 phút
    .on('active', () => khoStatus('Đang đồng bộ…'))
    // sync() có retry không báo lỗi mạng qua 'paused' -> hỏi thẳng kho
    .on('paused', () => remote.info().then(() => khoStatus('Đã đồng bộ lúc ' + at()),
      e => khoStatus(e.status === 401 ? 'Lỗi kho: sai mật khẩu' : 'Không tới được kho, sẽ tự đồng bộ khi có lại (kiểm tra Tailscale và điện thoại kho)' + (e.message ? ' — ' + e.message : ''))))
    .on('change', i => { if (i.direction !== 'pull') return;
      const tab = $('.tab.active')?.id;
      if (tab === 'tab-list') renderList(); else if (tab === 'tab-people') renderPeople();
      loadNdOptions(); })
    .on('error', e => khoStatus('Lỗi kho: ' + (e.status === 401 ? 'sai mật khẩu' : e.message || e.status)));
}

/* ---------- Tiện ích ---------- */
function toast(msg, ok = false) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show'); t.classList.toggle('ok', ok);
  const host = $('dialog[open]') || document.body; // hộp thoại đang mở nằm trên cùng -> đặt thông báo vào trong nó
  if (t.parentNode !== host) host.append(t);
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2500);
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ic = name => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`; // icon lucide, định nghĩa trong index.html
const norm = s => String(s ?? '').normalize('NFC').trim();
const fold = s => norm(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
function fmtDateInput(v) { // gõ 01011990 -> 01/01/1990
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- QR căn cước ---------- */
// Định dạng: CCCD|CMND cũ|Họ tên|Ngày sinh ddmmyyyy|Giới tính|Nơi thường trú|Ngày cấp ddmmyyyy
function parseCCCD(raw) {
  const p = norm(raw).split('|').map(s => s.trim());
  if (p.length < 6 || !/^\d{12}$/.test(p[0])) return null;
  const d = s => /^\d{8}$/.test(s) ? `${s.slice(0, 2)}/${s.slice(2, 4)}/${s.slice(4)}` : s;
  return { cc: p[0], cmnd: p[1], ten: p[2], ns: d(p[3]), gt: p[4], diaChi: p[5], ngayCap: d(p[6] || '') };
}

/* ---------- Form ---------- */
let current = null; // phiếu đang mở (null = mới)

function tvHTML(i) {
  return `<details class="tv" data-tv="${i}"><summary class="tv-sum"></summary><div class="tv-body">
    <div class="tv-btns"><button class="btn scan" data-scan="tv.${i}">${ic('scan-qr-code')}Quét / Tìm</button>
      <button class="btn ghost small danger" data-del-tv="${i}">Xoá</button></div>
    <label>Họ, chữ đệm và tên<input data-k="tv.${i}.ten"></label>
    <div class="row">
      <label>Số định danh<input data-k="tv.${i}.cc" class="cc" maxlength="12" inputmode="numeric"></label>
      <label>Ngày sinh<input data-k="tv.${i}.ns" class="date" placeholder="dd/mm/yyyy" inputmode="numeric"></label>
    </div>
    <div class="row">
      <label>Giới tính<select data-k="tv.${i}.gt" tabindex="-1"><option></option><option>Nam</option><option>Nữ</option></select></label>
      <label>Quan hệ với chủ hộ<input data-k="tv.${i}.qh" list="dl-qh"></label>
    </div>
  </div></details>`.replace(/<input /g, '<input autocomplete="off" enterkeyhint="next" ');
}
function renderTV(list) {
  $('#tv-list').innerHTML = list.map((_, i) => tvHTML(i)).join('');
  list.forEach((tv, i) => ['ten', 'ns', 'gt', 'cc', 'qh'].forEach(k => { $(`[data-k="tv.${i}.${k}"]`).value = tv[k] || ''; }));
  $$('#tv-list .tv').forEach((d, i) => { d.open = !list[i].ten && !list[i].cc; tvSum(d); }); // người đã có thông tin thì thu gọn
  $('#tv-count').textContent = `${list.length}/${MAX_TV}`;
  $('#btn-add-tv').hidden = list.length >= MAX_TV;
}
// Dòng tóm tắt thành viên: tên, quan hệ · ngày sinh; chấm đỏ + chữ nếu còn thiếu
function tvSum(d) {
  const v = k => norm($(`[data-k$=".${k}"]`, d).value), miss = [['ten', 'tên'], ['cc', 'số định danh'], ['ns', 'ngày sinh'], ['qh', 'quan hệ']].filter(([k]) => !v(k)).map(x => x[1]);
  $('.tv-sum', d).innerHTML = `<span class="dot${miss.length ? ' warn' : ''}"></span><span class="who"><b>${esc(v('ten') || 'Thành viên ' + (+d.dataset.tv + 1))}</b>
    <small${miss.length ? ' class="warn"' : ''}>${esc(miss.length ? 'Thiếu ' + miss.join(', ') : [v('qh'), v('ns')].join(' · '))}</small></span>${ic('chevron-right')}`;
}
function readForm() {
  const f = { td: {}, ch: {}, tv: [] };
  $$('#tab-form [data-k]').forEach(el => {
    const path = el.dataset.k.split('.'); const v = norm(el.value);
    if (path[0] === 'tv') { (f.tv[+path[1]] ||= {})[path[2]] = v; }
    else if (path.length === 2) f[path[0]][path[1]] = v;
    else f[path[0]] = v;
  });
  f.ky = structuredClone(sigs);
  return f;
}
function fillForm(f) {
  if (f.ndLoai && !$(`#nd-loai option[value="${CSS.escape(f.ndLoai)}"]`)) $('#nd-loai').add(new Option(f.ndLoai, f.ndLoai));
  $$('#tab-form [data-k]:not([data-k^="tv."])').forEach(el => {
    const [a, b] = el.dataset.k.split('.');
    el.value = (b ? f[a]?.[b] : f[a]) || '';
  });
  $('#nd-thon-wrap').hidden = !ND_THON.includes(f.ndLoai);
  markCh(!!f.td?.ten && f.ch?.ten === f.td.ten && f.ch?.cc === f.td.cc && f.td.qh === 'Chủ hộ');
  renderTV(f.tv || []);
  sigs = structuredClone(f.ky || {});
  renderSigns();
  validateAll();
  queueLive(300);
}

/* ---------- Nội dung đề nghị theo loại thủ tục ---------- */
async function loadNdOptions() {
  const khac = (await db.get('settings', 'ndKhac')) || [];
  const sel = $('#nd-loai'), cur = sel.value;
  sel.innerHTML = '<option value="">— Chọn loại thủ tục —</option>'
    + ND_FIXED.map(t => `<option>${esc(t)}</option>`).join('')
    + (khac.length ? `<optgroup label="Đã lưu">${khac.map(t => `<option>${esc(t)}</option>`).join('')}</optgroup>` : '')
    + '<option value="__khac">Khác… (tự ghi, lưu cho lần sau)</option>';
  sel.value = cur;
  const thon = (await db.get('settings', 'thonList')) || [];
  $('#dl-thon').innerHTML = thon.map(t => `<option value="${esc(t)}">`).join('');
}
function composeNd() {
  const loai = $('#nd-loai').value, nd = $('[data-k="nd"]');
  $('#nd-thon-wrap').hidden = !ND_THON.includes(loai);
  if (loai === '__khac') { nd.value = ''; nd.focus(); return; }
  if (!loai) return;
  const thon = norm($('#nd-thon').value).replace(/^thôn\s+/i, '');
  nd.value = ND_THON.includes(loai) ? loai + (thon ? ` tại thôn ${thon}` : '') : loai;
  unmiss(nd);
}
// Ghi nhớ nội dung "Khác" và tên thôn để lần sau chọn lại (chỉ khi người dùng bấm Lưu/DOCX/PDF, không theo từng phím gõ)
async function rememberNd() {
  const f = readForm();
  const add = async (key, val) => {
    if (!val) return;
    const list = (await db.get('settings', key)) || [];
    if (!list.includes(val)) { list.push(val); await db.put('settings', list, key); }
  };
  if (f.ndLoai === '__khac') await add('ndKhac', f.nd);
  if (ND_THON.includes(f.ndLoai)) await add('thonList', f.ndThon.replace(/^thôn\s+/i, ''));
  await loadNdOptions();
}

/* ---------- Chữ ký ---------- */
let sigs = {}; // { NKK: { img: dataURL PNG, ten }, ... }
function renderSigns() {
  $('#sign-list').innerHTML = SIGNERS.map(([k, label]) => {
    const s = sigs[k] || {};
    return `<div class="sig${s.img ? ' done' : ''}"><button class="sig-pad" data-sign="${k}" aria-label="${s.img ? 'Ký lại' : 'Ký'}: ${label}">${s.img ? `<img src="${s.img}" alt="">` : `${ic('pen-line')}Chạm để ký`}</button>
      <div class="sig-meta"><div><b>${label}</b><span>${s.img || s.ten ? esc(s.ten || '(không in họ tên)') : 'Chưa ký'}</span></div>
      ${s.img || s.ten ? `<button class="btn ghost icon-only danger" data-unsign="${k}" aria-label="Xoá chữ ký ${label}">${ic('x')}</button>` : ''}</div></div>`;
  }).join('');
}
let signKey = null, inked = false;
function openSign(k) {
  signKey = k;
  const f = readForm();
  $('#sign-title').textContent = 'Ký tên: ' + SIGNERS.find(s => s[0] === k)[1];
  $('#sign-name').value = sigs[k]?.ten ?? (k === 'NKK' ? f.td.ten : k === 'CH' ? f.ch.ten : '') ?? '';
  // gợi ý họ tên: những người đã có trong phiếu (không trùng)
  const names = [...new Set([f.td.ten, f.ch.ten, ...f.tv.map(t => t.ten)].filter(Boolean))];
  $('#sign-who').innerHTML = names.map(n => `<button type="button">${esc(n)}</button>`).join('');
  markWho();
  $('#sign-dlg').showModal();
  inked = false;
  sizePad(sigs[k]?.img);
}
const markWho = () => $$('#sign-who button').forEach(b => b.classList.toggle('on', b.textContent === $('#sign-name').value));
$('#sign-who').onclick = e => { if (e.target.matches('button')) { $('#sign-name').value = e.target.textContent; markWho(); } };
$('#sign-name').addEventListener('input', markWho);
// Đặt kích thước vùng ký theo khung hiện tại (xoay máy cũng gọi lại), giữ nét đã vẽ.
function sizePad(src) {
  const c = $('#sign-pad'), r = c.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
  const g = c.getContext('2d');
  g.lineWidth = 3 * dpr; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#000';
  if (!src) return;
  const im = new Image();
  im.onload = () => {
    const s = Math.min(c.width / im.width, c.height / im.height) * 0.9; // vừa khung, không méo
    g.drawImage(im, (c.width - im.width * s) / 2, (c.height - im.height * s) / 2, im.width * s, im.height * s);
    inked = true;
  };
  im.src = src;
}
addEventListener('resize', () => { if ($('#sign-dlg').open) sizePad(inked ? $('#sign-pad').toDataURL() : null); });
// Cắt sát nét ký, đặt vào khung tỉ lệ 5:2 (cùng tỉ lệ ảnh trong DOCX) để chữ ký to nhất có thể mà không bị méo.
function padImage() {
  const c = $('#sign-pad'), { width: w, height: h } = c, d = c.getContext('2d').getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const m = 8 * (devicePixelRatio || 1), sw = x1 - x0 + 1, sh = y1 - y0 + 1;
  let W = sw + 2 * m, H = sh + 2 * m;
  if (W / H < 2.5) W = H * 2.5; else H = W / 2.5;
  const k = Math.min(1, 1000 / W), o = document.createElement('canvas');
  o.width = Math.round(W * k); o.height = Math.round(H * k);
  o.getContext('2d').drawImage(c, x0, y0, sw, sh, (W - sw) / 2 * k, (H - sh) / 2 * k, sw * k, sh * k);
  return o.toDataURL('image/png');
}
(() => { // vẽ bằng ngón tay / bút / chuột
  const c = $('#sign-pad'); let last = null;
  const pt = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.addEventListener('pointerdown', e => { c.setPointerCapture(e.pointerId); last = pt(e); });
  c.addEventListener('pointermove', e => {
    if (!last) return;
    const g = c.getContext('2d'), p = pt(e);
    g.beginPath(); g.moveTo(...last); g.lineTo(...p); g.stroke();
    last = p; inked = true;
  });
  ['pointerup', 'pointercancel'].forEach(t => c.addEventListener(t, () => { last = null; }));
})();
$('#sign-clear').onclick = () => { const c = $('#sign-pad'); c.getContext('2d').clearRect(0, 0, c.width, c.height); inked = false; };
$('#sign-cancel').onclick = () => $('#sign-dlg').close();
$('#sign-ok').onclick = () => {
  const ten = norm($('#sign-name').value);
  if (inked || ten) sigs[signKey] = { img: inked ? padImage() : '', ten };
  else delete sigs[signKey];
  $('#sign-dlg').close();
  renderSigns(); scheduleAutosave();
};
async function newForm() {
  current = null;
  const coQuan = (await db.get('settings', 'coQuan')) || '';
  fillForm({ coQuan, ngayNop: todayISO(), td: {}, ch: {}, tv: [] });
  markMissing([]); lastSavedJSON = null;
  $('#form-status').textContent = 'Phiếu mới';
}
function openForm(p) {
  current = p;
  fillForm(p.f);
  markMissing([]); lastSavedJSON = JSON.stringify(readForm());
  $('#form-status').textContent = 'Đang sửa phiếu: ' + (p.f.td.ten || '(chưa có tên)');
  showTab('form');
  scrollTo(0, 0);
}
function setPerson(target, person) {
  const pre = target + '.';
  const filled = [];
  const set = (k, v) => { const el = $(`[data-k="${pre}${k}"]`); if (el && v) { el.value = v; filled.push(el); } };
  set('ten', person.ten && capWords(person.ten)); set('cc', person.cc); // tên trên thẻ in hoa -> viết hoa chữ đầu như khi gõ tay
  if (target !== 'ch') { set('ns', person.ns); set('gt', person.gt); }
  if (target === 'td') set('sdt', person.sdt);
  validateAll();
  return filled;
}
// Lỗi hiện thành chữ ngay dưới ô (và đọc được bằng trình đọc màn hình), không chỉ đổi màu viền
function setErr(el, msg) {
  let m = el.nextElementSibling?.classList.contains('err') ? el.nextElementSibling : null;
  if (!m && msg) { m = document.createElement('span'); m.className = 'err'; m.id = 'err-' + (el.dataset.k || Math.random().toString(36).slice(2)); m.setAttribute('role', 'alert'); el.after(m); }
  if (m) m.textContent = msg;
  if (msg) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', m.id); } else { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }
}
function unmiss(el) { if (el.classList.contains('missing')) { el.classList.remove('missing'); setErr(el, ''); } }
function validate(el) {
  let ok = true, msg = '';
  if (el.classList.contains('cc')) { ok = !el.value || /^\d{12}$/.test(el.value); msg = 'Số định danh gồm đúng 12 chữ số'; }
  if (el.classList.contains('date')) { ok = !el.value || /^\d{2}\/\d{2}\/\d{4}$/.test(el.value); msg = 'Nhập ngày theo dạng dd/mm/yyyy'; }
  el.classList.toggle('invalid', !ok);
  setErr(el, ok ? (el.classList.contains('missing') ? 'Chưa nhập' : '') : msg);
  return ok;
}
const validateAll = () => $$('#tab-form input.cc, #tab-form input.date').map(validate).every(Boolean);

// Số thứ 4 của số định danh: 0 hoặc chẵn = Nam, lẻ = Nữ
const genderFromCC = cc => /^\d{4}/.test(cc) ? (+cc[3] % 2 === 0 ? 'Nam' : 'Nữ') : '';

/* ---------- Bắt buộc: mục 1–10 (trừ 5, 6) và đủ thông tin mỗi thành viên có nhập ---------- */
function missingFields(f) {
  const miss = [];
  const need = (v, key, label) => { if (!v) miss.push({ key, label }); };
  need(f.td.ten, 'td.ten', '1. Họ, chữ đệm và tên');
  need(f.td.ns, 'td.ns', '2. Ngày, tháng, năm sinh');
  need(f.td.gt, 'td.gt', '3. Giới tính');
  need(f.td.cc, 'td.cc', '4. Số định danh cá nhân');
  need(f.ch.ten, 'ch.ten', '7. Họ, chữ đệm và tên chủ hộ');
  need(f.td.qh, 'td.qh', '8. Mối quan hệ với chủ hộ');
  need(f.ch.cc, 'ch.cc', '9. Số định danh cá nhân của chủ hộ');
  need(f.nd, 'nd', '10. Nội dung đề nghị');
  f.tv.forEach((t, i) => {
    if (!Object.values(t).some(Boolean)) return; // dòng trống hoàn toàn: bỏ qua
    [['ten', 'họ tên'], ['ns', 'ngày sinh'], ['gt', 'giới tính'], ['cc', 'số định danh'], ['qh', 'quan hệ với chủ hộ']]
      .forEach(([k, l]) => need(t[k], `tv.${i}.${k}`, `Thành viên ${i + 1}: ${l}`));
  });
  return miss;
}
function markMissing(miss) {
  $$('#tab-form .missing').forEach(unmiss);
  miss.forEach(m => { const el = $(`[data-k="${m.key}"]`); if (el) { el.classList.add('missing'); setErr(el, 'Chưa nhập'); el.closest('details')?.setAttribute('open', ''); } });
}
// Trả về true nếu được phép tiếp tục (đủ thông tin, hoặc người dùng đồng ý dù thiếu)
function confirmComplete(action) {
  const miss = missingFields(readForm());
  markMissing(miss);
  if (!miss.length) return true;
  const list = miss.slice(0, 15).map(m => '• ' + m.label).join('\n') + (miss.length > 15 ? `\n… và ${miss.length - 15} mục khác` : '');
  const go = confirm(`Phiếu còn thiếu ${miss.length} thông tin bắt buộc (đã tô đỏ):\n\n${list}\n\nVẫn tiếp tục ${action}?`);
  if (!go) $(`[data-k="${miss[0].key}"]`)?.focus(); // quay lại đúng ô thiếu đầu tiên
  return go;
}

/* ---------- Tự động lưu khi phiếu đã đủ thông tin ---------- */
let lastSavedJSON = null, autoTimer = null;
function scheduleAutosave() {
  queueLive();
  clearTimeout(autoTimer);
  autoTimer = setTimeout(async () => {
    const f = readForm();
    if (missingFields(f).length || !validateAll()) return;
    if (JSON.stringify(f) === lastSavedJSON) return;
    if (await saveForm(true)) $('#form-status').textContent = `Đã tự động lưu lúc ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}: ${f.td.ten}`;
  }, 1200);
}

/* ---------- Lưu ---------- */
async function savePeople(f) {
  const people = [{ ...f.td }, f.ch, ...f.tv].filter(p => /^\d{12}$/.test(p.cc || ''));
  for (const p of people) {
    const old = (await db.get('congdan', p.cc)) || {};
    const rec = { ...old, cc: p.cc, updatedAt: Date.now() };
    for (const k of ['ten', 'ns', 'gt', 'sdt']) if (p[k]) rec[k] = p[k];
    await db.put('congdan', rec);
  }
}
async function saveForm(silent = false) {
  if (!validateAll()) { if (!silent) toast('Có ô nhập sai định dạng (tô đỏ)'); return false; }
  const f = readForm();
  const now = Date.now();
  current = current ? { ...current, f, updatedAt: now } : { id: newId(), createdAt: now, updatedAt: now, f };
  await db.put('phieu', current);
  await savePeople(f);
  lastSavedJSON = JSON.stringify(f);
  $('#form-status').textContent = 'Đang sửa phiếu: ' + (f.td.ten || '(chưa có tên)');
  if (!silent) toast('Đã lưu phiếu');
  return true;
}

/* ---------- Xuất DOCX ---------- */
let templateBuf = null;
async function getTemplate() {
  if (!templateBuf) {
    const r = await fetch(TEMPLATE_URL);
    if (!r.ok) throw new Error('Không tải được mẫu ' + TEMPLATE_URL);
    templateBuf = await r.arrayBuffer();
  }
  return templateBuf;
}
function ngayNopText(iso) {
  const nb = s => s.replace(/ /g, ' '); // dấu cách không ngắt: dòng ngày không bị xuống hàng
  if (!iso) return nb('Ngày ....... tháng ....... năm ..........');
  const [y, m, d] = iso.split('-');
  return nb(`Ngày ${d} tháng ${m} năm ${y}`);
}
function templateData(f) {
  const data = {
    'TÊN CƠ QUAN ĐĂNG KÝ CƯ TRÚ': f.coQuan,
    'TĐ TÊN': f.td.ten, 'TĐ NS': f.td.ns, 'TĐ GT': f.td.gt, 'TĐ SĐT': f.td.sdt, 'TĐ EMAIL': f.td.email,
    'TĐ QH': f.td.qh, 'CH TÊN': f.ch.ten, 'ND': f.nd, 'NGÀY NỘP': ngayNopText(f.ngayNop),
  };
  for (let i = 0; i < 12; i++) {
    const n = String(i + 1).padStart(2, '0');
    data[`TĐ CC ${n}`] = (f.td.cc || '')[i] || '';
    data[`CH CC ${n}`] = (f.ch.cc || '')[i] || '';
  }
  for (let i = 0; i < MAX_TV; i++) {
    const tv = f.tv[i] || {};
    data[`CĐ${i + 1} TÊN`] = tv.ten; data[`CĐ${i + 1} NS`] = tv.ns; data[`CĐ${i + 1} GT`] = tv.gt;
    data[`CĐ${i + 1} CC`] = tv.cc; data[`CĐ${i + 1} QH`] = tv.qh;
  }
  for (const [k] of SIGNERS) {
    const s = f.ky?.[k] || {};
    data[`KÝ ${k}`] = s.img || s.ten ? `@@KY_${k}@@` : ''; // đánh dấu, thay bằng ảnh chữ ký sau khi điền
    data[`TÊN KÝ ${k}`] = s.ten;
  }
  return data;
}
async function buildDocx(f) {
  const zip = new PizZip(await getTemplate());
  const doc = new window.docxtemplater(zip, {
    delimiters: { start: '{{', end: '}}' },
    paragraphLoop: true, linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(templateData(f));
  insertSignatures(doc.getZip(), f.ky || {});
  return doc.getZip().generate({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
// Chèn ảnh chữ ký (PNG) vào chỗ đánh dấu @@KY_x@@. Chỉ có họ tên mà chưa ký: chừa khoảng trống để ký tay.
function insertSignatures(zip, ky) {
  let xml = zip.file('word/document.xml').asText();
  let rels = zip.file('word/_rels/document.xml.rels').asText();
  const EMU = 12700, W = 130 * EMU, H = 52 * EMU; // 130 × 52 pt, cùng tỉ lệ 5:2 với khung ký
  SIGNERS.forEach(([k], i) => {
    const run = new RegExp(`<w:r>(?:(?!<w:r>).)*?@@KY_${k}@@.*?</w:r>`, 's');
    if (!run.test(xml)) return;
    const img = ky[k]?.img;
    if (!img) { // chừa khoảng trống cao đúng bằng ảnh chữ ký (52pt = 1040 twip) để ký tay
      xml = xml.replace(new RegExp(`<w:p>(?:(?!<w:p>).)*?@@KY_${k}@@.*?</w:p>`, 's'),
        '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="1040" w:lineRule="exact"/></w:pPr></w:p>');
      return;
    }
    const bin = atob(img.split(',')[1]);
    const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    zip.file(`word/media/sig_${k}.png`, bytes);
    rels = rels.replace('</Relationships>', `<Relationship Id="rIdSig${k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/sig_${k}.png"/></Relationships>`);
    xml = xml.replace(run, `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${W}" cy="${H}"/><wp:docPr id="${900 + i}" name="Chu ky ${k}"/>`
      + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="sig_${k}.png"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="rIdSig${k}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${W}" cy="${H}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
      + `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`);
  });
  const ctPath = '[Content_Types].xml';
  let ct = zip.file(ctPath).asText();
  if (!/Extension="png"/i.test(ct)) ct = ct.replace('<Default ', '<Default Extension="png" ContentType="image/png"/><Default ');
  zip.file(ctPath, ct);
  zip.file('word/document.xml', xml);
  zip.file('word/_rels/document.xml.rels', rels);
}
const fileName = f => 'CT01_' + (f.td.ten || 'phieu').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '_');

/* ---------- Xem trước / In PDF ---------- */
async function renderDocx(blob, el) {
  el.innerHTML = '';
  await docx.renderAsync(blob, el, null, { inWrapper: false, ignoreLastRenderedPageBreak: true, breakPages: true });
  // docx-preview bỏ qua thụt lề bảng (tblInd) -> tự áp lại theo thứ tự bảng trong file
  const xml = new PizZip(await blob.arrayBuffer()).file('word/document.xml').asText();
  const inds = [...xml.matchAll(/<w:tbl>(.*?)<\/w:tblPr>/gs)].map(m => (m[1].match(/<w:tblInd w:w="(-?\d+)"/) || [])[1]);
  $$('table', el).forEach((t, i) => { if (inds[i]) t.style.marginLeft = inds[i] / 20 + 'pt'; });
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  applyCellBorders(doc, el);
  shiftPlainTables(doc, el);
  const pairs = pairParagraphs(doc, el);
  fixEmptyParagraphs(pairs);
  applyLetterSpacing(pairs);
  fixVmlLines(el);
}
// Đoạn trống: Word cao theo cỡ chữ của dấu đoạn (mẫu dùng đoạn trống cỡ 1pt để chừa khoảng nhỏ),
// docx-preview lại cho cao 1 dòng chữ thường -> trang 1 bị dài hơn A4.
// Ghép từng đoạn HTML với đoạn tương ứng trong file Word (theo nội dung chữ; docx-preview tách đôi đoạn ở chỗ ngắt trang)
function pairParagraphs(doc, el) {
  const norm = s => s.replace(/\s/g, '');
  const xPs = [...doc.getElementsByTagName('w:p')];
  const hPs = $$('section.docx p', el);
  const xText = p => norm([...p.getElementsByTagName('w:t')].map(t => t.textContent).join(''));
  const pairs = [];
  let j = 0;
  for (const hp of hPs) {
    const ht = norm(hp.textContent);
    let k = j;
    while (k < xPs.length && xText(xPs[k]) !== ht) k++;
    if (k >= xPs.length) { pairs.push([hp, null]); continue; } // mảnh do tách trang
    pairs.push([hp, xPs[k]]); j = k + 1;
  }
  return pairs;
}
function fixEmptyParagraphs(pairs) {
  for (const [hp, xp] of pairs) {
    if (hp.textContent !== '' || hp.querySelector('svg, img, div')) continue;
    if (!xp) { hp.style.minHeight = '0'; continue; }
    const pPr = [...xp.children].find(n => n.tagName === 'w:pPr');
    const sp = pPr?.getElementsByTagName('w:spacing')[0];
    if (sp?.getAttribute('w:lineRule') === 'exact') { hp.style.minHeight = (+sp.getAttribute('w:line') / 20) + 'pt'; continue; } // chiều cao dòng cố định (vd. chỗ chừa ký tay)
    const sz = +pPr?.getElementsByTagName('w:rPr')[0]?.getElementsByTagName('w:sz')[0]?.getAttribute('w:val') || 24; // mặc định 12pt
    hp.style.minHeight = (sz / 2 * 1.15).toFixed(2) + 'pt';
  }
}
// Giãn/co khoảng cách chữ (w:spacing trong rPr): docx-preview bỏ qua, Word dùng nhiều (-0,4pt) nên chữ trình duyệt dài hơn, dễ xuống dòng
function applyLetterSpacing(pairs) {
  for (const [hp, xp] of pairs) {
    if (!xp) continue;
    const spans = $$('span', hp).filter(s => !s.children.length && s.textContent);
    let si = 0;
    for (const r of xp.getElementsByTagName('w:r')) {
      const txt = [...r.getElementsByTagName('w:t')].map(t => t.textContent).join('');
      if (!txt) continue;
      while (si < spans.length && spans[si].textContent !== txt) si++;
      if (si >= spans.length) break;
      const rPr = [...r.children].find(n => n.tagName === 'w:rPr');
      const sp = [...(rPr?.children || [])].find(n => n.tagName === 'w:spacing')?.getAttribute('w:val');
      if (sp) spans[si].style.letterSpacing = (sp / 20) + 'pt';
      si++;
    }
  }
}
// Bảng không căn giữa và không có thụt lề: Word (chế độ tương thích của mẫu) đặt chữ ô đầu thẳng lề -> mép bảng lùi ra 5,4pt
function shiftPlainTables(doc, el) {
  const hTables = $$('table', el);
  [...doc.getElementsByTagName('w:tbl')].forEach((xt, i) => {
    const pr = [...xt.children].find(n => n.tagName === 'w:tblPr');
    if (!hTables[i]) return;
    // Bảng đặt độ rộng cột cố định (tblLayout fixed): giữ đúng độ rộng từng cột theo tblGrid
    if (pr?.getElementsByTagName('w:tblLayout')[0]?.getAttribute('w:type') === 'fixed') {
      const cols = [...xt.getElementsByTagName('w:gridCol')].map(c => +c.getAttribute('w:w') / 20);
      const t = hTables[i];
      t.style.tableLayout = 'fixed'; t.style.width = cols.reduce((a, b) => a + b, 0) + 'pt';
      t.querySelector('colgroup')?.remove();
      const cg = document.createElement('colgroup');
      cols.forEach(w => { const c = document.createElement('col'); c.style.width = w + 'pt'; cg.append(c); });
      t.prepend(cg);
    }
    if (pr?.getElementsByTagName('w:jc')[0] || pr?.getElementsByTagName('w:tblInd')[0]) return;
    hTables[i].style.marginLeft = '-5.4pt';
  });
}
// docx-preview bỏ qua viền riêng từng ô (tcBorders, ví dụ nét chấm giữa các dòng thành viên) -> áp lại
function applyCellBorders(doc, el) {
  const STYLE = { single: 'solid', dotted: 'dotted', dashed: 'dashed', double: 'double', nil: 'none', none: 'none' };
  const xTables = [...doc.getElementsByTagName('w:tbl')];
  const hTables = $$('table', el);
  xTables.forEach((xt, ti) => {
    const ht = hTables[ti]; if (!ht) return;
    const xRows = [...xt.children].filter(n => n.tagName === 'w:tr');
    if (xRows.length !== ht.rows.length) return;
    xRows.forEach((xr, ri) => {
      const xCells = [...xr.children].filter(n => n.tagName === 'w:tc');
      const hCells = ht.rows[ri].cells;
      if (xCells.length !== hCells.length) return;
      xCells.forEach((xc, ci) => {
        const b = xc.getElementsByTagName('w:tcBorders')[0]; if (!b) return;
        for (const side of ['top', 'left', 'bottom', 'right']) {
          const e = b.getElementsByTagName('w:' + side)[0]; if (!e) continue;
          const st = STYLE[e.getAttribute('w:val')] || 'solid';
          const w = Math.max(0.5, (+e.getAttribute('w:sz') || 4) / 8);
          hCells[ci].style['border' + side[0].toUpperCase() + side.slice(1)] = st === 'none' ? 'none' : `${w}pt ${st} #000`;
        }
      });
    });
  });
}
// Đường kẻ vẽ bằng VML (ví dụ gạch dưới "Độc lập – Tự do – Hạnh phúc"): docx-preview tạo svg rỗng -> thay bằng một đường kẻ
function fixVmlLines(el) {
  $$('svg', el).forEach(svg => {
    const st = svg.getAttribute('style') || '';
    if (svg.querySelector('g')?.childElementCount || !/height:\s*\.?0*\.?\d*pt/.test(st) || parseFloat(st.match(/height:\s*([\d.]+)pt/)?.[1]) > 1) return;
    const line = document.createElement('div');
    line.setAttribute('style', st);
    line.style.height = '0'; line.style.borderTop = '0.75pt solid #000';
    // VML neo theo đoạn chứa nó: lề trái tính từ cột chữ, lề trên tính từ đầu đoạn (kể cả khoảng cách trước đoạn)
    const p = svg.closest('p');
    if (p) {
      p.style.position = 'relative';
      line.style.left = '0';
      line.style.top = `calc(${parseFloat(st.match(/margin-top:\s*([-\d.]+)pt/)?.[1] || 0)}pt - ${getComputedStyle(p).marginTop})`;
      line.style.marginTop = '0';
    }
    svg.replaceWith(line);
  });
}
function fitPreview(area = $('#preview-area'), box = $('#preview-scroll')) {
  const sec = $('section.docx', area); if (!sec) return;
  area.style.zoom = 1;
  area.style.zoom = Math.min(1, (box.clientWidth - 20) / sec.offsetWidth);
}

/* ---------- Danh sách phiếu ---------- */
let listItems = [];
async function renderList() {
  const q = fold($('#list-search').value);
  const items = (await db.all('phieu')).sort((a, b) => b.updatedAt - a.updatedAt)
    .filter(p => !q || fold([p.f.td.ten, p.f.td.cc, p.f.ch.ten, p.f.nd].join(' ')).includes(q));
  listItems = items; // để nút Gửi lấy phiếu ngay, không await (bảng chia sẻ cần mở ngay trong lượt chạm)
  $('#list-items').innerHTML = items.map(p => `<div class="item">
      <b>${esc(p.f.td.ten || '(chưa có tên)')}</b>
      <div class="meta">${esc(p.f.td.cc || '')} · cập nhật ${new Date(p.updatedAt).toLocaleString('vi-VN')}<br>${esc((p.f.nd || '').slice(0, 120))}</div>
      <div class="btns">
        <button class="btn small" data-open="${p.id}">Mở</button>
        <button class="btn small" data-qr="${p.id}">QR</button>
        <button class="btn small" data-send="${p.id}">Gửi</button>
        <button class="btn small" data-dup="${p.id}">Nhân bản</button>
        <button class="btn small danger" data-delp="${p.id}">Xoá</button>
      </div></div>`).join('') || '<p class="muted">Chưa có phiếu nào.</p>';
}

/* ---------- Danh bạ ---------- */
async function searchPeople(q, limit = 50) {
  q = fold(q);
  return (await db.all('congdan')).sort((a, b) => b.updatedAt - a.updatedAt)
    .filter(p => !q || fold(p.ten + ' ' + p.cc).includes(q)).slice(0, limit);
}
const personLine = p => `<b>${esc(p.ten)}</b><div class="meta">${[p.cc, p.ns, p.gt, p.sdt].filter(Boolean).map(esc).join(' · ')}</div>`;
async function renderPeople() {
  const list = await searchPeople($('#people-search').value, 500);
  $('#people-items').innerHTML = list.map(p => `<div class="item">${personLine(p)}
      <div class="btns"><button class="btn small danger" data-delc="${p.cc}">Xoá</button></div></div>`).join('')
    || '<p class="muted">Danh bạ trống. Công dân được thêm tự động khi lưu phiếu có số định danh.</p>';
}

/* ---------- Hộp quét ---------- */
// Bộ quét tự viết thay cho html5-qrcode: lấy hình camera độ phân giải cao, cắt vùng giữa,
// giải mã bằng BarcodeDetector của trình duyệt nếu có, không có thì dùng ZXing (WASM).
// Mã QR trên thẻ CCCD nhỏ và dày, ở 640x480 mỗi ô chỉ ~1 điểm ảnh nên rất khó đọc.
const ZXING_WASM_DIR = 'https://cdn.jsdelivr.net/npm/zxing-wasm@1.3.4/dist/reader/';
const CAM_KEY = 'ct01-cam';
let scanTarget = null, stream = null, scanning = false, detector = null;
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { } };

async function getDetector() {
  if (detector) return detector;
  let BD = null;
  if ('BarcodeDetector' in window) {
    try { if ((await BarcodeDetector.getSupportedFormats()).includes('qr_code')) BD = window.BarcodeDetector; } catch { }
  }
  if (!BD) {
    BarcodeDetectionAPI.setZXingModuleOverrides({ locateFile: (p, prefix) => p.endsWith('.wasm') ? ZXING_WASM_DIR + p : prefix + p });
    BD = BarcodeDetectionAPI.BarcodeDetector;
  }
  return detector = new BD({ formats: ['qr_code'] });
}
function beep() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = 1200; g.gain.value = 0.15;
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.15);
    o.onended = () => a.close();
  } catch { }
  navigator.vibrate?.(120);
}
function flash(els) {
  els.forEach(el => { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); });
  const card = els[0]?.closest('.tv, .card');
  if (card) { card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}

// Máy quét USB cần con trỏ nằm trong ô nhập; trên màn hình cảm ứng thì bỏ qua để bàn phím không bật lên che camera.
const focusScanText = () => { if (matchMedia('(pointer: fine)').matches) $('#scan-text').focus(); else document.activeElement?.blur(); };
const slotName = t => ({ td: 'Người kê khai', ch: 'Chủ hộ' }[t] || 'Thành viên ' + (+t.split('.')[1] + 1));
function openScan(target) {
  scanTarget = target;
  const auto = target === 'auto';
  $('#scan-title').textContent = auto ? 'Quét cả hộ' : 'Quét / tìm ' + slotName(target).toLowerCase();
  $('#auto-box').hidden = !auto;
  $('#auto-done').innerHTML = '';
  $('#scan-text').value = ''; $('#scan-search').value = ''; $('#scan-results').innerHTML = '';
  $('#scan-dlg').showModal();
  focusScanText();
  startCam(); // mở camera ngay, không cần bấm thêm
}
// Đóng hộp quét chỉ tạm dừng camera; tắt hẳn sau 3 phút không dùng.
// Nhờ vậy quét nhiều người liên tiếp không phải mở lại camera (và không phải bấm cho phép trên điện thoại).
const CAM_IDLE_MS = 3 * 60 * 1000;
let idleTimer = null, loopId = 0, blockedQR = null;
function hideCamUI() {
  $('#cam-wrap').hidden = true; $('#cam-wrap').classList.remove('ok');
  $('#cam-select').hidden = true; $('#cam-zoom-wrap').hidden = true; $('#cam-tip').hidden = true;
  $('#scan-cam').hidden = false;
}
function pauseCam() {
  if ($('#scan-dlg').open) return; // hộp quét đã được mở lại trước khi sự kiện đóng tới
  scanning = false; hideCamUI();
  clearTimeout(idleTimer);
  if (stream) idleTimer = setTimeout(stopCam, CAM_IDLE_MS);
}
function stopCam() {
  scanning = false; clearTimeout(idleTimer);
  stream?.getTracks().forEach(t => t.stop()); stream = null;
  $('#cam-video').srcObject = null;
  hideCamUI();
}
async function closeScan() { $('#scan-dlg').close(); } // sự kiện close sẽ gọi pauseCam
async function acceptQR(text) {
  const p = parseCCCD(text);
  if (!p) { toast('Không đọc được dữ liệu căn cước từ mã này'); return false; }
  const saved = (await db.get('congdan', p.cc)) || {};
  return fillPerson({ ...saved, ...p });
}
// Điền một người (từ QR hoặc danh bạ) vào ô đang quét, hoặc vào ô trống tiếp theo khi "Quét cả hộ".
async function fillPerson(person) {
  let target = scanTarget;
  if (target === 'auto') {
    const f = readForm();
    if ([f.td.cc, f.ch.cc, ...f.tv.map(t => t.cc)].includes(person.cc)) {
      toast(person.ten + ' đã có trong phiếu'); return false;
    }
    target = nextSlot();
    if (!target) { toast('Đã đủ ' + MAX_TV + ' thành viên'); return false; }
  }
  const els = setPerson(target, person);
  els.forEach(unmiss);
  if (target === 'td' && chOn()) selfChuHo();
  if (target.startsWith('tv.')) tvSum($(`[data-tv="${target.split('.')[1]}"]`));
  scheduleAutosave();
  beep();
  if (scanTarget !== 'auto') {
    await closeScan(); flash(els); toast('Đã nhận: ' + person.ten, true);
    return true;
  }
  if (target === 'td' && ($('#auto-self-ch').checked || chOn())) selfChuHo();
  toast(slotName(target) + ': ' + person.ten, true);
  const li = document.createElement('li');
  li.className = 'new';
  li.textContent = `${slotName(target)}: ${person.ten}` + (target === 'td' && $('#auto-self-ch').checked ? ' (chủ hộ)' : '');
  $('#auto-done').append(li);
  $('#cam-wrap').classList.add('ok'); setTimeout(() => $('#cam-wrap').classList.remove('ok'), 800);
  $('#scan-text').value = ''; $('#scan-search').value = ''; $('#scan-results').innerHTML = '';
  focusScanText();
  return true;
}
function nextSlot() {
  const f = readForm();
  const empty = p => !p.ten && !p.cc;
  if (empty(f.td)) return 'td';
  if (empty(f.ch) && !$('#auto-self-ch').checked) return 'ch';
  const i = f.tv.findIndex(empty);
  if (i >= 0) return 'tv.' + i;
  if (f.tv.length >= MAX_TV) return null;
  f.tv.push({}); renderTV(f.tv);
  return 'tv.' + (f.tv.length - 1);
}
function selfChuHo() {
  $('[data-k="ch.ten"]').value = $('[data-k="td.ten"]').value;
  $('[data-k="ch.cc"]').value = $('[data-k="td.cc"]').value;
  $('[data-k="td.qh"]').value = 'Chủ hộ';
  ['ch.ten', 'ch.cc', 'td.qh'].forEach(k => unmiss($(`[data-k="${k}"]`)));
  markCh(true);
  validateAll();
  scheduleAutosave();
}
const chOn = () => $('#btn-self-ch').getAttribute('aria-pressed') === 'true';
function markCh(on) { $('#btn-self-ch').setAttribute('aria-pressed', on); $('#ch-fields').hidden = $('#ch-scan').hidden = on; }
async function startCam(deviceId) {
  clearTimeout(idleTimer);
  $('#scan-cam').hidden = true;
  const v = $('#cam-video');
  const old = stream?.getVideoTracks()[0];
  if (old && old.readyState === 'live' && !old.muted && !deviceId) {
    await v.play().catch(() => { }); // camera còn mở từ lần trước và còn hình -> dùng tiếp
  } else {
    stopCam(); $('#scan-cam').hidden = true;
    const want = deviceId || lsGet(CAM_KEY);
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    if (want) video.deviceId = { exact: want }; else video.facingMode = 'environment';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video });
    } catch (e) {
      if (want && !deviceId) { lsSet(CAM_KEY, ''); return startCam(); } // camera đã lưu không còn -> dùng mặc định
      $('#scan-cam').hidden = false;
      toast('Không mở được camera: ' + (e.message || e)); return;
    }
    if (!$('#scan-dlg').open) { pauseCam(); return; } // hộp quét đã đóng trong lúc chờ camera
    v.srcObject = stream;
    // Camera không gửi hình thì play() chờ mãi: chỉ đợi tối đa 3 giây, vòng quét sẽ phát hiện mất hình và mở lại
    await Promise.race([v.play().catch(() => { }), new Promise(r => setTimeout(r, 3000))]);
    const t = stream.getVideoTracks()[0], c = t.getCapabilities?.() || {};
    // Camera bị ngắt (vd. điện thoại rớt wifi khi dùng Phone Link): bỏ luồng hỏng; đang quét thì mở lại
    t.addEventListener('ended', () => { if (stream?.getVideoTracks()[0] === t) reopenCam(); });
    try { if (c.focusMode?.includes('continuous')) await t.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { }
  }
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities?.() || {};
  // Zoom: camera hỗ trợ zoom thật thì dùng (nét hơn); không thì zoom số (phóng hình + thu vùng quét vào giữa)
  const z = $('#cam-zoom');
  hwZoom = !!caps.zoom;
  if (hwZoom) { z.min = caps.zoom.min; z.max = caps.zoom.max; z.step = caps.zoom.step || 0.1; z.value = track.getSettings().zoom || caps.zoom.min; }
  else { z.min = 1; z.max = 4; z.step = 0.1; z.value = digitalZoom; }
  setZoom(z.value);
  $('#cam-zoom-wrap').hidden = false;
  const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
  const sel = $('#cam-select');
  sel.innerHTML = cams.map((c, i) => `<option value="${esc(c.deviceId)}">${esc(c.label || 'Camera ' + (i + 1))}</option>`).join('');
  sel.value = track.getSettings().deviceId || '';
  sel.hidden = cams.length < 2;
  $('#scan-cam').hidden = true; $('#cam-wrap').hidden = false; $('#cam-tip').hidden = false;
  $('#cam-info').textContent = `${v.videoWidth}×${v.videoHeight}`;
  scanning = true;
  scanLoop();
}
// Quét mã QR từ ảnh (chọn file hoặc dán Ctrl+V). Ảnh có nhiều thẻ: "Quét cả hộ" điền hết, theo thứ tự trên→dưới, trái→phải.
async function scanImage(blob) {
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { toast('Không mở được ảnh này'); return; }
  let det;
  try { det = await getDetector(); } catch (e) { toast('Không tải được bộ đọc QR: ' + e.message); return; }
  const sources = [bmp];
  const k = 1600 / Math.max(bmp.width, bmp.height);
  if (k < 1) { // ảnh điện thoại rất lớn: thử thêm bản thu nhỏ
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    sources.push(c);
  }
  let found = [];
  for (const src of sources) {
    try { found = (await det.detect(src)).filter(c => parseCCCD(c.rawValue)); } catch (e) { console.warn(e); }
    if (found.length) break;
  }
  if (!found.length) { toast('Không tìm thấy mã QR căn cước trong ảnh'); return; }
  found.sort((a, b) => (a.boundingBox.y - b.boundingBox.y) || (a.boundingBox.x - b.boundingBox.x));
  const raws = [...new Set(found.map(c => c.rawValue))];
  if (scanTarget !== 'auto') { await acceptQR(raws[0]); return; }
  for (const r of raws) await acceptQR(r);
}

let hwZoom = false, digitalZoom = 1;
function setZoom(val) {
  const z = $('#cam-zoom');
  val = Math.min(+z.max, Math.max(+z.min, +val));
  z.value = val;
  if (hwZoom) stream?.getVideoTracks()[0].applyConstraints({ advanced: [{ zoom: val }] }).catch(() => { });
  else digitalZoom = val;
  $('#cam-video').style.transform = hwZoom ? '' : `scale(${digitalZoom})`;
  $('#zoom-val').textContent = (+val).toFixed(1) + '×';
}
const zoomStep = dir => { const z = $('#cam-zoom'); setZoom(+z.value + dir * (z.max - z.min) / 10); };

// Bỏ luồng camera hỏng và mở lại (nếu hộp quét đang mở). Không mở lại được thì hiện nút "Bật camera" để bấm thử lại.
let reopening = false, reopenTries = 0;
async function reopenCam() {
  if (reopening) return;
  reopening = true;
  stopCam();
  if ($('#scan-dlg').open) {
    if (++reopenTries > 2) toast('Không nhận được hình từ camera. Kiểm tra kết nối điện thoại rồi bấm "Bật camera"');
    else { toast('Mất hình từ camera, đang mở lại…'); await startCam(); }
  }
  reopening = false;
}

const scanCanvas = document.createElement('canvas');
const scanCtx = scanCanvas.getContext('2d', { willReadFrequently: true });
async function scanLoop() {
  const v = $('#cam-video');
  let det;
  try { det = await getDetector(); } catch (e) { toast('Không tải được bộ đọc QR: ' + e.message); return; }
  let crop = false, lastWrong = 0, lastHint = 0, goneFrames = 0;
  let lastMove = Date.now(), framePending = false, frames = 0;
  const id = ++loopId; // chỉ một vòng quét chạy tại một thời điểm
  while (scanning && id === loopId) {
    // Không có khung hình mới > 3 giây (luồng camera bị treo mà trình duyệt không báo ngắt) -> mở lại camera.
    // Đếm khung hình thật bằng requestVideoFrameCallback (currentTime vẫn chạy dù hình đã đứng).
    if (v.requestVideoFrameCallback && !framePending) {
      framePending = true;
      v.requestVideoFrameCallback(() => { framePending = false; lastMove = Date.now(); if (++frames > 5) reopenTries = 0; });
    }
    if (v.requestVideoFrameCallback && Date.now() - lastMove > 3000) { reopenCam(); return; }
    // Thẻ vừa quét xong (hoặc khung hình cũ còn sót lại) bị bỏ qua cho tới khi thẻ rời khỏi khung ~8 lượt liên tiếp
    if (blockedQR && goneFrames >= 8) blockedQR = null;
    if (v.readyState >= 2 && v.videoWidth) {
      // Lần lượt: vùng giữa (60% cạnh ngắn, đúng khung hướng dẫn) và cả phần đang nhìn thấy; zoom số thu cả hai vào giữa
      const W = v.videoWidth, H = v.videoHeight, dz = hwZoom ? 1 : digitalZoom;
      let sw = Math.round(W / dz), sh = Math.round(H / dz);
      crop = !crop;
      if (crop) sw = sh = Math.round(Math.min(W, H) * 0.6 / dz);
      const sx = (W - sw) >> 1, sy = (H - sh) >> 1;
      scanCanvas.width = sw; scanCanvas.height = sh;
      scanCtx.drawImage(v, sx, sy, sw, sh, 0, 0, sw, sh);
      try {
        const codes = await det.detect(scanCanvas);
        goneFrames = codes.some(c => c.rawValue === blockedQR) ? 0 : goneFrames + 1;
        const ck = codes.find(c => c.rawValue.startsWith('CT01|'));
        if (ck && await acceptChunk(ck.rawValue)) return; // nhận đủ các mã của một phiếu
        const hit = codes.find(c => parseCCCD(c.rawValue) && c.rawValue !== blockedQR);
        if (hit && scanning) {
          blockedQR = hit.rawValue; goneFrames = 0; lastHint = Date.now(); // chưa nhắc ngay sau khi vừa nhận
          await acceptQR(hit.rawValue);
          if (scanTarget !== 'auto') return; // quét cả hộ: tiếp tục chờ thẻ tiếp theo
        }
        if (blockedQR && goneFrames === 0 && Date.now() - lastHint > 3000) {
          lastHint = Date.now(); toast('Thẻ này vừa quét xong. Đưa thẻ tiếp theo vào (cùng người thì nhấc thẻ ra rồi đưa lại)');
        }
        if (codes.length && !codes.some(c => parseCCCD(c.rawValue) || c.rawValue.startsWith('CT01|')) && Date.now() - lastWrong > 3000) { lastWrong = Date.now(); toast('Đã thấy mã QR nhưng không phải mã căn cước'); }
      } catch (e) { console.warn(e); }
    }
    await new Promise(r => setTimeout(r, 30));
  }
}

/* ---------- Điều hướng ---------- */
const wide = matchMedia('(min-width: 1024px)');
function nav(open) {
  $('#side').classList.toggle('open', open); $('#scrim').hidden = !open;
  $('#btn-nav').setAttribute('aria-expanded', open);
  if (open) $('#side .tabs .active').focus();
  else if (document.activeElement?.closest('#side') && !wide.matches) $('#btn-nav').focus();
}
// Thanh bên thu gọn thành dải biểu tượng: tự bật khi màn dưới 1280 (để còn chỗ cho trang A4), người dùng chọn thì nhớ
function layout() {
  const pref = lsGet('ct01-rail'), rail = pref === null ? innerWidth < 1280 : pref === '1';
  document.body.classList.toggle('rail', rail);
  $('#btn-rail').setAttribute('aria-expanded', !rail); $('#btn-rail').ariaLabel = rail ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên';
  const room = wide.matches && innerWidth - (rail ? 72 : 232) - 460 >= 480, form = $('#tab-form').classList.contains('active');
  const on = room && form && lsGet('ct01-live') !== '0';
  if (on && $('#live').hidden) queueLive(0);
  $('#live').hidden = !on; document.body.classList.toggle('live-on', on);
  $('#btn-live').hidden = !room || !form || on;
}
let liveTimer = null, liveSeq = 0;
function queueLive(ms = 1000) {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(async () => {
    if ($('#live').hidden) return;
    const seq = ++liveSeq, box = document.createElement('div');
    box.style.cssText = 'position:absolute;left:-9999px;top:0'; // dựng ngoài màn hình rồi mới thay, để trang không nháy trắng
    document.body.append(box);
    try {
      await renderDocx(await buildDocx(readForm()), box);
      if (seq === liveSeq) { $('#live-doc').replaceChildren(...box.children); fitPreview($('#live-doc'), $('#live-area')); }
    } catch (e) { console.warn(e); } finally { box.remove(); }
  }, ms);
}
const TITLES = { form: 'Phiếu', list: 'Danh sách phiếu', people: 'Danh bạ', settings: 'Cài đặt' };
function showTab(name) {
  $$('.tabs button').forEach(b => { const on = b.dataset.tab === name; b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  $$('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + name));
  $('#page-title').textContent = TITLES[name];
  $('#form-btns').hidden = $('#form-status').hidden = name !== 'form';
  nav(false); layout(); scrollTo(0, 0);
  if (name === 'list') renderList();
  if (name === 'people') renderPeople();
  if (name === 'settings') loadSettings();
}
async function loadSettings() {
  $('#set-coquan').value = (await db.get('settings', 'coQuan')) || '';
  if (navigator.storage?.estimate) {
    const e = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    $('#storage-info').textContent = `Đang dùng ${(e.usage / 1024).toFixed(0)} KB. ${persisted ? 'Trình duyệt đã cho phép lưu lâu dài.' : 'Trình duyệt chưa cam kết lưu lâu dài — nhớ sao lưu.'}`;
  }
}

/* ---------- Gắn sự kiện ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  b.closest('[popover]')?.hidePopover();
  const d = b.dataset;
  if (d.tab) showTab(d.tab);
  else if (d.scan) openScan(d.scan);
  else if (d.delTv !== undefined) { const f = readForm(); f.tv.splice(+d.delTv, 1); renderTV(f.tv); scheduleAutosave(); }
  else if (d.open) openForm(await db.get('phieu', d.open));
  else if (d.qr) showQR(await db.get('phieu', d.qr));
  else if (d.send) sendPhieu(listItems.find(p => p.id === d.send));
  else if (d.dup) {
    const p = await db.get('phieu', d.dup);
    openForm({ ...p, id: undefined, f: { ...p.f, ky: {} } }); current = null; // phiếu nhân bản không mang theo chữ ký cũ
    $('#form-status').textContent = 'Phiếu mới (nhân bản từ ' + (p.f.td.ten || 'phiếu cũ') + ')';
    $('[data-k="ngayNop"]').value = todayISO();
  }
  else if (d.delp) { if (confirm('Xoá phiếu này? Không thể khôi phục.')) { await db.del('phieu', d.delp); if (current?.id === d.delp) newForm(); renderList(); } }
  else if (d.delc) { if (confirm('Xoá công dân này khỏi danh bạ?')) { await db.del('congdan', d.delc); renderPeople(); } }
  else if (d.pick) fillPerson(await db.get('congdan', d.pick));
  else if (d.sign) openSign(d.sign);
  else if (d.unsign) { delete sigs[d.unsign]; renderSigns(); scheduleAutosave(); }
});
$('#nd-loai').addEventListener('change', composeNd);
$('#nd-thon').addEventListener('input', composeNd);

$('#btn-new').onclick = () => newForm();
$('#btn-add-tv').onclick = () => { const f = readForm(); if (f.tv.length < MAX_TV) { f.tv.push({}); renderTV(f.tv); $(`[data-k="tv.${f.tv.length - 1}.ten"]`).focus(); } };
$('#btn-self-ch').onclick = () => {
  if (!chOn()) return selfChuHo();
  markCh(false); // tắt: xoá phần đã chép để nhập chủ hộ khác
  ['ch.ten', 'ch.cc'].forEach(k => { $(`[data-k="${k}"]`).value = ''; });
  if ($('[data-k="td.qh"]').value === 'Chủ hộ') $('[data-k="td.qh"]').value = '';
  scheduleAutosave();
};
$('#auto-self-ch').onchange = e => {
  const f = readForm();
  if (e.target.checked && (f.td.ten || f.td.cc) && !f.ch.ten && !f.ch.cc) selfChuHo();
};
$('#auto-finish').onclick = () => {
  const n = $('#auto-done').children.length;
  closeScan();
  const filled = $$('#tab-form [data-k^="td."], #tab-form [data-k^="ch."], #tab-form [data-k^="tv."]').filter(el => el.value && !el.matches('[data-k$=".qh"]'));
  if (n) { flash(filled); toast(`Đã nhận ${n} người`, true); }
};
$('#btn-save').onclick = () => { if (confirmComplete('lưu')) { rememberNd(); saveForm(); } };
$('#btn-docx').onclick = async () => {
  if (!confirmComplete('xuất DOCX')) return;
  rememberNd();
  try { const f = readForm(); download(await buildDocx(f), fileName(f) + '.docx'); }
  catch (e) { console.error(e); toast('Lỗi tạo DOCX: ' + e.message); }
};
$('#btn-preview').onclick = async () => {
  if (!confirmComplete('xem / in PDF')) return;
  rememberNd();
  try {
    const blob = await buildDocx(readForm());
    $('#preview-dlg').showModal();
    await renderDocx(blob, $('#preview-area'));
    fitPreview();
  } catch (e) { console.error(e); toast('Lỗi xem trước: ' + e.message); }
};
$('#btn-print').onclick = async () => {
  const f = readForm();
  const old = document.title; document.title = fileName(f); // tên gợi ý khi lưu PDF
  await renderDocx(await buildDocx(f), $('#print-area'));
  window.print();
  document.title = old;
};
// Tải PDF: chụp từng trang đã dựng (đúng như xem trước) rồi ghép thành PDF A4, không qua hộp thoại in nên không sinh trang trắng.
// shortcut: PDF là ảnh (không bôi chọn được chữ); cần chữ thật thì phải dựng PDF bằng thư viện font.
$('#btn-pdf').onclick = async () => {
  const f = readForm(), box = document.createElement('div');
  box.style.cssText = 'position:absolute;left:-9999px;top:0';
  document.body.append(box);
  try {
    await renderDocx(await buildDocx(f), box);
    const pages = [];
    for (const s of $$('section.docx', box)) {
      const c = await html2canvas(s, { scale: 2, backgroundColor: '#fff' });
      pages.push({ w: c.width, h: c.height, data: Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.92).split(',')[1]), ch => ch.charCodeAt(0)) });
    }
    download(makePdf(pages), fileName(f) + '.pdf');
  } catch (e) { console.error(e); toast('Lỗi tạo PDF: ' + e.message); }
  box.remove();
};
function makePdf(pages) { // PDF tối giản: mỗi trang A4 chứa một ảnh JPEG phủ kín
  const enc = new TextEncoder(), parts = [], offs = [], W = 595.28, H = 841.89;
  let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, ...body) => { offs[n] = len; put(`${n} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
  put('%PDF-1.4\n');
  obj(1, '<</Type/Catalog/Pages 2 0 R>>');
  obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
  pages.forEach((p, i) => {
    const o = 3 + i * 3, cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(o, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</Im0 ${o + 2} 0 R>>>>/Contents ${o + 1} 0 R>>`);
    obj(o + 1, `<</Length ${cs.length}>>\nstream\n${cs}\nendstream`);
    obj(o + 2, `<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.data.length}>>\nstream\n`, p.data, '\nendstream');
  });
  const total = 3 + pages.length * 3, xref = len;
  put(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) put(String(offs[n]).padStart(10, '0') + ' 00000 n \n');
  put(`trailer\n<</Size ${total}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
$('#preview-close').onclick = () => $('#preview-dlg').close();

/* ---------- Điền lên Cổng dịch vụ công: chép đoạn code (dữ liệu phiếu + dvc-fill.js) để dán vào Console ---------- */
$('#btn-dvc').onclick = async () => {
  if (!confirmComplete('chép code cho DVC')) return;
  const f = readForm();
  const data = { td: f.td, ch: f.ch, tv: f.tv.filter(t => t.ten || t.cc), nd: f.nd, ndLoai: f.ndLoai, ndThon: (f.ndThon || '').replace(/^thôn\s+/i, '') };
  try {
    const code = await (await fetch('dvc-fill.js')).text();
    // ký tự xuống dòng đặc biệt (U+2028/2029) được viết thành \uXXXX để dòng dữ liệu luôn hợp lệ khi dán vào Console
    const json = JSON.stringify(data).replace(new RegExp(String.fromCharCode(0x2028) + '|' + String.fromCharCode(0x2029), 'g'), c => '\\u' + c.charCodeAt(0).toString(16));
    await navigator.clipboard.writeText(`window.CT01_DATA = ${json};\n${code}`);
    toast('Đã chép code. Mở trang khai trên DVC, nhấn F12 → Console → dán → Enter', true);
  } catch { toast('Không chép được code vào bộ nhớ tạm'); }
};
window.addEventListener('resize', () => { if ($('#preview-dlg').open) fitPreview(); layout(); if (!$('#live').hidden) fitPreview($('#live-doc'), $('#live-area')); });
$('#btn-nav').onclick = () => nav(true);
$('#btn-nav-close').onclick = $('#scrim').onclick = () => nav(false);
addEventListener('keydown', e => { if (e.key === 'Escape' && $('#side').classList.contains('open')) nav(false); });
$('#btn-rail').onclick = () => { lsSet('ct01-rail', document.body.classList.contains('rail') ? '0' : '1'); layout(); };
$('#btn-live').onclick = () => { lsSet('ct01-live', '1'); layout(); };
$('#btn-live-hide').onclick = () => { lsSet('ct01-live', '0'); layout(); };
layout();

$('#tab-form').addEventListener('input', e => {
  const el = e.target;
  if (el.classList.contains('cc')) {
    el.value = el.value.replace(/\D/g, '').slice(0, 12);
    const gt = $(`[data-k="${el.dataset.k.replace(/cc$/, 'gt')}"]`); // người kê khai, thành viên (chủ hộ không có ô giới tính)
    if (gt && genderFromCC(el.value)) { gt.value = genderFromCC(el.value); unmiss(gt); }
  }
  if (el.classList.contains('date')) el.value = fmtDateInput(el.value);
  if (el.classList.contains('invalid')) validate(el);
  if (el.value) unmiss(el);
  if (chOn() && /^td\.(ten|cc)$/.test(el.dataset.k)) selfChuHo();
  const tv = el.closest('.tv'); if (tv) tvSum(tv);
  scheduleAutosave();
});
$('#tab-form').addEventListener('change', scheduleAutosave);
$$('#tab-form input').forEach(i => { i.autocomplete = 'off'; i.enterKeyHint = 'next'; }); // thông tin công dân: không để trình duyệt gợi ý dữ liệu cũ
$('#tab-form').addEventListener('keydown', e => { // Enter = sang ô kế tiếp (ô có danh sách gợi ý thì để Enter chọn gợi ý)
  if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT' || e.target.list) return;
  const f = $$('#tab-form input, #tab-form select, #tab-form textarea').filter(x => x.tabIndex >= 0 && x.offsetParent);
  const n = f[f.indexOf(e.target) + 1];
  if (n) { e.preventDefault(); n.focus(); }
});
$('#tab-form').addEventListener('focusout', e => { if (e.target.matches('input.cc, input.date')) validate(e.target); });
// Họ tên, tên thôn: gõ xong (rời ô) thì viết hoa chữ cái đầu mỗi tiếng: "nguyễn văn a" -> "Nguyễn Văn A"
const capWords = s => s.toLocaleLowerCase('vi').replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('vi'));
console.assert(capWords('nguyễn VĂN  ánh') === 'Nguyễn Văn  Ánh' && capWords('thôn 3') === 'Thôn 3');
document.addEventListener('focusout', e => {
  const el = e.target;
  if (!el.matches('[data-k$="ten"], #nd-thon, #sign-name') || capWords(el.value) === el.value) return;
  el.value = capWords(el.value);
  el.dispatchEvent(new Event('input', { bubbles: true })); // để tự lưu, chép sang chủ hộ, ghép nội dung thôn chạy lại
});

$('#scan-close').onclick = () => closeScan();
$('#scan-dlg').addEventListener('close', pauseCam);
$('#scan-cam').onclick = () => { reopenTries = 0; startCam(); };
$('#scan-img').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) scanImage(f); };
// Dán ảnh (ảnh chụp màn hình, ảnh copy từ trình duyệt, hoặc file ảnh copy từ thư mục) hay kéo-thả ảnh vào hộp quét
const imageFile = dt => [...(dt?.files || [])].find(f => f.type.startsWith('image/'))
  || [...(dt?.items || [])].find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
document.addEventListener('paste', e => {
  if (!$('#scan-dlg').open) return;
  const f = imageFile(e.clipboardData);
  if (f) { e.preventDefault(); scanImage(f); }
});
// Thả ảnh ra ngoài hộp quét: chặn trình duyệt mở ảnh thay cho app (mất phiếu đang nhập)
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
const dlg = $('#scan-dlg');
dlg.addEventListener('dragover', e => { e.preventDefault(); dlg.classList.add('dragging'); });
dlg.addEventListener('dragleave', e => { if (!dlg.contains(e.relatedTarget)) dlg.classList.remove('dragging'); });
dlg.addEventListener('drop', e => {
  e.preventDefault(); dlg.classList.remove('dragging');
  const f = imageFile(e.dataTransfer);
  if (f) scanImage(f); else toast('Chỉ nhận file ảnh. Ảnh kéo từ trang web khác: hãy chuột phải → Sao chép hình ảnh rồi Ctrl+V');
});
$('#cam-select').onchange = e => { lsSet(CAM_KEY, e.target.value); startCam(e.target.value); };
$('#cam-zoom').oninput = e => setZoom(e.target.value);
$('#zoom-in').onclick = () => zoomStep(1);
$('#zoom-out').onclick = () => zoomStep(-1);
$('#scan-text').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); acceptQR(e.target.value); } });
$('#scan-search').addEventListener('input', async e => {
  const list = e.target.value.trim() ? await searchPeople(e.target.value, 20) : [];
  $('#scan-results').innerHTML = list.map(p => `<div class="item"><button class="btn ghost" style="width:100%;justify-content:flex-start;text-align:left;display:block" data-pick="${p.cc}">${personLine(p)}</button></div>`).join('')
    || (e.target.value.trim() ? '<p class="muted">Không tìm thấy.</p>' : '');
});

$('#list-search').addEventListener('input', renderList);
$('#people-search').addEventListener('input', renderPeople);

$('#btn-kho').onclick = () => {
  const url = $('#kho-url').value.trim().replace(/\/+$/, ''), pw = $('#kho-pw').value.trim();
  if (url && !/^https:\/\/.+\/ct01$/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) return toast('Địa chỉ kho phải dạng https://…/ct01');
  url ? localStorage.setItem('ct01-kho', JSON.stringify({ url, pw })) : localStorage.removeItem('ct01-kho');
  startSync();
};
$('#btn-save-settings').onclick = async () => { await db.put('settings', norm($('#set-coquan').value), 'coQuan'); toast('Đã lưu cài đặt'); };
$('#btn-export').onclick = async () => {
  const data = { app: 'ct01', version: 1, exportedAt: new Date().toISOString(),
    phieu: await db.all('phieu'), congdan: await db.all('congdan'), coQuan: await db.get('settings', 'coQuan'),
    ndKhac: await db.get('settings', 'ndKhac'), thonList: await db.get('settings', 'thonList') };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `saoluu_CT01_${todayISO()}.json`);
};
$('#file-import').onchange = async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'ct01') throw new Error('Không phải file sao lưu CT01');
    if (!confirm(`Nhập ${data.phieu.length} phiếu và ${data.congdan.length} công dân? Phiếu trùng sẽ được ghi đè.`)) return;
    for (const p of data.phieu) { await db.put('phieu', p); await savePeople(p.f); }
    for (const c of data.congdan) await db.put('congdan', c);
    if (data.coQuan) await db.put('settings', data.coQuan, 'coQuan');
    if (data.ndKhac) await db.put('settings', data.ndKhac, 'ndKhac');
    if (data.thonList) await db.put('settings', data.thonList, 'thonList');
    loadNdOptions();
    toast('Đã nhập dữ liệu'); loadSettings();
  } catch (err) { toast('Lỗi nhập: ' + err.message); }
};

/* ---------- Chuyển phiếu giữa các máy: nút Gửi (file, có chữ ký) và mã QR (chưa ký) ---------- */
// File cùng dạng với bản sao lưu nên nút "Nhập" nhận được luôn.
async function sendPhieu(p) {
  const name = fileName(p.f) + '.ct01.json';
  const file = new File([JSON.stringify({ app: 'ct01', version: 1, phieu: [p], congdan: [] })], name, { type: 'text/plain' }); // text/plain: loại file mà bảng chia sẻ của Chrome Android/iOS chắc chắn nhận
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; toast('Không mở được bảng chia sẻ (' + e.name + '), tải file về thay thế'); }
  }
  download(file, name); // máy không có bảng chia sẻ: tải về rồi tự chuyển
  toast('Đã tải file về máy: ' + name + '. Chuyển file này sang máy kia rồi bấm Nhập ở tab Cài đặt', true);
}
const pipeBytes = async (bytes, S) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new S('deflate-raw'))).arrayBuffer());
let qrTimer;
async function showQR(p) {
  const raw = new TextEncoder().encode(JSON.stringify({ id: p.id, createdAt: p.createdAt, f: { ...p.f, ky: {} } }));
  const s = btoa(String.fromCharCode(...await pipeBytes(raw, CompressionStream)));
  const tid = Math.random().toString(36).slice(2, 6), parts = s.match(/.{1,600}/g); // 600 ký tự/mã: đủ thưa để camera đọc từ màn hình
  const urls = parts.map((c, i) => { const q = qrcode(0, 'M'); q.addData(`CT01|${tid}|${i + 1}|${parts.length}|${c}`); q.make(); return q.createDataURL(6, 8); });
  let i = 0;
  const tick = () => { $('#qr-img').src = urls[i]; $('#qr-cap').textContent = `Mã ${i + 1}/${urls.length}${urls.length > 1 ? ': máy kia cần quét đủ, giữ camera trước màn hình' : ''}`; i = (i + 1) % urls.length; };
  tick(); clearInterval(qrTimer); if (urls.length > 1) qrTimer = setInterval(tick, 1200);
  $('#qr-dlg').showModal();
}
// Không await trước navigator.share: điện thoại/iPad chỉ cho mở bảng chia sẻ ngay trong lượt chạm, chờ lưu xong là bị từ chối.
function phieuNow() {
  if (!validateAll()) { toast('Có ô nhập sai định dạng (tô đỏ)'); return null; }
  const f = readForm(), now = Date.now();
  current = current ? { ...current, f, updatedAt: now } : { id: newId(), createdAt: now, updatedAt: now, f };
  saveForm(true); // lưu chạy nền; saveForm đọc `current` ngay lập tức nên không lệch
  return current;
}
$('#btn-send').onclick = () => { const p = phieuNow(); if (p) sendPhieu(p); };
$('#btn-qr').onclick = () => { const p = phieuNow(); if (p) showQR(p); };
$('#qr-close').onclick = () => $('#qr-dlg').close();
$('#qr-dlg').addEventListener('close', () => clearInterval(qrTimer));
let qrGot = { tid: '', parts: {} };
async function acceptChunk(raw) { // true khi đã nhận đủ và đã nạp phiếu
  const m = /^CT01\|(\w+)\|(\d+)\|(\d+)\|([A-Za-z0-9+/=]+)$/.exec(raw); if (!m) return false;
  const [, tid, i, n, data] = m;
  if (qrGot.tid !== tid) qrGot = { tid, parts: {} };
  const isNew = !(i in qrGot.parts); qrGot.parts[i] = data;
  const have = Object.keys(qrGot.parts).length;
  if (have < +n) { if (isNew) toast(`Đã nhận ${have}/${n} mã`, true); return false; }
  try {
    const bin = atob(Array.from({ length: +n }, (_, k) => qrGot.parts[k + 1]).join(''));
    const d = JSON.parse(new TextDecoder().decode(await pipeBytes(Uint8Array.from(bin, c => c.charCodeAt(0)), DecompressionStream)));
    if (!d.id || !d.f?.td) throw new Error('mã không đúng dạng phiếu');
    const old = await db.get('phieu', d.id);
    const f = { ...d.f, ky: old?.f?.ky || {} }; // mã QR không mang chữ ký: giữ chữ ký đã có trên máy này
    const p = { id: d.id, createdAt: old?.createdAt || d.createdAt || Date.now(), updatedAt: Date.now(), f };
    await db.put('phieu', p); await savePeople(f);
    qrGot = { tid: '', parts: {} };
    $('#scan-dlg').close(); openForm(p); toast('Đã nhận phiếu: ' + (f.td.ten || ''), true);
    return true;
  } catch (e) { qrGot = { tid: '', parts: {} }; toast('Không đọc được phiếu từ mã QR: ' + e.message); return false; }
}

/* ---------- Khởi động ---------- */
loadNdOptions().then(newForm);
navigator.storage?.persist?.();
dbReady.then(startSync);
document.addEventListener('visibilitychange', () => { if (!document.hidden && syncH) startSync(); }); // máy ngủ dậy: nối lại kho ngay
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

/* ---------- Chẩn đoán (mở app với ?debug): đo kích thước thật trên máy, chỉ có thông số kỹ thuật, không có dữ liệu cá nhân ---------- */
if (/[?&]debug\b/.test(location.search)) {
  const b = document.createElement('button');
  b.textContent = 'Chẩn đoán'; b.style.cssText = 'position:fixed;top:8px;right:8px;z-index:99999;padding:10px 14px';
  b.onclick = async () => {
    const box = document.createElement('div'); box.style.cssText = 'position:absolute;left:-9999px;top:0';
    document.body.append(box);
    await renderDocx(await buildDocx(readForm()), box);
    const cs = (e, p) => getComputedStyle(e)[p];
    const secs = [...box.querySelectorAll('section.docx')];
    const dates = [...box.querySelectorAll('p')].filter(p => /Ngày\s|Ngày /.test(p.textContent) && p.closest('td'));
    const mm = document.createElement('div'); mm.style.cssText = 'height:296mm;width:210mm;position:absolute'; document.body.append(mm);
    const r = {
      ua: navigator.userAgent, win: [innerWidth, innerHeight], dpr: devicePixelRatio, vv: [visualViewport.width, visualViewport.height, visualViewport.scale],
      textSizeAdjust: cs(document.documentElement, 'webkitTextSizeAdjust'),
      fonts: { times: document.fonts.check('11pt "Times New Roman"'), tinos: document.fonts.check('11pt Tinos') },
      mm296px: mm.offsetHeight + 'x' + mm.offsetWidth,
      sections: secs.map(s => [s.offsetWidth, s.offsetHeight, cs(s, 'fontFamily').slice(0, 40)]),
      dates: dates.map(p => ({ t: p.textContent, sw: p.scrollWidth, cw: p.clientWidth, lines: p.getClientRects().length, td: Math.round(p.closest('td').getBoundingClientRect().width), fs: cs(p.querySelector('span') || p, 'fontSize'), ff: cs(p.querySelector('span') || p, 'fontFamily').slice(0, 40) })),
    };
    box.remove(); mm.remove();
    showReport(r);
  };
  document.body.append(b);
  // Thử mở lần lượt từng camera (kể cả camera ảo như NectarLink/Phone Link), xem camera nào có hình
  const showReport = r => {
    const ta = document.createElement('textarea'); ta.value = JSON.stringify(r, null, 1);
    ta.style.cssText = 'position:fixed;inset:8px;z-index:100000;width:calc(100% - 16px);height:calc(100% - 16px);font:12px monospace;background:#fff;color:#000';
    ta.onclick = () => { ta.select(); navigator.clipboard?.writeText(ta.value).catch(() => {}); };
    document.body.append(ta); ta.select();
  };
  const cb = document.createElement('button');
  cb.textContent = 'Chẩn đoán camera'; cb.style.cssText = 'position:fixed;top:56px;right:8px;z-index:99999;padding:10px 14px';
  cb.onclick = async () => {
    const r = { ua: navigator.userAgent, secure: isSecureContext, cams: [] };
    try { (await navigator.mediaDevices.getUserMedia({ video: true })).getTracks().forEach(t => t.stop()); } catch (e) { r.permission = e.name + ': ' + e.message; }
    for (const d of (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput')) {
      const c = { label: d.label, id: d.deviceId.slice(0, 8) };
      for (const [name, video] of [['mặc định', { deviceId: { exact: d.deviceId } }], ['1080p', { deviceId: { exact: d.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }]]) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ video }), t = s.getVideoTracks()[0];
          const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = s;
          const t0 = Date.now(); await Promise.race([v.play().catch(() => { }), new Promise(r => setTimeout(r, 3000))]);
          await new Promise(r => v.requestVideoFrameCallback ? (v.requestVideoFrameCallback(() => r()), setTimeout(r, 3000)) : setTimeout(r, 1000));
          c[name] = { size: v.videoWidth + 'x' + v.videoHeight, ready: v.readyState, muted: t.muted, state: t.readyState, ms: Date.now() - t0, fps: t.getSettings().frameRate };
          s.getTracks().forEach(t => t.stop());
        } catch (e) { c[name] = e.name + ': ' + e.message; }
      }
      r.cams.push(c);
    }
    showReport(r);
  };
  document.body.append(cb);
}
