<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Thù family's zone</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Nunito:wght@600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/css/style.css" />
</head>
<body>
  <main class="lobby">
    <div style="text-align: center;">
      <h1 style="font-size: 1.75rem; color: var(--primary-orange);">🏡 Thù family's zone</h1>
      <p style="color: var(--text-muted); font-size: 0.95rem; margin-top: 0.25rem;">
        Góc chơi bài ấm áp 2 người của nhà Thù
      </p>
    </div>

    <div>
      <label for="player-name" style="display: block; font-weight: 700; margin-bottom: 0.35rem;">
        Tên của bạn
      </label>
      <input
        id="player-name"
        type="text"
        maxlength="20"
        placeholder="Nhập tên hiển thị..."
        style="width: 100%; padding: 0.7rem 0.95rem; border-radius: 12px; border: 2px solid var(--border-warm); font-family: inherit; font-size: 1rem; font-weight: 700;"
      />
    </div>

    <div>
      <span style="display: block; font-weight: 700; margin-bottom: 0.45rem;">Chọn trò chơi</span>
      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.65rem;">
        <button type="button" class="btn btn-primary" data-select-game="tienlen" id="pick-tienlen">
          🃏 Tiến lên
        </button>
        <button type="button" class="btn btn-secondary" data-select-game="meonno" id="pick-meonno">
          💣 Mèo nổ
        </button>
        <button type="button" class="btn btn-secondary" data-select-game="doikhang" id="pick-doikhang">
          ⚔️ Đối Kháng
        </button>
      </div>
    </div>

    <hr style="border: none; border-top: 2px dashed var(--border-warm);" />

    <button type="button" class="btn btn-primary" id="btn-create-room" style="width: 100%;">
      ➕ Tạo phòng mới
    </button>

    <div style="display: flex; gap: 0.5rem;">
      <input
        id="room-code-input"
        type="text"
        maxlength="6"
        placeholder="Nhập mã phòng (VD: AB12)"
        style="flex: 1; padding: 0.65rem 0.9rem; border-radius: 12px; border: 2px solid var(--border-warm); font-family: inherit; font-weight: 800; text-transform: uppercase;"
      />
      <button type="button" class="btn btn-secondary" id="btn-join-room">
        Vào phòng
      </button>
    </div>

    <div style="text-align: center; margin-top: 0.25rem;">
      <button type="button" class="btn btn-secondary" id="btn-open-rules">
        📖 Luật chơi
      </button>
    </div>
  </main>

  <div id="rules-container"></div>
  <div id="toast" class="toast" hidden></div>

  <script type="module" src="/js/lobby.js"></script>
</body>
</html>
