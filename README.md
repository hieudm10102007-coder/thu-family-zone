[README.md](https://github.com/user-attachments/files/35821907/README.md)
# 🏡 Thù family's zone

Góc chơi bài gia đình 2 người trực tuyến (thời gian thực qua Socket.IO) gồm hai trò chơi:
1. **Tiến lên miền Nam** (luật gia đình 2 người, tính điểm tích lũy, chặt hàng, tới trắng, thối, cóng).
2. **Mèo nổ** (luật 2 người với 8 loại lá cơ bản, cửa sổ 5 giây dùng **Chặn Đứng / Nope**, cộng dồn **Tấn Công / Attack**).

## Cấu trúc thư mục

```text
thu-family-zone/
├─ server.js                    # Express + Socket.io, quản lý phòng & kết nối lại
├─ games/
│  ├─ tienlen.js                # Luật & trạng thái Tiến lên miền Nam
│  └─ meonno.js                 # Luật & trạng thái Mèo nổ
├─ public/
│  ├─ index.html                # Sảnh chính: nhập tên, chọn game, tạo/vào phòng
│  ├─ tienlen.html              # Bàn chơi Tiến lên miền Nam
│  ├─ meonno.html               # Bàn chơi Mèo nổ
│  ├─ css/style.css             # Giao diện responsive cho điện thoại & máy tính
│  ├─ data/
│  │  ├─ vi_ui.json             # Toàn bộ nhãn giao diện, thông báo lỗi & nhật ký ván
│  │  └─ meo_no_cards.json      # Dữ liệu 8 loại lá bài Mèo nổ
│  ├─ partials/
│  │  └─ luat_choi.html         # Modal luật chơi cho cả 2 trò
│  └─ js/
│     ├─ common.js              # Tiện ích dùng chung (mã người chơi, toast, modal)
│     ├─ lobby.js               # Xử lý sảnh chính
│     ├─ tien_len_render.js     # Render lá bài Tiến lên & Mèo nổ
│     ├─ tienlen_client.js      # Client Tiến lên miền Nam
│     └─ meonno_client.js       # Client Mèo nổ
├─ package.json
└─ README.md
