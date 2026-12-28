const express = require("express");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.json({ status: "ok", rooms: rooms.size });
});

const rooms = new Map();

const MIN_PLAYERS = 2; // Easy for testing; best with 3-8+ players
const MAX_PLAYERS = 8;
const MAX_COMMON_PLAYERS = 30;

// Points awarded by hand-placement rank (#1 = BOOST caller)
function getPointsForRank(rank) {
  if (rank === 1) return 100;
  if (rank === 2) return 75;
  if (rank === 3) return 50;
  if (rank === 4) return 30;
  return 15;
}

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function shuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getWinningCardLabel(hand) {
  const counts = {};
  for (const card of hand) {
    const key = card.label.trim().toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] >= 3) return card.label;
  }
  return null;
}

function getPublicRoomState(room) {
  const activePlayer = room.players[room.currentTurnIndex] || null;
  const nextIndex = room.players.length
    ? (room.currentTurnIndex + 1) % room.players.length
    : 0;
  const nextPlayer = room.players[nextIndex] || null;

  return {
    code: room.code,
    isCommonGroup: Boolean(room.isCommonGroup),
    phase: room.phase, // "LOBBY" | "PLAYING" | "BOOST_REACTION" | "RESULTS"
    topic: room.topic,
    hostId: room.hostId,
    roundNumber: room.roundNumber,
    currentTurnIndex: room.currentTurnIndex,
    currentTurnId: activePlayer?.id || null,
    currentTurnName: activePlayer?.username || null,
    nextTurnName: nextPlayer?.username || null,
    lastPass: room.lastPass,
    boostCallerId: room.boostCallerId,
    boostCardLabel: room.boostCardLabel,
    reactionOrder: room.reactionOrder,
    players: room.players.map((p) => ({
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      isHost: p.id === room.hostId,
      score: p.score,
      cardCount: p.hand.length,
      hasSubmittedName: Boolean(p.submittedName)
    }))
  };
}

function broadcastRoom(room) {
  io.to(room.code).emit("room:state", getPublicRoomState(room));
}

function sendPrivateHand(room, player) {
  io.to(player.id).emit("hand:update", {
    cards: player.hand,
    newestCardId: player.newestCardId
  });
}

function findRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.players.some((p) => p.id === socketId)) return room;
  }
  return null;
}

io.on("connection", (socket) => {
  // CREATE ROOM (Private random code OR Common Group custom code)
  socket.on("room:create", ({ username, avatar, isCommonGroup, customCode }, cb) => {
    const cleanName = String(username || "").trim().slice(0, 18);
    if (!cleanName) return cb?.({ error: "Please enter a username." });

    let code;
    if (isCommonGroup) {
      const cleaned = String(customCode || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 12);
      if (cleaned.length < 3) {
        return cb?.({ error: "Common group code must be 3–12 letters/numbers." });
      }
      if (rooms.has(cleaned)) {
        return cb?.({ error: `Group "${cleaned}" already exists! Join it instead.` });
      }
      code = cleaned;
    } else {
      code = generateRoomCode();
    }

    const player = {
      id: socket.id,
      username: cleanName,
      avatar: avatar || "😎",
      score: 0,
      submittedName: "",
      hand: [],
      newestCardId: null
    };

    const room = {
      code,
      isCommonGroup: Boolean(isCommonGroup),
      hostId: socket.id,
      phase: "LOBBY",
      topic: "Hero Names",
      roundNumber: 0,
      currentTurnIndex: 0,
      lastPass: null,
      players: [player],
      boostCallerId: null,
      boostCardLabel: null,
      boostTimestamp: 0,
      reactionOrder: []
    };

    rooms.set(code, room);
    socket.join(code);
    cb?.({ ok: true, roomCode: code, playerId: socket.id });
    broadcastRoom(room);
  });

  // JOIN ROOM
  socket.on("room:join", ({ roomCode, username, avatar }, cb) => {
    const code = String(roomCode || "").trim().toUpperCase();
    const cleanName = String(username || "").trim().slice(0, 18);
    if (!cleanName) return cb?.({ error: "Please enter a username." });

    const room = rooms.get(code);
    if (!room) return cb?.({ error: "Room/Group not found. Check the code." });
    if (room.phase !== "LOBBY") return cb?.({ error: "Game already in progress." });

    const limit = room.isCommonGroup ? MAX_COMMON_PLAYERS : MAX_PLAYERS;
    if (room.players.length >= limit) {
      return cb?.({ error: "Room is full." });
    }

    const player = {
      id: socket.id,
      username: cleanName,
      avatar: avatar || "😄",
      score: 0,
      submittedName: "",
      hand: [],
      newestCardId: null
    };

    room.players.push(player);
    socket.join(code);
    cb?.({ ok: true, roomCode: code, playerId: socket.id });
    broadcastRoom(room);
  });

  // HOST KICK / DELETE PLAYER
  socket.on("lobby:kick_player", ({ playerId }) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id || room.phase !== "LOBBY") return;
    if (playerId === socket.id) return;

    const idx = room.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;

    const [removed] = room.players.splice(idx, 1);
    const kickedSocket = io.sockets.sockets.get(removed.id);
    if (kickedSocket) {
      kickedSocket.leave(room.code);
      kickedSocket.emit("room:kicked", { reason: "You were removed by the host." });
    }

    broadcastRoom(room);
  });

  // HOST UPDATES TOPIC
  socket.on("lobby:set_topic", ({ topic }) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id || room.phase !== "LOBBY") return;
    const cleanTopic = String(topic || "").trim().slice(0, 32);
    if (cleanTopic) {
      room.topic = cleanTopic;
      broadcastRoom(room);
    }
  });

  // SUBMIT ONE SECRET CARD NAME (no duplicates in the same room)
  socket.on("lobby:submit_name", ({ name }, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.phase !== "LOBBY") return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    const cleanCardName = String(name || "").trim().slice(0, 22);
    if (!cleanCardName) return cb?.({ error: "Enter a name for your 3 cards." });

    const duplicate = room.players.find(
      (p) =>
        p.id !== socket.id &&
        p.submittedName.trim().toLowerCase() === cleanCardName.toLowerCase()
    );
    if (duplicate) {
      return cb?.({ error: `"${cleanCardName}" is already taken by ${duplicate.username}!` });
    }

    player.submittedName = cleanCardName;
    cb?.({ ok: true, submittedName: cleanCardName });
    broadcastRoom(room);
  });

  // HOST STARTS GAME (N x 3 CARDS)
  socket.on("game:start", (cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id || room.phase !== "LOBBY") return;

    if (room.players.length < MIN_PLAYERS) {
      return cb?.({ error: `Need at least ${MIN_PLAYERS} players to start.` });
    }
    const missing = room.players.find((p) => !p.submittedName);
    if (missing) {
      return cb?.({ error: `Waiting for ${missing.username} to submit a name.` });
    }

    const deck = [];
    for (const p of room.players) {
      for (let i = 0; i < 3; i++) {
        deck.push({
          id: crypto.randomUUID(),
          label: p.submittedName
        });
      }
    }

    const shuffled = shuffle(deck);
    room.players.forEach((p, idx) => {
      p.hand = shuffled.slice(idx * 3, idx * 3 + 3);
      p.newestCardId = null;
    });

    room.phase = "PLAYING";
    room.roundNumber = 1;
    room.currentTurnIndex = 0;
    room.lastPass = null;
    room.boostCallerId = null;
    room.boostCardLabel = null;
    room.boostTimestamp = 0;
    room.reactionOrder = [];

    broadcastRoom(room);
    room.players.forEach((p) => sendPrivateHand(room, p));
    cb?.({ ok: true });
  });

  // PASS 1 CARD TO NEXT PLAYER (Receiver immediately gets 4 cards to choose from)
  socket.on("game:pass_card", ({ cardId }, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.phase !== "PLAYING") return;

    const senderIdx = room.currentTurnIndex;
    const sender = room.players[senderIdx];
    if (!sender || sender.id !== socket.id) {
      return cb?.({ error: "Wait for your turn to pass!" });
    }

    const cardIdx = sender.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) return cb?.({ error: "Invalid card selected." });

    const receiverIdx = (senderIdx + 1) % room.players.length;
    const receiver = room.players[receiverIdx];

    const [passedCard] = sender.hand.splice(cardIdx, 1);
    sender.newestCardId = null;

    receiver.hand.push(passedCard);
    receiver.newestCardId = passedCard.id;

    room.currentTurnIndex = receiverIdx;
    if (receiverIdx === 0) room.roundNumber += 1;

    room.lastPass = {
      fromId: sender.id,
      fromName: sender.username,
      toId: receiver.id,
      toName: receiver.username,
      at: Date.now()
    };

    io.to(room.code).emit("game:pass_event", room.lastPass);
    sendPrivateHand(room, sender);
    sendPrivateHand(room, receiver);
    broadcastRoom(room);
    cb?.({ ok: true });
  });

  // CALL BOOST (Requires >= 1 completed round AND exactly 3 cards in hand)
  socket.on("game:call_boost", (cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.phase !== "PLAYING") return;

    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    if (room.roundNumber < 2) {
      return cb?.({ error: "BOOST unlocks after 1 full round of passing!" });
    }

    if (player.hand.length !== 3) {
      return cb?.({ error: "Pass your extra card first so you have 3 cards!" });
    }

    const winningLabel = getWinningCardLabel(player.hand);
    if (!winningLabel) {
      return cb?.({ error: "You need 3 identical cards to call BOOST!" });
    }

    const firstPoints = getPointsForRank(1);
    room.phase = "BOOST_REACTION";
    room.boostCallerId = player.id;
    room.boostCardLabel = winningLabel;
    room.boostTimestamp = Date.now();
    player.score += firstPoints;

    room.reactionOrder = [
      {
        id: player.id,
        username: player.username,
        avatar: player.avatar,
        rank: 1,
        elapsedMs: 0,
        pointsEarned: firstPoints,
        isCaller: true
      }
    ];

    io.to(room.code).emit("game:boost_triggered", {
      callerName: player.username,
      cardLabel: winningLabel
    });

    broadcastRoom(room);
    cb?.({ ok: true });
  });

  // PLACE HAND ON BOOST STACK (Awards ranked points to every player)
  socket.on("game:place_hand", () => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.phase !== "BOOST_REACTION") return;

    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    if (room.reactionOrder.some((r) => r.id === player.id)) return;

    const rank = room.reactionOrder.length + 1;
    const pointsEarned = getPointsForRank(rank);
    player.score += pointsEarned;

    const elapsedMs = Date.now() - room.boostTimestamp;
    room.reactionOrder.push({
      id: player.id,
      username: player.username,
      avatar: player.avatar,
      rank,
      elapsedMs,
      pointsEarned,
      isCaller: false
    });

    if (room.reactionOrder.length >= room.players.length) {
      room.phase = "RESULTS";
    }

    broadcastRoom(room);
  });

  // PLAY AGAIN
  socket.on("game:play_again", () => {
    const room = findRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id) return;

    room.phase = "LOBBY";
    room.roundNumber = 0;
    room.currentTurnIndex = 0;
    room.lastPass = null;
    room.boostCallerId = null;
    room.boostCardLabel = null;
    room.reactionOrder = [];
    room.players.forEach((p) => {
      p.hand = [];
      p.newestCardId = null;
      p.submittedName = "";
    });

    broadcastRoom(room);
  });

  // REAL-TIME ROOM CHAT
  socket.on("chat:send", ({ text }, cb) => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.id);
    if (!player) return;

    const cleanText = String(text || "").trim().slice(0, 160);
    if (!cleanText) return;

    const message = {
      id: crypto.randomUUID(),
      senderId: player.id,
      username: player.username,
      avatar: player.avatar,
      text: cleanText,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    };

    io.to(room.code).emit("chat:message", message);
    cb?.({ ok: true });
  });

  // DISCONNECT HANDLING
  socket.on("disconnect", () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;

    const idx = room.players.findIndex((p) => p.id === socket.id);
    if (idx !== -1) {
      room.players.splice(idx, 1);
    }

    if (room.players.length === 0) {
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = room.players[0].id;
    }

    if (room.currentTurnIndex >= room.players.length) {
      room.currentTurnIndex = 0;
    }

    if (room.phase === "PLAYING" && room.players.length < MIN_PLAYERS) {
      room.phase = "LOBBY";
      room.players.forEach((p) => {
        p.hand = [];
        p.newestCardId = null;
      });
    }

    broadcastRoom(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 BOOST server running at http://localhost:${PORT}`);
});
