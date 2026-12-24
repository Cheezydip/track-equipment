const jwt = require('jsonwebtoken');

const BCRYPT_ROUNDS = 10;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';

function getJwtSecret() {
  if (process.env.JWT_SECRET) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  // shortcut: static dev secret when JWT_SECRET is unset outside production; set JWT_SECRET in .env
  return 'dev-only-jwt-secret-change-me';
}

function signToken(user) {
  const payload = { id: user.id, username: user.username };
  if (user.email) payload.email = user.email;
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: JWT_EXPIRES_IN,
  });
}

function verifyToken(token) {
  const payload = jwt.verify(token, getJwtSecret());
  return {
    id: payload.id,
    username: payload.username,
    ...(payload.email ? { email: payload.email } : {}),
  };
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    req.user = verifyToken(parts[1]);
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

module.exports = {
  BCRYPT_ROUNDS,
  getJwtSecret,
  signToken,
  verifyToken,
  requireAuth,
};
