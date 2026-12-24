const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { BCRYPT_ROUNDS, signToken } = require('../auth');

const USERNAME_MIN = 3;
const USERNAME_MAX = 100;
const EMAIL_MAX = 255;
const PASSWORD_MIN = 6;
const PASSWORD_MAX = 72; // bcrypt silently truncates passwords beyond 72 bytes
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validateRegister(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  if (typeof body.username !== 'string' || !body.username.trim()) {
    return { error: 'username is required' };
  }
  const username = body.username.trim();
  if (username.length < USERNAME_MIN || username.length > USERNAME_MAX) {
    return { error: `username must be between ${USERNAME_MIN} and ${USERNAME_MAX} characters` };
  }

  if (typeof body.email !== 'string' || !body.email.trim()) {
    return { error: 'email is required' };
  }
  const email = body.email.trim().toLowerCase();
  if (email.length > EMAIL_MAX || !EMAIL_RE.test(email)) {
    return { error: 'Valid email is required' };
  }

  if (typeof body.password !== 'string' || !body.password) {
    return { error: 'password is required' };
  }
  const password = body.password;
  if (!password.trim() || password.length < PASSWORD_MIN || Buffer.byteLength(password, 'utf8') > PASSWORD_MAX) {
    return { error: `password must be at least ${PASSWORD_MIN} characters and at most ${PASSWORD_MAX} bytes` };
  }

  return { data: { username, email, password } };
}

function validateLogin(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const hasBoth = body.username !== undefined && body.email !== undefined;
  const rawIdentifier = body.identifier ?? body.email ?? body.username;

  if (hasBoth) {
    if (typeof body.username !== 'string' || !body.username.trim()) {
      return { error: 'username is required' };
    }
    if (typeof body.email !== 'string' || !body.email.trim()) {
      return { error: 'email is required' };
    }
  } else if (typeof rawIdentifier !== 'string' || !rawIdentifier.trim()) {
    return { error: 'username or email is required' };
  }

  if (typeof body.password !== 'string' || !body.password) {
    return { error: 'password is required' };
  }

  return {
    data: {
      hasBoth,
      username: typeof body.username === 'string' ? body.username.trim() : '',
      email: typeof body.email === 'string' ? body.email.trim().toLowerCase() : '',
      identifier: typeof rawIdentifier === 'string' ? rawIdentifier.trim() : '',
      explicitEmail: body.identifier === undefined && body.email !== undefined && body.username === undefined,
      explicitUsername: body.identifier === undefined && body.username !== undefined && body.email === undefined,
      password: body.password,
    },
  };
}

function createAuthRouter() {
  const router = express.Router();

  router.post('/register', async (req, res) => {
    const { error, data } = validateRegister(req.body);
    if (error) return res.status(400).json({ error });

    const passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    try {
      const [result] = await pool.query(
        'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
        [data.username, data.email, passwordHash]
      );
      const user = { id: result.insertId, username: data.username, email: data.email };
      const token = signToken(user);
      return res.status(201).json({ token, user });
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        const msg = String(err.sqlMessage || err.message || '');
        if (/for key '[^']*\.?email'/i.test(msg)) {
          return res.status(409).json({ error: 'Email already exists' });
        }
        return res.status(409).json({ error: 'Username already exists' });
      }
      throw err;
    }
  });

  router.post('/login', async (req, res) => {
    const { error, data } = validateLogin(req.body);
    if (error) return res.status(400).json({ error });

    if (Buffer.byteLength(data.password, 'utf8') > PASSWORD_MAX) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    let sql;
    let params;
    if (data.hasBoth) {
      if (data.username.length > USERNAME_MAX || data.email.length > EMAIL_MAX) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      sql = 'SELECT id, username, email, password_hash FROM users WHERE username = ? AND email = ?';
      params = [data.username, data.email];
    } else if (data.explicitEmail) {
      if (data.email.length > EMAIL_MAX) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      sql = 'SELECT id, username, email, password_hash FROM users WHERE email = ?';
      params = [data.email];
    } else if (data.explicitUsername) {
      if (data.username.length > USERNAME_MAX) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      sql = 'SELECT id, username, email, password_hash FROM users WHERE username = ?';
      params = [data.username];
    } else {
      if (data.identifier.length > EMAIL_MAX) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }
      sql = 'SELECT id, username, email, password_hash FROM users WHERE email = ? OR username = ?';
      params = [data.identifier.toLowerCase(), data.identifier];
    }

    const [rows] = await pool.query(sql, params);
    const userRow = rows[0];
    if (!userRow) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const matches = await bcrypt.compare(data.password, userRow.password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const user = { id: userRow.id, username: userRow.username, email: userRow.email };
    const token = signToken(user);
    return res.json({ token, user });
  });

  return router;
}

module.exports = createAuthRouter;
