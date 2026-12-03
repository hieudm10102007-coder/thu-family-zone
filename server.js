const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const doikhang = require("./games/doikhang");
const GAME_MODULES = { doikhang };
const GAME_TYPES = new Set(["tienlen", "meonno", "doikhang"]);

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));
app.get("/health", (_req, res) => res.send("ok"));

const rooms = new Map();
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const GRACE_MS = 60000;

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function roomInfo(room) {
  return {
    code: room.code,
    game: room.game,
    started: room.started,
    players: room.players.map(p => ({ name: p.name, ready: p.ready, connected: p.connected }))
  };
}

function broadcast(room) {
  io.to(room.code).emit("room:update", roomInfo(room));
}

function broadcastDoiKhang(room) {
  if (!room.gameModule) return;
  for (const viewer of room.players) io.to(viewer.socketId).emit("room_state", {
      roomCode: room.code,
      status: room.status || (room.started ? "playing" : "lobby"),
      players: room.players.map(p => ({ id: p.id, name: p.name, ready: p.ready, connected: p.connected, score: p.score || 0 })),
      gameState: room.gameState ? room.gameModule.getPublicState(room.gameState, viewer.id) : null
    });
}

io.on("connection", (socket) => {
  let current = null; // { room, playerId }

  socket.on("room:create", ({ name, game, playerId }, ack) => {
    if (!GAME_TYPES.has(game)) return ack?.({ error: "invalidGame" });
    const code = newCode();
    const room = {
      code, game, started: false, timer: null,
      gameModule: GAME_MODULES[game] || null, gameState: null, status: "lobby",
      players: [{ id: playerId, name, socketId: socket.id, ready: false, connected: true }]
    };
    rooms.set(code, room);
    socket.join(code);
    current = { room, playerId };
    ack?.({ ok: true, code });
    broadcast(room);
  });

  // Compatibility events used by the ES-module game clients in this checkout.
  socket.on("create_room", ({ playerName, gameType, playerId }) => {
    if (gameType !== "doikhang") return socket.emit("game_error", { key: "invalidGame" });
    const code = newCode();
    const room = { code, game: gameType, started: false, status: "lobby", timer: null, gameModule: GAME_MODULES[gameType], gameState: null,
      players: [{ id: playerId, name: playerName || "Người chơi", socketId: socket.id, ready: false, connected: true, score: 0 }] };
    rooms.set(code, room); socket.join(code); current = { room, playerId };
    socket.emit("room_joined", { roomCode: code }); broadcastDoiKhang(room);
  });

  socket.on("join_room", ({ roomCode, playerName, gameType, playerId }) => {
    const room = rooms.get(String(roomCode || "").toUpperCase());
    if (!room || room.game !== "doikhang" || gameType !== "doikhang") return socket.emit("game_error", { key: "roomNotFound" });
    let p = room.players.find(x => x.id === playerId);
    if (!p && room.players.length >= 2) return socket.emit("game_error", { key: "roomFull" });
    if (!p) { p = { id: playerId, name: playerName || "Người chơi", socketId: socket.id, ready: false, connected: true, score: 0 }; room.players.push(p); }
    else { p.socketId = socket.id; p.connected = true; if (room.timer) { clearTimeout(room.timer); room.timer = null; } }
    socket.join(room.code); current = { room, playerId }; socket.emit("room_joined", { roomCode: room.code }); broadcastDoiKhang(room);
  });

  socket.on("toggle_ready", () => {
    if (!current || current.room.game !== "doikhang") return;
    const { room } = current, me = room.players.find(p => p.id === current.playerId);
    if (!me) return;
    me.ready = !me.ready;
    if (room.players.length === 2 && room.players.every(p => p.ready)) {
      room.gameState = room.gameModule.createInitialState(room.players);
      room.started = true; room.status = "playing";
    }
    broadcastDoiKhang(room);
  });

  socket.on("game_action", payload => {
    if (!current || current.room.game !== "doikhang" || !current.room.gameState) return;
    const { room } = current;
    const result = room.gameModule.handleAction(room.gameState, current.playerId, payload, {
      onLog: (key, params) => io.to(room.code).emit("game_log", { key, params })
    });
    if (result.error) socket.emit("game_error", { key: result.error });
    if (result.roundOver) {
      room.status = "ended";
      if (result.roundOver.winnerId) {
        const winner = room.players.find(p => p.id === result.roundOver.winnerId);
        io.to(room.code).emit("game_log", { key: "dk_win", params: { player: winner?.name || "Người chơi" } });
      }
      for (const p of room.players) {
        p.score = (p.score || 0) + (result.roundOver.scoreDelta[p.id] || 0);
        p.ready = false;
      }
    }
    broadcastDoiKhang(room);
  });

  socket.on("leave_room", () => {
    if (!current) return;
    current.room.players = current.room.players.filter(p => p.id !== current.playerId);
    socket.leave(current.room.code);
    if (!current.room.players.length) rooms.delete(current.room.code); else broadcastDoiKhang(current.room);
    current = null;
  });

  socket.on("room:join", ({ code, name, playerId }, ack) => {
    const room = rooms.get(String(code || "").toUpperCase());
    if (!room) return ack?.({ error: "roomNotFound" });

    const me = room.players.find(p => p.id === playerId);
    if (me) {
      me.socketId = socket.id;
      me.connected = true;
      if (room.timer) { clearTimeout(room.timer); room.timer = null; }
    } else if (room.players.length >= 2) {
      return ack?.({ error: "roomFull" });
    } else {
      room.players.push({ id: playerId, name, socketId: socket.id, ready: false, connected: true });
    }
    socket.join(room.code);
    current = { room, playerId };
    ack?.({ ok: true, code: room.code });
    broadcast(room);
  });

  socket.on("room:ready", ({ ready }) => {
    if (!current) return;
    const p = current.room.players.find(x => x.id === current.playerId);
    if (p) p.ready = Boolean(ready);
    broadcast(current.room);
  });

  socket.on("room:start", (_data, ack) => {
    if (!current) return;
    const room = current.room;
    if (room.players.length !== 2) return ack?.({ error: "needSecondPlayer" });
    if (!room.players.every(p => p.ready)) return ack?.({ error: "needBothReady" });
    room.gameModule = GAME_MODULES[room.game] || null;
    room.started = true;
    // TODO: tạo ván bằng games/tienlen.js hoặc games/meonno.js
    broadcast(room);
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    if (!current) return;
    const { room, playerId } = current;
    const p = room.players.find(x => x.id === playerId);
    if (!p || p.socketId !== socket.id) return;
    p.connected = false;
    broadcast(room);
    room.timer = setTimeout(() => {
      room.started = false;
      room.players.forEach(x => (x.ready = false));
      io.to(room.code).emit("game:cancelled");
      if (room.game === "doikhang") { room.status = "lobby"; room.gameState = null; }
      // nếu không ai còn kết nối thì xóa phòng
      if (room.players.every(x => !x.connected)) rooms.delete(room.code);
      else { broadcast(room); broadcastDoiKhang(room); }
    }, GRACE_MS);
  });
});

server.listen(process.env.PORT || 3000, () => console.log("Server chạy"));
