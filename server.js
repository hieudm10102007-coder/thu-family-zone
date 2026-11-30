const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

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

io.on("connection", (socket) => {
  let current = null; // { room, playerId }

  socket.on("room:create", ({ name, game, playerId }, ack) => {
    const code = newCode();
    const room = {
      code, game, started: false, timer: null,
      players: [{ id: playerId, name, socketId: socket.id, ready: false, connected: true }]
    };
    rooms.set(code, room);
    socket.join(code);
    current = { room, playerId };
    ack?.({ ok: true, code });
    broadcast(room);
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
      // nếu không ai còn kết nối thì xóa phòng
      if (room.players.every(x => !x.connected)) rooms.delete(room.code);
      else broadcast(room);
    }, GRACE_MS);
  });
});

server.listen(process.env.PORT || 3000, () => console.log("Server chạy"));