const socket = io();

const AVATARS = ["😎", "😄", "🦁", "🐼", "🚀", "🔥", "🦊", "🐱", "🐸", "👑", "⚡", "🎯"];

let selectedAvatar = AVATARS[0];
let myId = null;
let currentRoom = null;
let myHand = [];
let newestCardId = null;
let toastTimer = null;

// Views
const views = {
  home: document.getElementById("view-home"),
  lobby: document.getElementById("view-lobby"),
  game: document.getElementById("view-game"),
  results: document.getElementById("view-results")
};

function showView(name) {
  Object.values(views).forEach((v) => v.classList.remove("active"));
  views[name].classList.add("active");
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add("hidden"), 2800);
}

// ==================== SOUND EFFECTS (Web Audio API) ====================
let soundEnabled = true;
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let audioCtx = null;

function playTone(freq, duration = 0.12, type = "sine", volume = 0.14) {
  if (!soundEnabled || !AudioCtx) return;
  try {
    if (!audioCtx) audioCtx = new AudioCtx();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(volume, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch { }
}

const sfx = {
  pass: () => {
    playTone(320, 0.08, "triangle");
    setTimeout(() => playTone(460, 0.08, "triangle"), 60);
  },
  boost: () => {
    playTone(520, 0.14, "sawtooth", 0.16);
    setTimeout(() => playTone(780, 0.2, "sawtooth", 0.16), 110);
  },
  chat: () => playTone(620, 0.07, "sine", 0.08),
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => playTone(f, 0.18, "triangle", 0.16), i * 100))
};

// ==================== CONFETTI CELEBRATION ====================
function launchConfetti() {
  const canvas = document.getElementById("confetti-canvas");
  if (!canvas) return;
  canvas.classList.remove("hidden");
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const ctx = canvas.getContext("2d");
  const colors = ["#fbbf24", "#f97316", "#22c55e", "#38bdf8", "#f43f5e", "#fde047"];
  const pieces = Array.from({ length: 110 }, () => ({
    x: Math.random() * canvas.width,
    y: -20 - Math.random() * 200,
    r: 5 + Math.random() * 6,
    c: colors[Math.floor(Math.random() * colors.length)],
    vx: (Math.random() - 0.5) * 4,
    vy: 3 + Math.random() * 5
  }));

  let frames = 0;
  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      ctx.fillStyle = p.c;
      ctx.fillRect(p.x, p.y, p.r, p.r * 1.4);
    });
    if (++frames < 140) requestAnimationFrame(draw);
    else canvas.classList.add("hidden");
  }
  draw();
}

// ==================== AVATAR PICKER ====================
const avatarPicker = document.getElementById("avatar-picker");
AVATARS.forEach((emoji, idx) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "avatar-btn" + (idx === 0 ? " selected" : "");
  btn.textContent = emoji;
  btn.addEventListener("click", () => {
    document.querySelectorAll(".avatar-btn").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    selectedAvatar = emoji;
  });
  avatarPicker.appendChild(btn);
});

// Common Group toggle
const commonToggle = document.getElementById("common-group-toggle");
const customCodeInput = document.getElementById("custom-code-input");
commonToggle.addEventListener("change", () => {
  customCodeInput.classList.toggle("hidden", !commonToggle.checked);
});

// Auto-fill room code from invite link (?room=XXXXXX)
const urlRoom = new URLSearchParams(window.location.search).get("room");
if (urlRoom) {
  document.getElementById("room-code-input").value = urlRoom.toUpperCase();
}

// ==================== HOME ACTIONS ====================
document.getElementById("btn-create-room").addEventListener("click", () => {
  const username = document.getElementById("username-input").value.trim();
  const isCommonGroup = commonToggle.checked;
  const customCode = customCodeInput.value.trim();
  socket.emit("room:create", { username, avatar: selectedAvatar, isCommonGroup, customCode }, (res) => {
    if (res?.error) return showToast(res.error);
    myId = res.playerId;
  });
});

document.getElementById("btn-join-room").addEventListener("click", () => {
  const username = document.getElementById("username-input").value.trim();
  const roomCode = document.getElementById("room-code-input").value.trim();
  socket.emit("room:join", { username, avatar: selectedAvatar, roomCode }, (res) => {
    if (res?.error) return showToast(res.error);
    myId = res.playerId;
  });
});

// ==================== LOBBY ACTIONS ====================
function copyCurrentRoomCode() {
  if (!currentRoom) return;
  navigator.clipboard?.writeText(currentRoom.code);
  showToast(`Copied code: ${currentRoom.code}`);
}
document.getElementById("btn-copy-code").addEventListener("click", copyCurrentRoomCode);
document.getElementById("btn-game-copy").addEventListener("click", copyCurrentRoomCode);

document.getElementById("btn-invite-link").addEventListener("click", () => {
  if (!currentRoom) return;
  const url = `${window.location.origin}/?room=${currentRoom.code}`;
  navigator.clipboard?.writeText(url);
  showToast("Invite link copied!");
});

document.getElementById("btn-leave-lobby").addEventListener("click", () => window.location.reload());
document.getElementById("btn-leave-game").addEventListener("click", () => window.location.reload());

document.getElementById("btn-sound-toggle").addEventListener("click", (e) => {
  soundEnabled = !soundEnabled;
  e.target.textContent = soundEnabled ? "🔊" : "🔇";
  showToast(soundEnabled ? "Sound ON" : "Sound Muted");
});

document.getElementById("topic-input").addEventListener("change", (e) => {
  socket.emit("lobby:set_topic", { topic: e.target.value });
});

document.querySelectorAll(".topic-chips .chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    const topicInput = document.getElementById("topic-input");
    if (topicInput.disabled) return showToast("Only the host can change the topic.");
    topicInput.value = chip.dataset.topic;
    socket.emit("lobby:set_topic", { topic: chip.dataset.topic });
  });
});

document.getElementById("btn-submit-name").addEventListener("click", () => {
  const name = document.getElementById("card-name-input").value.trim();
  socket.emit("lobby:submit_name", { name }, (res) => {
    if (res?.error) return showToast(res.error);
    document.getElementById("submitted-name-status").textContent =
      `Saved: "${res.submittedName}" (3 cards will be created)`;
  });
});

document.getElementById("btn-start-game").addEventListener("click", () => {
  socket.emit("game:start", (res) => {
    if (res?.error) showToast(res.error);
  });
});

// ==================== GAMEPLAY ACTIONS ====================
document.getElementById("btn-boost").addEventListener("click", () => {
  socket.emit("game:call_boost", (res) => {
    if (res?.error) showToast(res.error);
  });
});

document.getElementById("btn-slap-hand").addEventListener("click", () => {
  socket.emit("game:place_hand");
});

// ==================== RESULTS ACTIONS ====================
document.getElementById("btn-play-again").addEventListener("click", () => socket.emit("game:play_again"));
document.getElementById("btn-back-home").addEventListener("click", () => window.location.reload());

// ==================== LIVE ROOM CHAT ====================
const chatWidget = document.getElementById("chat-widget");
const chatPanel = document.getElementById("chat-panel");
const chatMessages = document.getElementById("chat-messages");
const chatUnread = document.getElementById("chat-unread");
let unreadCount = 0;

function toggleChat(open) {
  const show = typeof open === "boolean" ? open : chatPanel.classList.contains("hidden");
  chatPanel.classList.toggle("hidden", !show);
  if (show) {
    unreadCount = 0;
    chatUnread.classList.add("hidden");
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
}

document.getElementById("btn-chat-toggle").addEventListener("click", () => toggleChat());
document.getElementById("btn-chat-close").addEventListener("click", () => toggleChat(false));

document.getElementById("chat-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;
  socket.emit("chat:send", { text });
  input.value = "";
});

document.querySelectorAll(".quick-chat").forEach((btn) => {
  btn.addEventListener("click", () => {
    socket.emit("chat:send", { text: btn.dataset.msg });
  });
});

// ==================== SOCKET LISTENERS ====================
socket.on("room:kicked", ({ reason }) => {
  showToast(reason || "Removed from room.");
  currentRoom = null;
  myHand = [];
  chatWidget.classList.add("hidden");
  showView("home");
});

socket.on("hand:update", ({ cards, newestCardId: newId }) => {
  myHand = cards;
  newestCardId = newId;
  renderHand();
});

socket.on("game:pass_event", ({ fromName, toName }) => {
  const banner = document.getElementById("pass-banner");
  banner.textContent = `📤 Passing card from ${fromName} → ${toName}`;
  banner.classList.remove("flash");
  void banner.offsetWidth;
  banner.classList.add("flash");
  sfx.pass();
});

socket.on("game:boost_triggered", () => {
  sfx.boost();
  launchConfetti();
});

socket.on("chat:message", (msg) => {
  const div = document.createElement("div");
  div.className = "chat-msg" + (msg.senderId === myId ? " mine" : "");
  const meta = document.createElement("div");
  meta.className = "chat-msg-meta";
  meta.textContent = `${msg.avatar} ${msg.username} • ${msg.time}`;
  const body = document.createElement("div");
  body.textContent = msg.text;
  div.appendChild(meta);
  div.appendChild(body);
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  if (msg.senderId !== myId) sfx.chat();
  if (chatPanel.classList.contains("hidden")) {
    unreadCount += 1;
    chatUnread.textContent = unreadCount > 9 ? "9+" : unreadCount;
    chatUnread.classList.remove("hidden");
  }
});

socket.on("room:state", (room) => {
  currentRoom = room;
  const isHost = room.hostId === myId;
  chatWidget.classList.remove("hidden");

  if (room.phase === "LOBBY") {
    showView("lobby");
    renderLobby(room, isHost);
  } else if (room.phase === "PLAYING" || room.phase === "BOOST_REACTION") {
    showView("game");
    renderGame(room);
    renderHand();
  } else if (room.phase === "RESULTS") {
    showView("results");
    renderResults(room, isHost);
    sfx.win();
    launchConfetti();
  }
});

// ==================== RENDER FUNCTIONS ====================
function renderLobby(room, isHost) {
  document.getElementById("lobby-room-code").textContent = room.code;
  document.getElementById("player-count").textContent = room.players.length;
  const labelSm = document.querySelector("#view-lobby .label-sm");
  if (labelSm) labelSm.textContent = room.isCommonGroup ? "COMMON GROUP CODE" : "ROOM CODE";

  const topicInput = document.getElementById("topic-input");
  if (document.activeElement !== topicInput) topicInput.value = room.topic;
  topicInput.disabled = !isHost;
  document.getElementById("topic-role-hint").textContent = isHost ? "(You can edit)" : "(Host sets topic)";

  const list = document.getElementById("lobby-player-list");
  list.innerHTML = "";
  room.players.forEach((p) => {
    const li = document.createElement("li");
    li.className = "player-item";
    const showKick = isHost && p.id !== myId;
    li.innerHTML = `
      <div class="player-meta">
        <span>${p.avatar}</span>
        <span>${p.username}${p.isHost ? '<span class="badge badge-host">HOST</span>' : ""}</span>
      </div>
      <div class="player-actions">
        <span class="badge ${p.hasSubmittedName ? "badge-ok" : "badge-wait"}">
          ${p.hasSubmittedName ? "READY" : "WAITING"}
        </span>
        ${showKick ? `<button type="button" class="btn-kick" title="Remove ${p.username}">✖</button>` : ""}
      </div>
    `;
    if (showKick) {
      li.querySelector(".btn-kick").addEventListener("click", () => {
        socket.emit("lobby:kick_player", { playerId: p.id });
      });
    }
    list.appendChild(li);
  });

  document.getElementById("btn-start-game").classList.toggle("hidden", !isHost);
  document.getElementById("lobby-wait-msg").classList.toggle("hidden", isHost);
}

function renderGame(room) {
  document.getElementById("game-room-code").textContent = room.code;
  document.getElementById("game-topic").textContent = room.topic.toUpperCase();
  document.getElementById("game-round").textContent = room.roundNumber;

  const isMyTurn = room.currentTurnId === myId && room.phase === "PLAYING";

  if (!room.lastPass) {
    document.getElementById("pass-banner").textContent =
      `🎮 Game started! Waiting for ${room.currentTurnName} to pass first → ${room.nextTurnName}`;
  }

  const seatsLayer = document.getElementById("seats-layer");
  seatsLayer.innerHTML = "";
  room.players.forEach((p) => {
    const isMe = p.id === myId;
    const isTurn = p.id === room.currentTurnId && room.phase === "PLAYING";
    const seat = document.createElement("div");
    seat.className = "seat-badge" + (isTurn ? " active-turn" : "");
    seat.innerHTML = `
      <div class="seat-avatar">${p.avatar}</div>
      <div class="seat-info">
        <div class="seat-name">${isMe ? `YOU (${p.username})` : p.username}</div>
        <div class="seat-score">Score: ${p.score} pts • ${p.cardCount} cards</div>
        <span class="seat-pill ${isTurn ? "turn" : "ready"}">
          ${isTurn ? (isMe ? "YOUR TURN TO PASS" : "CHOOSING CARD") : "READY"}
        </span>
      </div>
    `;
    seatsLayer.appendChild(seat);
  });

  const hint = document.getElementById("hand-footer-hint");
  if (isMyTurn) {
    hint.textContent = `Select 1 unwanted card to pass to ${room.nextTurnName} →`;
  } else {
    hint.textContent = `Waiting for ${room.currentTurnName} to pass a card to ${room.nextTurnName}...`;
  }

  const overlay = document.getElementById("boost-overlay");
  if (room.phase === "BOOST_REACTION") {
    overlay.classList.remove("hidden");
    const caller = room.players.find((p) => p.id === room.boostCallerId);
    document.getElementById("boost-caller-text").textContent =
      `${caller?.username || "Someone"} matched 3 × "${room.boostCardLabel}"!`;

    const alreadyPlaced = room.reactionOrder.some((r) => r.id === myId);
    const slapBtn = document.getElementById("btn-slap-hand");
    slapBtn.disabled = alreadyPlaced;
    slapBtn.querySelector("span:last-child").textContent = alreadyPlaced
      ? "Hand placed! Waiting..."
      : "TAP TO PLACE HAND!";

    const stack = document.getElementById("reaction-stack-list");
    stack.innerHTML = "";
    room.reactionOrder.forEach((r) => {
      const row = document.createElement("div");
      row.className = "reaction-item";
      row.innerHTML = `
        <span>#${r.rank} ${r.avatar} <strong>${r.username}</strong></span>
        <span>+${r.pointsEarned || 0} pts • ${r.isCaller ? "CALLER" : `+${(r.elapsedMs / 1000).toFixed(2)}s`}</span>
      `;
      stack.appendChild(row);
    });
  } else {
    overlay.classList.add("hidden");
  }
}

function renderHand() {
  const container = document.getElementById("player-hand");
  container.innerHTML = "";
  document.getElementById("hand-count").textContent = myHand.length;

  const isMyTurn = currentRoom && currentRoom.phase === "PLAYING" && currentRoom.currentTurnId === myId;
  const boostBtn = document.getElementById("btn-boost");
  const roundUnlocked = currentRoom && currentRoom.roundNumber >= 2;
  const hasExactlyThree = myHand.length === 3;

  const counts = {};
  let hasThreeMatch = false;
  for (const c of myHand) {
    const key = c.label.trim().toLowerCase();
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] >= 3) hasThreeMatch = true;
  }

  const canBoost = roundUnlocked && hasExactlyThree;
  boostBtn.disabled = !canBoost;
  boostBtn.classList.toggle("pulse", canBoost && hasThreeMatch);

  const boostHint = document.querySelector(".boost-hint");
  if (!roundUnlocked) {
    boostHint.innerHTML = "LOCKED: FINISH 1 FULL<br />ROUND OF PASSING FIRST";
  } else if (!hasExactlyThree) {
    boostHint.innerHTML = "PASS YOUR EXTRA CARD<br />TO UNLOCK BOOST!";
  } else {
    boostHint.innerHTML = "TAP WHEN YOU HAVE<br />3 MATCHING CARDS!";
  }

  myHand.forEach((card) => {
    const el = document.createElement("div");
    const isNew = card.id === newestCardId;
    el.className =
      "game-card" +
      (isMyTurn ? " my-turn" : " locked") +
      (isNew ? " is-new" : "");

    el.innerHTML = `
      ${isNew ? '<span class="card-badge-new">NEW</span>' : ""}
      <div>${card.label}</div>
      ${isMyTurn ? '<span class="card-pass-chip">PASS THIS CARD →</span>' : ""}
    `;

    el.addEventListener("click", () => {
      if (!isMyTurn) return showToast(`Wait for your turn (${currentRoom.currentTurnName}'s turn)`);
      socket.emit("game:pass_card", { cardId: card.id }, (res) => {
        if (res?.error) showToast(res.error);
      });
    });

    container.appendChild(el);
  });
}

function renderResults(room, isHost) {
  const caller = room.players.find((p) => p.id === room.boostCallerId);
  document.getElementById("winner-heading").textContent =
    `${caller?.avatar || "🎉"} ${caller?.username || "Player"} Wins!`;
  document.getElementById("winner-subtext").textContent =
    `Matched 3 × "${room.boostCardLabel}" — everyone earned ranked points!`;

  const reactionList = document.getElementById("results-reaction-list");
  reactionList.innerHTML = "";
  room.reactionOrder.forEach((r) => {
    const li = document.createElement("li");
    li.className = "player-item";
    li.innerHTML = `
      <div class="player-meta"><span>#${r.rank}</span><span>${r.avatar}</span><span>${r.username}</span></div>
      <span><strong>+${r.pointsEarned || 0} pts</strong> • ${r.isCaller ? "Caller" : `+${(r.elapsedMs / 1000).toFixed(2)}s`}</span>
    `;
    reactionList.appendChild(li);
  });

  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  const scoreList = document.getElementById("results-score-list");
  scoreList.innerHTML = "";
  sorted.forEach((p, idx) => {
    const li = document.createElement("li");
    li.className = "player-item";
    li.innerHTML = `
      <div class="player-meta"><span>#${idx + 1}</span><span>${p.avatar}</span><span>${p.username}</span></div>
      <strong>${p.score} pts</strong>
    `;
    scoreList.appendChild(li);
  });

  document.getElementById("btn-play-again").classList.toggle("hidden", !isHost);
}
