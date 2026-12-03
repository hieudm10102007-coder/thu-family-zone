const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const tienlen = require("./games/tienlen_game");
const meonno = require("./games/meonno");
const doikhang = require("./games/doikhang");

const GAME_MODULES = { tienlen, meonno, doikhang };
// Đối Kháng tự phát log qua hook onLog; hai game còn lại trả log trong kết quả.
const LOGS_VIA_HOOK = new Set(["doikhang"]);

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GRACE_MS = Number(process.env.GRACE_MS) || 60000;
const MAX_PLAYERS = 2;

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));
app.get("/health", (_req, res) => res.send("ok"));

const rooms = new Map();

/* ==========================================================================
   Tiện ích
   ========================================================================== */

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function cleanName(name) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 24) || "Người chơi";
}

function cleanPlayerId(id) {
  return typeof id === "string" && /^[\w-]{1,64}$/.test(id) ? id : null;
}

function findRoom(code) {
  return rooms.get(String(code ?? "").trim().toUpperCase());
}

function viewFor(room, viewerId) {
  return {
    roomCode: room.code,
    game: room.game,
    status: room.status,
    serverTime: Date.now(),
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      ready: p.ready,
      connected: p.connected,
      score: p.score || 0
    })),
    gameState: room.gameState ? GAME_MODULES[room.game].getPublicState(room.gameState, viewerId) : null
  };
}

function broadcast(room) {
  for (const p of room.players) {
    if (p.connected && p.socketId) io.to(p.socketId).emit("room_state", viewFor(room, p.id));
  }
}

function emitLogs(room, logs) {
  for (const log of logs || []) io.to(room.code).emit("game_log", { key: log.key, params: log.params });
}

/* ==========================================================================
   Vòng đời phòng
   ========================================================================== */

function clearGameTimers(room) {
  const state = room.gameState;
  if (state && state.nopeTimer) {
    clearTimeout(state.nopeTimer);
    state.nopeTimer = null;
  }
}

function stopGrace(room) {
  if (room.graceTimer) {
    clearInterval(room.graceTimer);
    room.graceTimer = null;
  }
}

function destroyRoom(room) {
  stopGrace(room);
  clearGameTimers(room);
  rooms.delete(room.code);
}

function backToLobby(room) {
  clearGameTimers(room);
  room.gameState = null;
  room.status = "lobby";
  room.started = false;
  for (const p of room.players) p.ready = false;
}

function resetMatch(room) {
  backToLobby(room);
  room.lastWinnerId = null;
  room.lastToiTrangId = null;
  for (const p of room.players) p.score = 0;
}

function expireGrace(room) {
  stopGrace(room);
  if (room.players.every((p) => !p.connected)) return destroyRoom(room);

  const wasPlaying = room.status === "playing";
  room.players = room.players.filter((p) => p.connected);
  resetMatch(room);
  io.to(room.code).emit("game_error", { key: wasPlaying ? "gameCancelled" : "opponentLeft" });
  broadcast(room);
}

function startGrace(room) {
  if (room.graceTimer) return;
  let left = Math.round(GRACE_MS / 1000);
  room.graceTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) return expireGrace(room);
    if (room.status === "playing") io.to(room.code).emit("reconnect_countdown", { seconds: left });
  }, 1000);
}

function hooksFor(room) {
  return {
    onLog: (key, params) => io.to(room.code).emit("game_log", { key, params }),
    // Chỉ Mèo Nổ có bộ đếm giờ chạy ngầm (cửa sổ Nope), cần broadcast khi hết giờ.
    onStateChange:
      room.game === "meonno"
        ? () => {
            if (rooms.get(room.code) === room && room.gameState) broadcast(room);
          }
        : undefined
  };
}

function roundOverOf(room, result) {
  if (result?.roundOver) return result.roundOver;
  const gs = room.gameState;
  if (!gs) return null;
  if (room.game === "doikhang" && gs.roundOver) return gs.roundOver;
  if (room.game === "tienlen" && gs.status === "ended") return { winnerId: gs.winnerId, scoreDelta: null };
  return null;
}

// Gom điểm và chuyển phòng sang trạng thái "ended" khi ván kết thúc.
function settleRound(room, result, { instantWin = false } = {}) {
  if (room.status !== "playing") return;
  const over = roundOverOf(room, result);
  if (!over) return;

  const gs = room.gameState;
  if (room.game === "tienlen") {
    // Tiến lên giữ điểm tích lũy ngay trong state.
    for (const p of room.players) p.score = gs.scores[p.id] ?? p.score ?? 0;
    room.lastWinnerId = gs.previousWinnerId || over.winnerId || null;
    room.lastToiTrangId = instantWin ? over.winnerId : null;
  } else {
    for (const p of room.players) p.score = (p.score || 0) + (over.scoreDelta?.[p.id] || 0);
    if (room.game === "doikhang" && over.winnerId) {
      const winner = room.players.find((p) => p.id === over.winnerId);
      io.to(room.code).emit("game_log", { key: "dk_win", params: { player: winner?.name || "Người chơi" } });
    } else if (room.game === "doikhang") {
      io.to(room.code).emit("game_log", { key: "dk_draw", params: {} });
    }
  }

  clearGameTimers(room);
  room.status = "ended";
  room.started = false;
  for (const p of room.players) p.ready = false;
}

function startGame(room) {
  clearGameTimers(room);
  const mod = GAME_MODULES[room.game];
  const players = room.players.map((p) => ({ id: p.id, name: p.name }));

  const options = {};
  if (room.game === "tienlen") {
    options.scores = Object.fromEntries(room.players.map((p) => [p.id, p.score || 0]));
    options.previousWinnerId = room.lastWinnerId || null;
    options.previousToiTrangPlayer = room.lastToiTrangId || null;
  }

  const created = mod.createInitialState(players, options);
  const hasWrapper = created && "state" in created && "logs" in created;
  room.gameState = hasWrapper ? created.state : created;
  room.status = "playing";
  room.started = true;

  if (hasWrapper) emitLogs(room, created.logs);
  settleRound(room, null, { instantWin: room.game === "tienlen" });
}

function leaveCurrent(socket) {
  const cur = socket.data.current;
  if (!cur) return;
  socket.data.current = null;

  const { room, playerId } = cur;
  socket.leave(room.code);
  room.players = room.players.filter((p) => p.id !== playerId);
  if (!room.players.length) return destroyRoom(room);

  resetMatch(room);
  if (room.players.every((p) => p.connected)) stopGrace(room);
  io.to(room.code).emit("game_error", { key: "opponentLeft" });
  broadcast(room);
}

function attach(socket, room, playerId) {
  socket.join(room.code);
  socket.data.current = { room, playerId };
  socket.emit("room_joined", { roomCode: room.code });
  if (room.players.every((p) => p.connected)) stopGrace(room);
  broadcast(room);
}

/* ==========================================================================
   Socket.IO
   ========================================================================== */

io.on("connection", (socket) => {
  socket.data.current = null;

  socket.on("create_room", (data = {}) => {
    const { playerName, gameType } = data;
    const playerId = cleanPlayerId(data.playerId);
    if (!playerId || !GAME_MODULES[gameType]) return socket.emit("game_error", { key: "invalidGame" });

    if (socket.data.current) leaveCurrent(socket);

    const room = {
      code: newCode(),
      game: gameType,
      status: "lobby",
      started: false,
      gameState: null,
      graceTimer: null,
      lastWinnerId: null,
      lastToiTrangId: null,
      players: [
        { id: playerId, name: cleanName(playerName), socketId: socket.id, ready: false, connected: true, score: 0 }
      ]
    };
    rooms.set(room.code, room);
    attach(socket, room, playerId);
  });

  socket.on("join_room", (data = {}) => {
    const { roomCode, playerName, gameType } = data;
    const playerId = cleanPlayerId(data.playerId);
    if (!playerId) return socket.emit("game_error", { key: "invalidGame" });

    const room = findRoom(roomCode);
    if (!room) return socket.emit("game_error", { key: "roomNotFound" });
    if (gameType && gameType !== room.game) return socket.emit("game_error", { key: "wrongGame" });

    if (socket.data.current && socket.data.current.room !== room) leaveCurrent(socket);

    const existing = room.players.find((p) => p.id === playerId);
    if (existing) {
      existing.socketId = socket.id;
      existing.connected = true;
    } else if (room.players.length >= MAX_PLAYERS) {
      return socket.emit("game_error", { key: "roomFull" });
    } else {
      room.players.push({
        id: playerId, name: cleanName(playerName), socketId: socket.id, ready: false, connected: true, score: 0
      });
    }
    attach(socket, room, playerId);
  });

  socket.on("toggle_ready", () => {
    const cur = socket.data.current;
    if (!cur || cur.room.status === "playing") return;
    const room = cur.room;
    const me = room.players.find((p) => p.id === cur.playerId);
    if (!me) return;

    me.ready = !me.ready;
    if (room.players.length === MAX_PLAYERS && room.players.every((p) => p.ready)) startGame(room);
    broadcast(room);
  });

  socket.on("game_action", (payload) => {
    const cur = socket.data.current;
    if (!cur) return;
    const room = cur.room;
    if (room.status !== "playing" || !room.gameState || !payload || typeof payload !== "object") {
      return socket.emit("game_error", { key: "invalidMove" });
    }

    let result;
    try {
      result = GAME_MODULES[room.game].handleAction(room.gameState, cur.playerId, payload, hooksFor(room));
    } catch (err) {
      console.error(`[${room.game}] handleAction lỗi:`, err);
      return socket.emit("game_error", { key: "invalidMove" });
    }

    if (result?.error) return socket.emit("game_error", { key: result.error, params: result.params });

    if (!LOGS_VIA_HOOK.has(room.game)) emitLogs(room, result?.logs);
    settleRound(room, result);
    broadcast(room);
  });

  socket.on("leave_room", () => leaveCurrent(socket));

  socket.on("disconnect", () => {
    const cur = socket.data.current;
    if (!cur) return;
    const { room, playerId } = cur;
    const p = room.players.find((x) => x.id === playerId);
    if (!p || p.socketId !== socket.id) return;

    p.connected = false;
    broadcast(room);
    startGrace(room);
  });
});

if (require.main === module) {
  server.listen(process.env.PORT || 3000, () => console.log("Server chạy"));
}

module.exports = { app, server, io, rooms };
