const express = require('express');
const pool = require('../db');

const VALID_STATUSES = ['Available', 'In Use', 'Maintenance'];
const TEXT_LIMITS = { name: 100, type: 50 };
const EQUIPMENT_COLUMNS = 'id, name, type, status, created_at, updated_at';

function parseId(raw) {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validatePayload(body, { partial = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Request body must be a JSON object' };
  }

  const data = {};

  for (const field of ['name', 'type']) {
    if (body[field] === undefined) {
      if (!partial) return { error: `${field} is required` };
      continue;
    }

    if (typeof body[field] !== 'string' || !body[field].trim()) {
      return { error: `${field} must be a non-empty string` };
    }

    const trimmed = body[field].trim();
    if (trimmed.length > TEXT_LIMITS[field]) {
      return { error: `${field} must be at most ${TEXT_LIMITS[field]} characters` };
    }

    data[field] = trimmed;
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !VALID_STATUSES.includes(body.status)) {
      return { error: `status must be one of: ${VALID_STATUSES.join(', ')}` };
    }
    data.status = body.status;
  }

  if (partial && Object.keys(data).length === 0) {
    return { error: 'Provide at least one field to update: name, type, or status' };
  }

  return { data };
}

function createEquipmentRouter(io) {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const [rows] = await pool.query(
      `SELECT ${EQUIPMENT_COLUMNS} FROM equipment ORDER BY created_at DESC, id DESC`
    );
    res.json(rows);
  });

  router.get('/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid equipment id' });

    const [rows] = await pool.query(
      `SELECT ${EQUIPMENT_COLUMNS} FROM equipment WHERE id = ?`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Equipment not found' });

    res.json(rows[0]);
  });

  router.post('/', async (req, res) => {
    const { error, data } = validatePayload(req.body);
    if (error) return res.status(400).json({ error });

    const status = data.status || 'Available';
    const [result] = await pool.query(
      'INSERT INTO equipment (name, type, status) VALUES (?, ?, ?)',
      [data.name, data.type, status]
    );

    const [rows] = await pool.query(
      `SELECT ${EQUIPMENT_COLUMNS} FROM equipment WHERE id = ?`,
      [result.insertId]
    );
    const created = rows[0];

    io.emit('equipment:created', created);
    res.status(201).json(created);
  });

  router.put('/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid equipment id' });

    const { error, data } = validatePayload(req.body, { partial: true });
    if (error) return res.status(400).json({ error });

    const fields = Object.keys(data);
    const setClause = fields.map((field) => `${field} = ?`).join(', ');
    const values = [...fields.map((field) => data[field]), id];

    const [result] = await pool.query(
      `UPDATE equipment SET ${setClause} WHERE id = ?`,
      values
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Equipment not found' });
    }

    const [rows] = await pool.query(
      `SELECT ${EQUIPMENT_COLUMNS} FROM equipment WHERE id = ?`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Equipment not found' });

    const updated = rows[0];
    io.emit('equipment:updated', updated);
    res.json(updated);
  });

  router.delete('/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid equipment id' });

    const [result] = await pool.query('DELETE FROM equipment WHERE id = ?', [id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Equipment not found' });
    }

    io.emit('equipment:deleted', { id });
    res.json({ message: 'Equipment deleted', id });
  });

  return router;
}

module.exports = createEquipmentRouter;
