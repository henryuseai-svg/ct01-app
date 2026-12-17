# Tạo chứng chỉ HTTPS cho kho. Chạy trong Termux: sh tao-chung-chi.sh <IP Tailscale của điện thoại> [tên MagicDNS]
# ca.crt (công khai) cài lên iPad/laptop một lần. ca.key và kho.key là khoá bí mật: không gửi đi đâu.
set -e
cd "$(dirname "$0")"
[ -n "$1" ] || { echo "Cách dùng: sh tao-chung-chi.sh 100.x.y.z [ten-may.tailxxxx.ts.net]"; exit 1; }
SAN="IP:$1"; [ -n "$2" ] && SAN="$SAN,DNS:$2"
if [ ! -f ca.key ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.crt -days 3650 -subj "/CN=Kho CT01 CA" \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
fi
openssl req -newkey rsa:2048 -nodes -keyout kho.key -out kho.csr -subj "/CN=$1"
# iPad chỉ nhận chứng chỉ máy chủ hạn tối đa 825 ngày
printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\n' "$SAN" > kho.ext
openssl x509 -req -in kho.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out kho.crt -days 800 -extfile kho.ext
rm kho.csr kho.ext
chmod 600 ca.key kho.key
echo "Xong: kho.crt cho $SAN (hết hạn sau 800 ngày, chạy lại lệnh này để gia hạn)"
