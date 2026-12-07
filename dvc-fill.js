// Điền dữ liệu tờ khai CT01 (chép từ app bằng nút "📋 DVC") vào trang khai báo trên Cổng dịch vụ công Bộ Công an.
// Chạy dưới dạng bookmarklet trên trang khai báo. Chỉ điền ô, KHÔNG bấm nộp: người dùng tự kiểm tra rồi nộp.
// Hỗ trợ 2 khung trang: Thường trú / Tách hộ / Xác nhận cư trú (chung mã ô) và Tạm trú.
(async () => {
  const PREFIX = 'CT01DVC:';
  const byId = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const jq = window.jQuery;
  const page = byId('txtHH_PERSON_FULLNAME') ? 'tamtru' : byId('txtHH_HEAD_FULLNAME') ? 'thuongtru' : null;
  if (!page) { alert('CT01: không nhận ra trang khai báo cư trú. Hãy mở trang khai (đã chọn thủ tục) rồi bấm lại.'); return; }

  // Lấy dữ liệu: đọc bộ nhớ tạm, trình duyệt không cho thì hỏi người dùng dán vào
  let raw = '';
  try { raw = await navigator.clipboard.readText(); } catch { }
  if (!raw.startsWith(PREFIX)) raw = prompt('CT01: dán dữ liệu đã chép từ app (Ctrl+V) rồi bấm OK') || '';
  if (!raw.startsWith(PREFIX)) { alert('CT01: không có dữ liệu. Trong app CT01 bấm "📋 DVC" trước.'); return; }
  let d;
  try { d = JSON.parse(raw.slice(PREFIX.length)); } catch { alert('CT01: dữ liệu bị hỏng, hãy chép lại từ app.'); return; }

  const done = [], skipped = [];
  const norm = s => String(s ?? '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  const mark = el => { el.style.outline = '2px solid #16a34a'; el.nextElementSibling?.classList.contains('select2') && (el.nextElementSibling.style.outline = '2px solid #16a34a'); };
  function setText(id, value, label) {
    if (!value) return;
    const el = byId(id);
    if (!el) { skipped.push(`${label}: không thấy ô trên trang`); return; }
    el.focus();
    el.value = value;
    for (const t of ['input', 'keyup', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }));
    if (jq && jq(el).data('datepicker')) jq(el).datepicker('update', value);
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    mark(el); done.push(label);
  }
  function setSelect(id, text, label) {
    if (!text) return;
    const el = byId(id);
    if (!el) { skipped.push(`${label}: không thấy ô trên trang`); return; }
    const opt = [...el.options].find(o => norm(o.textContent) === norm(text));
    if (!opt) { skipped.push(`${label}: trang không có lựa chọn "${text}"`); return; }
    if (jq) jq(el).val(opt.value).trigger('change');
    else { el.value = opt.value; el.dispatchEvent(new Event('change', { bubbles: true })); }
    mark(el); done.push(label);
  }
  // Thêm dòng thành viên i (nút "+" ở dòng cuối) và đợi các ô của dòng đó xuất hiện
  async function ensureRow(i) {
    if (byId('txtFULLNAME_CUNGTD' + i)) return true;
    const add = [...document.querySelectorAll('.add_CUNGTD')].filter(a => a.offsetParent !== null).pop();
    if (!add) return false;
    add.click();
    for (let t = 0; t < 30 && !byId('txtFULLNAME_CUNGTD' + i); t++) await sleep(100);
    return !!byId('txtFULLNAME_CUNGTD' + i);
  }

  const td = d.td || {}, ch = d.ch || {};
  const thon = d.ndThon ? 'Thôn ' + d.ndThon : '';
  if (page === 'thuongtru') {
    setText('txtFULLNAME', td.ten, 'Họ tên');
    setSelect('cboFORMAT_DATE', 'Ngày tháng năm', 'Định dạng ngày sinh'); await sleep(200);
    setText('txtBIRTH_DATE', td.ns, 'Ngày sinh');
    setSelect('cboGENDER_ID', td.gt, 'Giới tính');
    setText('txtID_CARD_NUMBER', td.cc, 'Số ĐDCN');
    setText('txtPHONE_NUMBER', td.sdt, 'Số điện thoại');
    setText('txtEMAIL', td.email, 'Email');
    if (d.ndLoai === 'Đăng ký thường trú') setText('txtSUGGEST_DETAIL_ADDR', thon, 'Địa chỉ chi tiết nơi đề nghị');
    setText('txtHH_HEAD_FULLNAME', ch.ten, 'Họ tên chủ hộ');
    setSelect('cboRELATIONSHIP_WITH_HHHEAD_ID', td.qh, 'Quan hệ với chủ hộ');
    setText('txtID_CARD_NUMBER_HHEAD', ch.cc, 'Số ĐDCN chủ hộ');
    setText('txtCHANGED_CONTENT_NOTE', d.nd, 'Nội dung đề nghị');
  } else {
    setText('txtFULLNAME', td.ten, 'Họ tên');
    setSelect('cboDATE_FORMAT', 'Ngày tháng năm', 'Định dạng ngày sinh'); await sleep(200);
    setText('txtDOB', td.ns, 'Ngày sinh');
    setSelect('cboGENDER_CODE', td.gt, 'Giới tính');
    setText('txtIDENTIFIER_NUMBER', td.cc, 'Số ĐDCN');
    setText('txtPHONE_NUMBER', td.sdt, 'Số điện thoại');
    setText('txtEMAIL', td.email, 'Email');
    if (d.ndLoai === 'Đăng ký tạm trú') setText('txtSUGGEST_ADDRESS', thon, 'Địa chỉ chi tiết nơi đề nghị');
    setText('txtHH_PERSON_FULLNAME', ch.ten, 'Họ tên chủ hộ');
    setSelect('cboHH_PERSON_RELATIONSHIP_CODE', td.qh, 'Quan hệ với chủ hộ');
    setText('txtHH_PERSON_IDENTIFIER_NUMBER', ch.cc, 'Số ĐDCN chủ hộ');
    setText('txtCHANGED_NOTE', d.nd, 'Nội dung đề nghị');
  }

  // Thành viên cùng thay đổi
  const tv = (d.tv || []).filter(t => t.ten || t.cc);
  for (let i = 0; i < tv.length; i++) {
    const t = tv[i], n = `Thành viên ${i + 1}`;
    if (!await ensureRow(i)) { skipped.push(`${n} trở đi: không thêm được dòng trong bảng thành viên`); break; }
    setText('txtFULLNAME_CUNGTD' + i, t.ten, n + ' - họ tên');
    if (page === 'tamtru') setSelect('cboDATE_FORMAT_CUNGTD' + i, 'Ngày tháng năm', n + ' - định dạng ngày');
    setText('txtDOB_CUNGTD' + i, t.ns, n + ' - ngày sinh');
    setSelect('cboGENDER_CUNGTD' + i, t.gt, n + ' - giới tính');
    setText('txtIDENTIFIER_NOCARD_NUMBER_CUNGTD' + i, t.cc, n + ' - số ĐDCN');
    setSelect('cboRELATIONSHIP_CHUHO_CUNGTD' + i, t.qh, n + ' - quan hệ');
  }

  // Báo kết quả ngay trên trang
  byId('ct01-dvc-box')?.remove();
  const box = document.createElement('div');
  box.id = 'ct01-dvc-box';
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:380px;max-height:60vh;overflow:auto;background:#fff;color:#111;border:2px solid #16a34a;border-radius:10px;padding:12px 14px;font:14px/1.45 Arial,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)';
  const li = a => a.map(s => `<li>${s.replace(/</g, '&lt;')}</li>`).join('');
  box.innerHTML = `<b style="font-size:15px">CT01: đã điền ${done.length} ô (viền xanh)</b>`
    + (skipped.length ? `<div style="margin-top:6px;color:#b45309"><b>Chưa điền được:</b><ul style="margin:4px 0 0 18px;padding:0">${li(skipped)}</ul></div>` : '')
    + `<div style="margin-top:6px;color:#444">Tự chọn: Tỉnh/Xã nơi đề nghị, các ô còn trống. Kiểm tra lại toàn bộ rồi mới bấm Nộp.</div>`
    + `<button style="margin-top:8px;padding:4px 12px;cursor:pointer">Đóng</button>`;
  box.querySelector('button').onclick = () => box.remove();
  document.body.appendChild(box);
})();
