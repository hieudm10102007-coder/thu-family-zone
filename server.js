"use strict";

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const meonno = require("./games/meonno");
const tienlen = require("./games/tienlen_game");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));
app.get("/health", (_req, res) => res.send("ok"));

const PORT = process.env.PORT || 3000;
const GRACE_MS = 60000;
const rooms = new Map();
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function gameModule(room) {
  return room.gameType === "meonno" ? meonno : tienlen;
}

function emitLog(room, entry) {
  if (!entry || !entry.key) return;
  io.to(room.code).emit("game_log", { key: entry.key, params: entry.params || {} });
}

function emitError(socket, key, params = {}) {
  socket.emit("game_error", { key, params });
}

function publicRoomState(room, viewerId) {
  const mod = gameModule(room);
  return {
    roomCode: room.code,
    players: room.players.map(({ id, name, ready, connected, score }) => ({
      id, name, ready, connected, score: score || 0
    })),
    status: room.gameState ? (room.gameState.winnerId ? "ended" : "playing") : "lobby",
    gameState: room.gameState ? mod.getPublicState(room.gameState, viewerId) : null
  };
}

function broadcastRoom(room) {
  for (const player of room.players) {
    if (player.connected && player.socketId) {
      io.to(player.socketId).emit("room_state", publicRoomState(room, player.id));
    }
  }
}

function makeHooks(room) {
  return {
    onLog(key, params) {
      emitLog(room, { key, params });
    },
    onStateChange() {
      broadcastRoom(room);
    }
  };
}

function startGame(room) {
  if (room.players.length !== 2 || !room.players.every((p) => p.connected && p.ready)) return;
  const mod = gameModule(room);
  const players = room.players.map(({ id, name }) => ({ id, name }));
  const options = {
    previousWinnerId: room.previousWinnerId,
    previousToiTrangPlayer: room.previousToiTrangPlayer,
    scores: room.scores
  };
  const created = mod.createInitialState(players, options);
  room.gameState = created.state || created;
  room.logs = created.logs || [];
  room.started = true;
  for (const entry of room.logs) emitLog(room, entry);
  broadcastRoom(room);
}

function resetAfterDisconnect(room) {
  room.gameState = null;
  room.started = false;
  for (const player of room.players) player.ready = false;
  broadcastRoom(room);
}

function installSocketHandlers(socket) {
  let current = null;

  socket.on("create_room", (payload = {}) => {
    const playerId = String(payload.playerId || "");
    const name = String(payload.playerName || payload.name || "Người chơi");
    const gameType = payload.gameType === "meonno" ? "meonno" : "tienlen";
    if (!playerId) return emitError(socket, "invalidMove");

    const room = {
      code: newCode(),
      gameType,
      players: [{ id: playerId, name, socketId: socket.id, ready: false, connected: true, score: 0 }],
      gameState: null,
      started: false,
      timer: null,
      countdown: null,
      previousWinnerId: null,
      previousToiTrangPlayer: null,
      scores: {}
    };
    rooms.set(room.code, room);
    socket.join(room.code);
    current = { room, playerId };
    socket.emit("room_joined", { roomCode: room.code });
    broadcastRoom(room);
  });

  socket.on("join_room", (payload = {}) => {
    const code = String(payload.roomCode || "").toUpperCase();
    const room = rooms.get(code);
    if (!room) return emitError(socket, "roomNotFound");

    const playerId = String(payload.playerId || "");
    const name = String(payload.playerName || payload.name || "Người chơi");
    if (!playerId) return emitError(socket, "invalidMove");

    const gameType = payload.gameType;
    if (gameType && gameType !== room.gameType) return emitError(socket, "invalidMove");

    let player = room.players.find((p) => p.id === playerId);
    if (player) {
      player.socketId = socket.id;
      player.connected = true;
      if (room.timer) clearTimeout(room.timer);
      if (room.countdown) clearInterval(room.countdown);
      room.timer = null;
      room.countdown = null;
    } else {
      if (room.players.length >= 2) return emitError(socket, "roomFull");
      player = { id: playerId, name, socketId: socket.id, ready: false, connected: true, score: 0 };
      room.players.push(player);
    }

    socket.join(room.code);
    current = { room, playerId };
    socket.emit("room_joined", { roomCode: room.code });
    broadcastRoom(room);
    startGame(room);
  });

  socket.on("toggle_ready", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((p) => p.id === playerId);
    if (!player || !player.connected) return;
    player.ready = !player.ready;

    if (room.gameState && room.gameState.winnerId) {
      // A ready toggle after a completed game requests a rematch.
      if (room.players.length === 2 && room.players.every((p) => p.connected && p.ready)) {
        restartGame(room);
        return;
      }
    }

    startGame(room);
    broadcastRoom(room);
  });

  socket.on("leave_room", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((p) => p.id === playerId);
    if (player) {
      player.connected = false;
      player.socketId = null;
    }
    socket.leave(room.code);
    current = null;
    broadcastRoom(room);
    if (room.players.every((p) => !p.connected)) deleteRoom(room);
  });

  socket.on("game_action", (payload = {}) => {
    if (!current) return;
    const { room, playerId } = current;

    if (payload.type === "rematch") {
      restartGame(room);
      return;
    }

    if (!room.gameState) return emitError(socket, "invalidMove");
    const mod = gameModule(room);
    const result = mod.handleAction(room.gameState, playerId, payload, makeHooks(room)) || {};

    if (result.error) {
      emitError(socket, result.error);
      return;
    }

    for (const entry of result.logs || []) emitLog(room, entry);

    if (result.roundOver) {
      room.previousWinnerId = result.roundOver.winnerId || null;
      if (room.gameType === "tienlen") {
        room.previousToiTrangPlayer = room.gameState.previousToiTrangPlayer || null;
        room.scores = { ...(room.gameState.scores || room.scores) };
      }
      for (const player of room.players) {
        player.score = room.scores[player.id] || 0;
      }
    }

    broadcastRoom(room);
  });

  socket.on("disconnect", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((p) => p.id === playerId);
    if (!player || player.socketId !== socket.id) return;

    player.connected = false;
    player.socketId = null;
    broadcastRoom(room);

    room.countdown = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((GRACE_MS - (Date.now() - room.disconnectedAt)) / 1000));
      for (const other of room.players) {
        if (other.connected && other.id !== playerId && other.socketId) {
          io.to(other.socketId).emit("reconnect_countdown", { seconds });
        }
      }
    }, 1000);
    room.disconnectedAt = Date.now();

    room.timer = setTimeout(() => {
      if (room.countdown) clearInterval(room.countdown);
      room.countdown = null;
      room.timer = null;
      resetAfterDisconnect(room);
      if (room.players.every((p) => !p.connected)) deleteRoom(room);
    }, GRACE_MS);
  });
}

function restartGame(room) {
  if (room.players.length !== 2 || !room.players.every((p) => p.connected && p.ready)) return;
  room.gameState = null;
  room.started = false;
  startGame(room);
}

function deleteRoom(room) {
  if (room.timer) clearTimeout(room.timer);
  if (room.countdown) clearInterval(room.countdown);
  rooms.delete(room.code);
}

io.on("connection", installSocketHandlers);

server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
