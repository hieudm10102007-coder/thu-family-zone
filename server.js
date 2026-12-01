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
    code = Array.from({ length: 4 }, () =>
      CHARS[Math.floor(Math.random() * CHARS.length)]
    ).join("");
  } while (rooms.has(code));
  return code;
}

function gameModule(room) {
  return room.gameType === "meonno" ? meonno : tienlen;
}

function emitError(socket, key, params = {}) {
  socket.emit("game_error", { key, params });
}

function emitLog(room, entry) {
  if (entry?.key) {
    io.to(room.code).emit("game_log", {
      key: entry.key,
      params: entry.params || {}
    });
  }
}

function publicRoomState(room, viewerId) {
  const mod = gameModule(room);
  const gameState = room.gameState
    ? mod.getPublicState(room.gameState, viewerId)
    : null;

  return {
    roomCode: room.code,
    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      ready: player.ready,
      connected: player.connected,
      score: room.scores[player.id] || 0
    })),
    status: !room.gameState
      ? "lobby"
      : room.gameState.winnerId
        ? "ended"
        : "playing",
    gameState
  };
}

function broadcastRoom(room) {
  for (const player of room.players) {
    if (player.connected && player.socketId) {
      io.to(player.socketId).emit(
        "room_state",
        publicRoomState(room, player.id)
      );
    }
  }
}

function hooksFor(room) {
  return {
    onLog(key, params) {
      emitLog(room, { key, params });
    },
    onStateChange() {
      broadcastRoom(room);
    }
  };
}

function updateScoresFromGame(room) {
  if (room.gameType === "tienlen" && room.gameState?.scores) {
    room.scores = { ...room.gameState.scores };
  }
  for (const player of room.players) {
    player.score = room.scores[player.id] || 0;
  }
}

function startGame(room) {
  if (room.players.length !== 2) return;
  if (!room.players.every((player) => player.connected && player.ready)) return;

  // Reconnection and ready toggles during a live game must preserve its state.
  if (room.gameState && !room.gameState.winnerId) return;

  const mod = gameModule(room);
  const players = room.players.map(({ id, name }) => ({ id, name }));
  const created = mod.createInitialState(players, {
    previousWinnerId: room.previousWinnerId,
    previousToiTrangPlayer: room.previousToiTrangPlayer,
    scores: room.scores
  });

  room.gameState = created.state || created;
  room.started = true;
  for (const entry of created.logs || []) emitLog(room, entry);

  if (room.gameState.winnerId) {
    room.previousWinnerId = room.gameState.winnerId;
    room.previousToiTrangPlayer =
      room.gameState.previousToiTrangPlayer || room.previousToiTrangPlayer;
    updateScoresFromGame(room);
    for (const player of room.players) player.ready = false;
  }

  broadcastRoom(room);
}

function resetAfterDisconnect(room) {
  room.gameState = null;
  room.started = false;
  for (const player of room.players) player.ready = false;
  broadcastRoom(room);
}

function deleteRoom(room) {
  if (room.timer) clearTimeout(room.timer);
  if (room.countdown) clearInterval(room.countdown);
  rooms.delete(room.code);
}

function restartIfReady(room) {
  if (room.players.length !== 2 ||
      !room.players.every((player) => player.connected && player.ready)) {
    return false;
  }
  room.gameState = null;
  room.started = false;
  startGame(room);
  return true;
}

io.on("connection", (socket) => {
  let current = null;

  socket.on("create_room", (payload = {}) => {
    const playerId = String(payload.playerId || "");
    if (!playerId) return emitError(socket, "invalidMove");

    const room = {
      code: newCode(),
      gameType: payload.gameType === "meonno" ? "meonno" : "tienlen",
      players: [{
        id: playerId,
        name: String(payload.playerName || payload.name || "Người chơi"),
        socketId: socket.id,
        ready: false,
        connected: true
      }],
      gameState: null,
      started: false,
      timer: null,
      countdown: null,
      disconnectedAt: null,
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
    if (!playerId) return emitError(socket, "invalidMove");

    if (payload.gameType && payload.gameType !== room.gameType) {
      return emitError(socket, "invalidMove");
    }

    let player = room.players.find((entry) => entry.id === playerId);
    const isReconnect = Boolean(player);

    if (!player && room.players.length >= 2) {
      return emitError(socket, "roomFull");
    }

    if (isReconnect) {
      player.socketId = socket.id;
      player.connected = true;
      if (room.timer) clearTimeout(room.timer);
      if (room.countdown) clearInterval(room.countdown);
      room.timer = null;
      room.countdown = null;
      room.disconnectedAt = null;
    } else {
      player = {
        id: playerId,
        name: String(payload.playerName || payload.name || "Người chơi"),
        socketId: socket.id,
        ready: false,
        connected: true
      };
      room.players.push(player);
    }

    socket.join(room.code);
    current = { room, playerId };
    socket.emit("room_joined", { roomCode: room.code });
    broadcastRoom(room);

    // Existing unfinished games are retained on reconnect.
    if (!isReconnect) startGame(room);
  });

  socket.on("toggle_ready", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((entry) => entry.id === playerId);
    if (!player || !player.connected) return;

    // A live game cannot be restarted by toggling readiness.
    if (room.gameState && !room.gameState.winnerId) {
      broadcastRoom(room);
      return;
    }

    player.ready = !player.ready;
    if (room.gameState?.winnerId) {
      restartIfReady(room);
    } else {
      startGame(room);
    }
    broadcastRoom(room);
  });

  socket.on("leave_room", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((entry) => entry.id === playerId);
    if (player) {
      player.connected = false;
      player.socketId = null;
    }
    socket.leave(room.code);
    current = null;
    broadcastRoom(room);
    if (room.players.every((entry) => !entry.connected)) deleteRoom(room);
  });

  socket.on("game_action", (payload = {}) => {
    if (!current) return;
    const { room, playerId } = current;

    // Rematch requests count as that player's ready toggle; both must opt in.
    if (payload.type === "rematch") {
      const player = room.players.find((entry) => entry.id === playerId);
      if (!player || !room.gameState?.winnerId) {
        return emitError(socket, "invalidMove");
      }
      player.ready = true;
      if (!restartIfReady(room)) broadcastRoom(room);
      return;
    }

    if (!room.gameState) return emitError(socket, "invalidMove");

    const result = gameModule(room).handleAction(
      room.gameState,
      playerId,
      payload,
      hooksFor(room)
    ) || {};

    if (result.error) return emitError(socket, result.error);
    for (const entry of result.logs || []) emitLog(room, entry);

    if (result.roundOver || room.gameState.winnerId) {
      room.previousWinnerId =
        result.roundOver?.winnerId || room.gameState.winnerId;
      room.previousToiTrangPlayer =
        room.gameState.previousToiTrangPlayer || room.previousToiTrangPlayer;
      updateScoresFromGame(room);
      for (const player of room.players) player.ready = false;
    }

    broadcastRoom(room);
  });

  socket.on("disconnect", () => {
    if (!current) return;
    const { room, playerId } = current;
    const player = room.players.find((entry) => entry.id === playerId);
    if (!player || player.socketId !== socket.id) return;

    player.connected = false;
    player.socketId = null;
    room.disconnectedAt = Date.now();
    broadcastRoom(room);

    room.countdown = setInterval(() => {
      const elapsed = Date.now() - room.disconnectedAt;
      const seconds = Math.max(0, Math.ceil((GRACE_MS - elapsed) / 1000));
      for (const other of room.players) {
        if (other.connected && other.id !== playerId && other.socketId) {
          io.to(other.socketId).emit("reconnect_countdown", { seconds });
        }
      }
    }, 1000);

    room.timer = setTimeout(() => {
      if (room.countdown) clearInterval(room.countdown);
      room.countdown = null;
      room.timer = null;

      for (const other of room.players) {
        if (other.connected && other.id !== playerId && other.socketId) {
          emitError(io.sockets.sockets.get(other.socketId), "gameCancelled");
        }
      }

      resetAfterDisconnect(room);
      if (room.players.every((entry) => !entry.connected)) deleteRoom(room);
    }, GRACE_MS);
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`);
});
