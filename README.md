[README.md](https://github.com/user-attachments/files/35822012/README.md)
# 🏡 Thù family's zone

Góc chơi bài gia đình 2 người trực tuyến (thời gian thực qua Socket.IO) gồm ba trò chơi:
1. **Tiến lên miền Nam** (luật gia đình 2 người, tính điểm tích lũy, chặt hàng, tới trắng, thối, cóng).
2. **Mèo nổ** (luật 2 người có hệ thống 3 tim, 11 loại lá, cửa sổ 5 giây dùng **Chặn Đứng / Nope**, cộng dồn **Tấn Công / Attack**).
3. **Đối Kháng** (đấu bài 1-1: tướng, 4 làn quân, phép, bẫy, điểm triệu hồi tăng dần).

## Cấu trúc thư mục

```text
thu-family-zone/
├─ server.js                    # Express + Socket.io: phòng, sẵn sàng, đếm ngược kết nối lại
├─ games/
│  ├─ tienlen.js, tienlen_game.js   # Luật Tiến lên và lớp trạng thái ván
│  ├─ meonno.js                 # Luật & trạng thái Mèo nổ
│  └─ doikhang.js               # Luật & trạng thái Đối Kháng
├─ public/
│  ├─ index.html                # Sảnh chính: nhập tên, chọn game, tạo/vào phòng
│  ├─ tienlen.html              # Bàn chơi Tiến lên miền Nam
│  ├─ meonno.html               # Bàn chơi Mèo nổ
│  ├─ doikhang.html             # Bàn chơi Đối Kháng
│  ├─ css/style.css             # Giao diện responsive cho điện thoại & máy tính
│  ├─ data/
│  │  ├─ vi_ui.json             # Toàn bộ nhãn giao diện, thông báo lỗi & nhật ký ván
│  │  └─ meo_no_cards.json      # Dữ liệu lá bài Mèo nổ
│  ├─ partials/
│  │  └─ luat_choi.html         # Modal luật chơi cho cả 2 trò
│  └─ js/
│     ├─ common.js              # Tiện ích dùng chung (mã người chơi, toast, modal)
│     ├─ lobby.js               # Xử lý sảnh chính
│     ├─ tien_len_render.js     # Render lá bài Tiến lên & Mèo nổ
│     ├─ tienlen_client.js      # Client Tiến lên miền Nam
│     ├─ meonno_client.js       # Client Mèo nổ
│     ├─ doikhang_client.js     # Client Đối Kháng
│     └─ music.js               # Nhạc nền, nút bật/tắt, âm lượng, bài tiếp
├─ package.json
└─ README.md

## Giao thức Socket.IO (chung cho cả ba trò)

Client gửi: `create_room`, `join_room`, `toggle_ready`, `game_action`, `leave_room`.
Server gửi: `room_joined`, `room_state` (mỗi người một bản riêng, kèm `serverTime`), `game_log`, `game_error`, `reconnect_countdown`.

Client tự vào lại phòng mỗi lần socket kết nối lại. Khi một người rớt mạng, người còn lại thấy đếm ngược 60 giây (đổi bằng biến môi trường `GRACE_MS`). Quá hạn thì ván bị hủy và người rớt bị gỡ khỏi phòng.

## Chạy và kiểm thử

```bash
npm install
npm start        # http://localhost:3000
npm test         # luật từng trò + kiểm thử server qua socket thật
```
