# App điền mẫu CT01 (phương án A, chạy offline)

Toàn bộ việc điền mẫu, xuất DOCX/PDF và lưu phiếu đều diễn ra trong trình duyệt của từng thiết bị.
Dữ liệu công dân được lưu trong trình duyệt (IndexedDB) và không gửi đi đâu.

## Dùng trên điện thoại / máy tính bảng

Mở **https://henryuseai-svg.github.io/ct01-app/** rồi chọn "Thêm vào màn hình chính"
(Chrome: menu ⋮ → Thêm vào màn hình chính / Cài đặt ứng dụng; Safari: nút Chia sẻ → Thêm vào MH chính).
Sau lần mở đầu tiên app chạy được cả khi không có mạng. Phiếu lưu riêng trên từng thiết bị.

Cập nhật bản trên mạng sau khi sửa code (tăng `CACHE` trong `sw.js` trước):
```
git add -A
git commit -m "mô tả thay đổi"
git push
```
GitHub Pages tự cập nhật sau khoảng 1 phút.

## Điền lên Cổng dịch vụ công (dvc-fill.js)

Dùng: bấm **📋 DVC** trong phiếu (app chép sẵn đoạn code kèm dữ liệu) → mở trang khai trên Cổng DVC, chọn thủ tục
→ nhấn **F12 → Console**, dán, Enter (lần đầu Chrome yêu cầu gõ `allow pasting` rồi Enter).

- Nhận 2 khung trang: Thường trú / Tách hộ / Xác nhận cư trú (chung mã ô) và Tạm trú.
- Điền: họ tên, ngày sinh, giới tính, số ĐDCN, SĐT, email, chủ hộ, quan hệ, nội dung đề nghị, thôn (khi đăng ký thường trú/tạm trú), bảng thành viên.
- Không điền: tỉnh/xã, ngày tạm trú, lệ phí, giấy tờ. **Không bấm Nộp.**
- Cổng đổi mã ô thì sửa `dvc-fill.js` rồi đẩy lên; không cần cài gì thêm.

## Mở app bằng biểu tượng

Bấm đúp vào lối tắt **Tờ khai CT01** trong thư mục `CT01 App`. Lối tắt này chạy `tools/mo_app.pyw`:
- bật máy chủ nội bộ nếu máy chủ chưa chạy (không hiện cửa sổ đen);
- mở app trong một cửa sổ riêng, không có thanh địa chỉ (dùng Chrome, nếu không có thì dùng Edge).

Nếu cần tạo lại lối tắt thì làm như sau:
- Đích (target): `pythonw.exe "D:\Project\WEB APP HC\CT01 App\tools\mo_app.pyw"`
- Biểu tượng: `icon.ico`

## Chạy thử trên máy tính

```
python -m http.server 8765 --bind 127.0.0.1 --directory "CT01 App"
```
Sau đó mở http://127.0.0.1:8765

Lưu ý: không mở trực tiếp file `index.html` bằng cách nhấp đúp, vì trình duyệt sẽ chặn việc đọc file mẫu và chặn camera.

## Cấu trúc

| File | Vai trò |
|---|---|
| `index.html`, `style.css`, `app.js` | Giao diện và xử lý |
| `templates/CT01.docx` | Mẫu Word có các ô `{{...}}` |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | Cho phép cài như ứng dụng và chạy không cần mạng |
| `tools/build_tpl.py` | Tạo lại `templates/CT01.docx` từ file `CT01/CT01_Placeholder CLAUDE.docx` |

## Sửa mẫu Word

1. Sửa file `CT01/CT01_Placeholder CLAUDE.docx`.
2. Chạy lệnh sau để tạo lại mẫu cho app (script sẽ thêm dòng 10, ghi số TT và dọn trang trắng):
   ```
   python "CT01 App/tools/build_tpl.py" "CT01/CT01_Placeholder CLAUDE.docx" "CT01 App/templates/CT01.docx"
   ```
3. Tăng `CACHE` trong `sw.js` (ví dụ `ct01-v2`) để các máy đã cài app nhận bản mới.

## Dữ liệu

- Mỗi thiết bị lưu dữ liệu riêng.
- Vào **Cài đặt → Xuất file sao lưu** để sao lưu, và dùng **Nhập file sao lưu** để chuyển dữ liệu sang máy khác.
- Nếu xoá dữ liệu trình duyệt hoặc gỡ app thì sẽ mất phiếu, vì vậy cần sao lưu định kỳ.
