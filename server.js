const express = require('express');
const cors = require('cors');
const http = require('http');
const { WebSocketServer } = require('ws');
const { WebcastPushConnection } = require('tiktok-live-connector');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

let activeTikTokConn = null;
let currentUsername = '';

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(msg);
  });
}

function connectToTikTok(rawUsername) {
  const username = String(rawUsername || '').replace(/^@/, '').trim();
  if (!username) return;
  if (activeTikTokConn && currentUsername === username) return;

  if (activeTikTokConn) {
    try { activeTikTokConn.disconnect(); } catch (e) {}
    activeTikTokConn = null;
  }

  currentUsername = username;
  const tiktokLive = new WebcastPushConnection(username, {
    processInitialData: false,
    enableExtendedGiftInfo: true
  });

  tiktokLive.connect()
    .then((state) => {
      console.log(`Đã nối phòng Live @${username} (Room: ${state.roomId})`);
      broadcast({ event: 'status', connected: true, username, roomId: state.roomId });
    })
    .catch((err) => {
      console.error(`Lỗi kết nối @${username}:`, err.message);
      broadcast({ event: 'status', connected: false, username, error: err.message });
    });

  tiktokLive.on('chat', (data) => {
    broadcast({
      event: 'comment',
      user: data.nickname || data.uniqueId || 'Người xem',
      comment: String(data.comment || '').trim()
    });
  });

  tiktokLive.on('gift', (data) => {
    if (data.giftType === 1 && !data.repeatEnd) return;
    const repeatCount = Number(data.repeatCount || 1);
    const diamondCount = Number(data.diamondCount || 1);
    const totalCoins = Math.max(1, diamondCount * repeatCount);

    broadcast({
      event: 'gift',
      user: data.nickname || data.uniqueId || 'Người xem',
      giftName: data.giftName || 'Quà tặng',
      coins: totalCoins
    });
  });

  activeTikTokConn = tiktokLive;
}

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.action === 'join_tiktok' && msg.tiktokUsername) {
        connectToTikTok(msg.tiktokUsername);
      }
    } catch (e) {}
  });
});

app.all('/tiktok-event', (req, res) => {
  const data = { ...req.query, ...req.body };
  const type = String(data.type || data.event || '').toLowerCase();
  const user = data.user || data.nickname || 'Người xem';
  const comment = String(data.comment || data.message || '').trim();
  const giftName = String(data.giftName || data.gift || '').trim();
  const coins = Number(data.coins || data.diamondCount || 1) || 1;

  if (type.includes('gift') || giftName) {
    broadcast({ event: 'gift', user, giftName: giftName || 'Quà tặng', coins });
  } else if (comment) {
    broadcast({ event: 'comment', user, comment });
  }
  res.json({ ok: true });
});

app.get('/', (req, res) => {
  res.send(`TikTok Grand Prix Server running. Active user: ${currentUsername || 'None'}`);
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server running on port', PORT));
  
