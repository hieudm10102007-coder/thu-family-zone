/**
 * Shared client utilities: player identity, toast notifications, rules modal loader, and i18n formatting.
 */

export function getOrCreatePlayerId() {
  let pid = sessionStorage.getItem('tfz_player_id');
  if (!pid) {
    pid = 'p_' + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('tfz_player_id', pid);
  }
  return pid;
}

export function getSavedPlayerName() {
  return localStorage.getItem('tfz_player_name') || '';
}

export function savePlayerName(name) {
  localStorage.setItem('tfz_player_name', name.trim());
}

export async function loadUiText() {
  const res = await fetch('/data/vi_ui.json');
  return res.json();
}

export function formatTemplate(template, params = {}) {
  if (!template) return '';
  return template.replace(/\{(\w+)\}/g, (_, key) =>
    params[key] !== undefined ? String(params[key]) : `{${key}}`
  );
}

let toastTimeout = null;
export function showToast(message, durationMs = 2800) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.hidden = true;
  }, durationMs);
}

export async function initRulesModal(openBtnId = 'btn-open-rules') {
  const container = document.getElementById('rules-container');
  if (!container) return;

  const res = await fetch('/partials/luat_choi.html');
  container.innerHTML = await res.text();

  const modal = document.getElementById('rules-modal');
  const openBtn = document.getElementById(openBtnId);
  const closeBtn = modal?.querySelector('[data-close-modal]');

  if (openBtn && modal) {
    openBtn.addEventListener('click', () => {
      modal.hidden = false;
    });
  }
  if (closeBtn && modal) {
    closeBtn.addEventListener('click', () => {
      modal.hidden = true;
    });
  }
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.hidden = true;
    });
  }
}

export function appendLogLine(logEl, text) {
  if (!logEl || !text) return;
  const line = document.createElement('div');
  line.textContent = text;
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}
