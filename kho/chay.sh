# Chạy kho CT01 trong Termux, tự chạy lại nếu dừng. Cấu hình nằm trong cauhinh.sh (không đưa lên git).
cd "$(dirname "$0")"
. ./cauhinh.sh
export MATKHAU HOST PORT CERT KEY
termux-wake-lock
while true; do
  node server.js
  echo "Kho dừng (có thể Tailscale chưa bật), chạy lại sau 10 giây…"
  sleep 10
done
