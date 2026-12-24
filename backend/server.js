require('./env');
const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');

const pool = require('./db');
const { getJwtSecret, requireAuth, verifyToken } = require('./auth');
const createAuthRouter = require('./routes/auth');
const createEquipmentRouter = require('./routes/equipment');

const PORT = Number(process.env.PORT) || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_ORIGIN },
});

app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    status: 'ok',
    service: 'Equipment Tracker API',
    endpoints: ['/api/health', '/api/auth/register', '/api/auth/login', '/api/equipment'],
  });
});

app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok' });
});

app.use('/api/auth', createAuthRouter());
app.use('/api/equipment', requireAuth, createEquipmentRouter(io));

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }
  if (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (typeof token !== 'string' || !token) {
    return next(new Error('Authentication required'));
  }
  try {
    socket.user = verifyToken(token);
    return next();
  } catch {
    return next(new Error('Invalid or expired token'));
  }
});

io.on('connection', (socket) => {
  console.log(`Socket connected: ${socket.id} (${socket.user?.username || 'unknown'})`);
  socket.on('disconnect', () => {
    console.log(`Socket disconnected: ${socket.id}`);
  });
});

function formatError(err) {
  return err?.message || err?.errors?.map((e) => e.message || e.code).filter(Boolean).join('; ') || err?.code || String(err);
}

let shutdownPromise = null;

function shutdown() {
  return (shutdownPromise ??= (async () => {
    let exitCode = 0;
    if (server.listening) {
      try {
        await io.close();
      } catch (err) {
        console.error('Error closing server:', formatError(err));
        exitCode = 1;
      }
    }
    try {
      await pool.end();
    } catch (err) {
      console.error('Error closing MySQL pool:', formatError(err));
      exitCode = 1;
    }
    return exitCode;
  })());
}

async function ensureUsersEmailColumn(conn) {
  const [tables] = await conn.query("SHOW TABLES LIKE 'users'");
  if (!tables.length) return;
  const [cols] = await conn.query("SHOW COLUMNS FROM users LIKE 'email'");
  if (!cols.length) {
    await conn.query('ALTER TABLE users ADD COLUMN email VARCHAR(255) NULL UNIQUE AFTER username');
    console.log('Added missing email column to users table');
  }
}

async function start() {
  const abort = async (label, err) => {
    console.error(`${label}:`, formatError(err));
    await shutdown();
    process.exit(1);
  };

  try {
    getJwtSecret();
  } catch (err) {
    return abort('Configuration error', err);
  }

  try {
    const conn = await pool.getConnection();
    try {
      await ensureUsersEmailColumn(conn);
    } finally {
      conn.release();
    }
    console.log('Connected to MySQL');
  } catch (err) {
    return abort('Failed to connect to MySQL', err);
  }

  server.on('error', (err) => abort('Server error', err));
  try {
    server.listen(PORT, () => console.log(`Server listening on http://localhost:${PORT}`));
  } catch (err) {
    return abort('Server error', err);
  }
}

if (require.main === module) {
  const onSignal = () => shutdown().then((code) => process.exit(code));
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  start();
}

module.exports = { app, server, io, start, shutdown };
