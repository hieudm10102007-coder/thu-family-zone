import {
  getSavedPlayerName,
  savePlayerName,
  loadUiText,
  showToast,
  initRulesModal
} from './common.js';

let selectedGame = 'tienlen';
let uiText = null;

async function init() {
  uiText = await loadUiText();
  await initRulesModal();

  const nameInput = document.getElementById('player-name');
  const codeInput = document.getElementById('room-code-input');
  const pickTienLen = document.getElementById('pick-tienlen');
  const pickMeoNo = document.getElementById('pick-meonno');

  nameInput.value = getSavedPlayerName();

  function updateGameButtons() {
    pickTienLen.className = selectedGame === 'tienlen' ? 'btn btn-primary' : 'btn btn-secondary';
    pickMeoNo.className = selectedGame === 'meonno' ? 'btn btn-primary' : 'btn btn-secondary';
  }

  pickTienLen.addEventListener('click', () => {
    selectedGame = 'tienlen';
    updateGameButtons();
  });

  pickMeoNo.addEventListener('click', () => {
    selectedGame = 'meonno';
    updateGameButtons();
  });

  document.getElementById('btn-create-room').addEventListener('click', () => {
    const name = nameInput.value.trim() || 'Thành viên nhà Thù';
    savePlayerName(name);
    const targetPage = selectedGame === 'meonno' ? '/meonno.html' : '/tienlen.html';
    window.location.href = `${targetPage}?action=create`;
  });

  document.getElementById('btn-join-room').addEventListener('click', () => {
    const code = codeInput.value.trim().toUpperCase();
    if (!code) {
      showToast(uiText?.errors?.roomNotFound || 'Vui lòng nhập mã phòng.');
      return;
    }
    const name = nameInput.value.trim() || 'Thành viên nhà Thù';
    savePlayerName(name);
    const targetPage = selectedGame === 'meonno' ? '/meonno.html' : '/tienlen.html';
    window.location.href = `${targetPage}?action=join&room=${encodeURIComponent(code)}`;
  });
}

init();
