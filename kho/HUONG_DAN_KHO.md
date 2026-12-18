# Biến LG V35 thành kho đồng bộ CT01

Sau khi cài, mọi máy (laptop, iPad, điện thoại) nối vào kho sẽ tự đồng bộ phiếu và danh bạ. Không cần bấm gì thêm. Mất mạng vẫn làm bình thường; có mạng lại thì tự khớp. Đường truyền đi qua Tailscale: mã hoá, chỉ máy trong tài khoản của bạn mới thấy kho. Dùng được cả ở nhà, ở trụ sở lẫn khi đi 4G.

Dữ liệu cũ trên từng máy được gộp vào kho ở lần nối đầu tiên. Hãy **xuất file sao lưu trên từng máy trước khi nối**.

## 1. Cài phần mềm trên LG V35
1. Cài **F-Droid** (f-droid.org). Trong F-Droid, cài **Termux** và **Termux:Boot**. Termux:Boot dùng để kho tự chạy khi điện thoại khởi động.
2. Cài **Tailscale** từ CH Play rồi đăng nhập. Trên laptop và iPad cũng cài Tailscale, đăng nhập **cùng một tài khoản**.
3. Tắt chế độ tiết kiệm pin cho Termux và Tailscale: Cài đặt → Ứng dụng → Termux → Pin → **Không hạn chế**. Làm giống vậy cho Tailscale.
4. Mở Tailscale trên V35 và ghi lại địa chỉ IP của máy. Địa chỉ có dạng `100.x.y.z`.

## 2. Cài kho trong Termux
Mở Termux, gõ lần lượt các lệnh sau:
```sh
pkg update
pkg install nodejs git openssl
git clone --depth 1 https://github.com/henryuseai-svg/ct01-app
cd ct01-app/kho
npm install
sh tao-chung-chi.sh 100.x.y.z
```
Nếu Termux báo không có lệnh `openssl`, gõ thêm `pkg install openssl-tool`.

Tạo file cấu hình bằng lệnh `nano cauhinh.sh` với nội dung dưới đây. Thay địa chỉ IP và đặt mật khẩu riêng dài ít nhất 12 ký tự. Lưu file bằng Ctrl+O, Enter, rồi thoát bằng Ctrl+X.
```sh
MATKHAU='mat-khau-rieng-cua-ban'
PORT=5984
CERT=kho.crt
KEY=kho.key
```
Chạy kho bằng lệnh `sh chay.sh`. Khi thấy dòng `Kho CT01 đang chạy: https://100.x.y.z:5984/ct01` là xong.

Để kho tự chạy khi bật máy, mở Termux:Boot một lần rồi gõ trong Termux:
```sh
mkdir -p ~/.termux/boot
printf '#!/data/data/com.termux/files/usr/bin/sh\nsh ~/ct01-app/kho/chay.sh\n' > ~/.termux/boot/kho.sh
```

## 3. Cài chứng chỉ trên từng máy (làm một lần)
Bước này giúp trình duyệt tin kho, không báo "không an toàn".

- **iPad:** mở **Safari** (không dùng Chrome cho bước này), vào `https://100.x.y.z:5984/ca.crt`. Safari báo trang không riêng tư: bấm Hiển thị chi tiết → truy cập trang web, rồi Cho phép tải hồ sơ. Vào Cài đặt → Đã tải về hồ sơ → Cài đặt. Sau đó vào Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng nhận, rồi bật **Kho CT01 CA**.
- **Laptop (Windows):** mở Chrome, vào cùng địa chỉ trên. Bấm Nâng cao → Tiếp tục để tải file `ca.crt`. Mở file `ca.crt` → Install Certificate → Current User → chọn "Place all certificates in the following store" → **Trusted Root Certification Authorities** → Finish. Tắt hẳn Chrome rồi mở lại.
- **Điện thoại Android khác:** tải `ca.crt` như trên. Vào Cài đặt → Bảo mật → Cài chứng chỉ → **Chứng chỉ CA**.

## 4. Nối app vào kho
Trên mỗi máy, mở app và vào **Cài đặt → Kho đồng bộ**:
- Địa chỉ kho: `https://100.x.y.z:5984/ct01`
- Mật khẩu kho: mật khẩu đã đặt ở `cauhinh.sh`

Bấm **Nối kho**. Nếu Chrome hỏi cho phép truy cập thiết bị trong mạng cục bộ, chọn **Cho phép**. Dòng trạng thái sẽ hiện "Đã đồng bộ lúc …".

Kho chỉ nhận máy trong Tailscale (địa chỉ 100.x); máy khác cùng Wi-Fi bị chặn.

Nếu Tailscale trên V35 báo "Relay server unavailable" và các máy không tới được kho: Tailscale đang đi qua 4G mà mạng 4G chặn máy chủ trung chuyển. Tắt dữ liệu di động để V35 dùng Wi-Fi.

## Lưu ý an toàn
- **Pin:** cắm sạc 24/24 làm pin chóng chai và có thể phồng. Nên dùng ổ cắm hẹn giờ (ví dụ sạc 2 tiếng, nghỉ 4 tiếng). Đặt máy nơi thoáng, trên bề mặt không cháy. Định kỳ xem lưng máy có bị phồng không. Thấy phồng thì rút sạc và ngừng dùng.
- **Mật khẩu và khoá:** `cauhinh.sh`, `ca.key`, `kho.key` chỉ nằm trên V35. Không gửi cho ai và không đưa lên GitHub.
- **Sao lưu:** vẫn xuất file sao lưu định kỳ. Kho là chỗ đồng bộ, không thay cho bản sao lưu.
- **Chứng chỉ hết hạn sau 800 ngày.** Khi đó chạy lại `sh tao-chung-chi.sh 100.x.y.z` rồi khởi động lại kho. Không cần cài lại chứng chỉ trên các máy.
