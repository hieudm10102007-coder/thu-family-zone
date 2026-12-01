/**
 * Nhạc nền cho Thù family's zone.
 * - Đọc danh sách bài từ /music/playlist.json
 * - Phát ngẫu nhiên KHÔNG LẶP: xáo cả danh sách, phát hết rồi mới xáo lại
 *   (bài đầu vòng mới luôn khác bài cuối vòng trước)
 * - Nút 🎵 bật/tắt + thanh âm lượng, nhớ lựa chọn bằng localStorage
 * - Trình duyệt chặn tự phát âm thanh => nhạc bắt đầu ở lần chạm/bấm đầu tiên
 * - Tạm dừng khi chuyển sang tab khác, tự phát lại khi quay về
 */

const PLAYLIST_URL = '/music/playlist.json';
const STORAGE_KEY = 'tfz_music_settings';
const DEFAULT_VOLUME = 0.3;

let tracks = [];
let queue = [];
let lastPlayed = null;
let failCount = 0;
let started = false;

const audio = new Audio();
audio.preload = 'none';

const settings = loadSettings();
let fadeTimer = null;

/* ---------- Cài đặt (nhớ lựa chọn) ---------- */

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      muted: Boolean(saved.muted),
      volume: typeof saved.volume === 'number' ? saved.volume : DEFAULT_VOLUME
    };
  } catch {
    return { muted: false, volume: DEFAULT_VOLUME };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* bỏ qua nếu trình duyệt chặn localStorage */
  }
}

/* ---------- Chọn bài ngẫu nhiên không lặp ---------- */

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function nextTrack() {
  if (queue.length === 0) {
    queue = shuffle(tracks);
    // Tránh bài đầu vòng mới trùng với bài vừa phát cuối vòng trước
    if (queue.length > 1 && queue[0] === lastPlayed) {
      const last = queue.length - 1;
      [queue[0], queue[last]] = [queue[last], queue[0]];
    }
  }
  lastPlayed = queue.shift();
  return lastPlayed;
}

/* ---------- Phát / dừng ---------- */

function fadeTo(target, ms = 800, done) {
  clearInterval(fadeTimer);
  const from = audio.volume;
  const steps = 16;
  let i = 0;
  fadeTimer = setInterval(() => {
    i++;
    audio.volume = Math.min(1, Math.max(0, from + ((target - from) * i) / steps));
    if (i >= steps) {
      clearInterval(fadeTimer);
      done?.();
    }
  }, ms / steps);
}

function playNext() {
  if (tracks.length === 0) return;
  const track = nextTrack();
  audio.src = track.file;
  audio.title = track.title || '';
  updateButton();

  audio.volume = 0;
  audio
    .play()
    .then(() => {
      started = true;
      failCount = 0;
      if (!settings.muted) fadeTo(settings.volume, 1500);
    })
    .catch(() => {
      // Chưa được phép tự phát: chờ người chơi chạm/bấm lần đầu
      waitForGesture();
    });
}

let gestureBound = false;
function waitForGesture() {
  if (gestureBound || started) return;
  gestureBound = true;
  const kick = () => {
    window.removeEventListener('pointerdown', kick);
    window.removeEventListener('keydown', kick);
    gestureBound = false;
    if (!settings.muted) {
      if (audio.src) {
        audio.volume = 0;
        audio.play().then(() => {
          started = true;
          fadeTo(settings.volume, 1500);
        }).catch(() => {});
      } else {
        playNext();
      }
    }
  };
  window.addEventListener('pointerdown', kick, { once: true });
  window.addEventListener('keydown', kick, { once: true });
}

// Hết bài => sang bài kế tiếp
audio.addEventListener('ended', playNext);

// File lỗi/không tìm thấy => bỏ qua, nhưng dừng hẳn nếu TẤT CẢ đều lỗi
audio.addEventListener('error', () => {
  failCount++;
  if (failCount >= tracks.length) {
    console.warn('[music] Không phát được bài nào, kiểm tra thư mục /music/');
    return;
  }
  playNext();
});

// Người chơi bấm ⏭ để chuyển sang bài kế tiếp
function skipTrack() {
  if (tracks.length === 0) return;
  if (settings.muted) {
    settings.muted = false;
    saveSettings();
  }
  failCount = 0;
  playNext();
}

/* ---------- Giao diện: nút 🎵 + thanh âm lượng ---------- */

let btn = null;
let slider = null;

function injectStyle() {
  const style = document.createElement('style');
  style.textContent = `
    .music-controls { display: inline-flex; align-items: center; gap: 0.35rem; }
    .music-volume { width: 70px; accent-color: var(--primary-orange); cursor: pointer; }
    @media (max-width: 520px) { .music-volume { display: none; } }
    @keyframes musicSpin { to { transform: rotate(360deg); } }
    #btn-music.is-playing .music-icon { display: inline-block; animation: musicSpin 3s linear infinite; }
  `;
  document.head.appendChild(style);
}

function buildControls() {
  const leave = document.getElementById('btn-leave');
  if (!leave) return;

  injectStyle();

  const wrap = document.createElement('span');
  wrap.className = 'music-controls';

  slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'music-volume';
  slider.min = '0';
  slider.max = '1';
  slider.step = '0.05';
  slider.value = String(settings.volume);
  slider.setAttribute('aria-label', 'Âm lượng nhạc nền');
  slider.addEventListener('input', () => {
    settings.volume = Number(slider.value);
    if (settings.volume > 0 && settings.muted) settings.muted = false;
    saveSettings();
    clearInterval(fadeTimer);
    audio.volume = settings.muted ? 0 : settings.volume;
    updateButton();
  });

  btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'btn-music';
  btn.className = 'btn btn-secondary';
  btn.style.cssText = 'padding: 0.35rem 0.75rem; font-size: 0.82rem;';
  btn.addEventListener('click', toggleMute);

  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.id = 'btn-music-next';
  nextBtn.className = 'btn btn-secondary';
  nextBtn.style.cssText = 'padding: 0.35rem 0.75rem; font-size: 0.82rem;';
  nextBtn.textContent = '⏭';
  nextBtn.title = 'Bài tiếp theo';
  nextBtn.setAttribute('aria-label', 'Bài tiếp theo');
  nextBtn.addEventListener('click', skipTrack);

  wrap.append(slider, btn, nextBtn);
  leave.parentElement.insertBefore(wrap, leave);
  updateButton();
}

function updateButton() {
  if (!btn) return;
  const on = !settings.muted && settings.volume > 0;
  btn.innerHTML = on
    ? '<span class="music-icon">🎵</span>'
    : '<span class="music-icon">🔇</span>';
  btn.classList.toggle('is-playing', on && !audio.paused);
  btn.title = on
    ? `Đang phát: ${audio.title || 'nhạc nền'} (bấm để tắt)`
    : 'Bật nhạc nền';
}

function toggleMute() {
  settings.muted = !settings.muted;
  saveSettings();

  if (settings.muted) {
    fadeTo(0, 300, () => {
      audio.pause();
      updateButton();
    });
  } else {
    if (!audio.src) {
      playNext();
    } else {
      audio.volume = 0;
      audio.play().then(() => {
        started = true;
        fadeTo(settings.volume, 800);
        updateButton();
      }).catch(() => {});
    }
  }
  updateButton();
}

/* ---------- Tạm dừng khi sang tab khác ---------- */

document.addEventListener('visibilitychange', () => {
  if (!started) return;
  if (document.hidden) {
    audio.pause();
  } else if (!settings.muted) {
    audio.play().then(updateButton).catch(() => {});
  }
  updateButton();
});

audio.addEventListener('play', updateButton);
audio.addEventListener('pause', updateButton);

/* ---------- Khởi động ---------- */

export async function initMusic() {
  try {
    const res = await fetch(PLAYLIST_URL, { cache: 'no-cache' });
    if (!res.ok) return;
    const list = await res.json();
    tracks = (Array.isArray(list) ? list : []).filter((t) => t && t.file);
  } catch {
    return; // không có playlist thì thôi, game vẫn chạy bình thường
  }
  if (tracks.length === 0) return;

  buildControls();
  if (!settings.muted) {
    playNext();
  }
}
