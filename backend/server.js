require('dotenv').config();

// `npm run demo` needs no setup: a temporary database and sample accounts.
const DEMO = process.argv.includes('--demo');
if (DEMO) process.env.JWT_SECRET = require('crypto').randomBytes(32).toString('hex');

for (const name of DEMO ? [] : ['MONGO_URL', 'JWT_SECRET']) {
  if (!process.env[name]) {
    console.error(`❌ ${name} is missing. Set it in backend/.env, or run "npm run demo".`);
    process.exit(1);
  }
}

process.env.CLIENT_URL  = process.env.CLIENT_URL  || 'http://localhost:5173';
process.env.PORT        = process.env.PORT || '8080';

const express = require('express');
const http    = require('http');
const { Server } = require('socket.io');
const cors    = require('cors');
const mongoose = require('mongoose');
const path    = require('path');
const fs      = require('fs');

const authRoutes    = require('./routes/auth');
const serverRoutes  = require('./routes/servers');
const channelRoutes = require('./routes/channels');
const messageRoutes = require('./routes/messages');
const userRoutes    = require('./routes/users');
const friendRoutes  = require('./routes/friends');
const dmRoutes      = require('./routes/dm');
const roleRoutes    = require('./routes/roles');
const uploadRoutes  = require('./routes/upload');
const botRoutes     = require('./routes/bots');

const { initializeSocket } = require('./socket/socketHandler');
const { initBotGateway }   = require('./socket/botGateway');

const app = express();
const httpServer = http.createServer(app);

const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
const allowedOrigins = Array.from(new Set([
  clientUrl,
  'http://localhost:5173',
  'http://localhost:3000',
]));

// ======================= SOCKET =======================
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true
  },
});

// ======================= MIDDLEWARE =======================
app.use(cors({
  origin: allowedOrigins,
  credentials: true
}));

app.use(express.json());
app.set('io', io);
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
  setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
}));

// create folders safely
['uploads/avatars', 'uploads/server-icons'].forEach(dir => {
  fs.mkdirSync(path.join(__dirname, dir), { recursive: true });
});

// ======================= MONGODB =======================
const connectDatabase = async () => {
  if (!DEMO) return mongoose.connect(process.env.MONGO_URL);
  const { MongoMemoryServer } = require('mongodb-memory-server');
  const memoryDb = await MongoMemoryServer.create();
  await mongoose.connect(memoryDb.getUri());
  await require('./seed').seed();
};

// ======================= ROUTES =======================
app.use('/api/auth',     authRoutes);
app.use('/api/servers',  serverRoutes);
app.use('/api/channels', channelRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/users',    userRoutes);
app.use('/api/friends',  friendRoutes);
app.use('/api/dm',       dmRoutes);
app.use('/api/roles',    roleRoutes);
app.use('/api/upload',   uploadRoutes);
app.use('/api/bots',     botRoutes);

// ======================= HEALTH CHECK =======================
app.get('/api/health', (_, res) => {
  res.json({ status: 'OK', app: 'PASK', demo: DEMO });
});

// ======================= FRONTEND =======================
// After `npm run build` in frontend/, this one server also serves the pages.
const pages = path.join(__dirname, '../frontend/dist');
app.use(express.static(pages));
app.get(/^\/(?!api\/|uploads\/|socket\.io\/)/, (_, res, next) => {
  res.sendFile(path.join(pages, 'index.html'), (err) => err && next());
});

// ======================= SOCKET INIT =======================
initializeSocket(io);
initBotGateway(io);

// ======================= START SERVER =======================
const PORT = process.env.PORT || 8080;

connectDatabase()
  .then(() => httpServer.listen(PORT, () => console.log(`🚀 PASK running on :${PORT}`)))
  .catch((err) => {
    console.error('❌ Could not start:', err.message);
    process.exit(1);
  });
