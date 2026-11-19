const express = require('express');
const { EventEmitter } = require('events');
const { v4: uuidv4 } = require('uuid');
const pool = require('../config/database');
const { authenticateToken, optionalAuth, requirePermission, requireRole } = require('../middleware/auth');
const { buildDeepLink, notifyUser, safeNotify } = require('../services/notifications');
const { broadcastRealtime } = require('../services/realtime');

const router = express.Router();
const queueEvents = new EventEmitter();
queueEvents.setMaxListeners(0);
const TZ = 'Asia/Manila';
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DEFAULT_HOURS = { mon: { open: '08:00', close: '17:00' }, tue: { open: '08:00', close: '17:00' }, wed: { open: '08:00', close: '17:00' }, thu: { open: '08:00', close: '17:00' }, fri: { open: '08:00', close: '17:00' } };
const WALK_IN_OPEN = '06:00';
const WALK_IN_CLOSE = '18:00';
const DAILY_WALK_IN_LIMIT = 50;
const DAILY_APPOINTMENT_LIMIT = 50;
const APPOINTMENT_INTERVAL_MINUTES = 15;
const validTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || '');
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '');
const isSuperadmin = req => (req.user.actualRole || req.user.role) === 'superadmin';
const codeFor = value => {
  const raw = String(value || '').trim();
  if (!raw) return 'Q';
  const stopWords = new Set(['of', 'the', 'and', 'in', 'for', 'at', 'to', 'a', 'an', 'ng', 'mga', 'sa']);
  const words = raw.split(/[\s\-_/]+/).filter(w => w.length > 0 && !stopWords.has(w.toLowerCase()));
  if (words.length > 1) {
    const acr = words.map(w => w[0]).join('').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (acr.length >= 2) return acr.slice(0, 5);
  }
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const common = { REGISTRAR: 'REG', CASHIER: 'CSH', ACCOUNTING: 'ACC', GUIDANCE: 'GC', LIBRARY: 'LIB', CLINIC: 'CLN', SECURITY: 'SEC', ADMISSION: 'ADM', ADMISSIONS: 'ADM', ADMINISTRATION: 'ADM' };
  if (common[clean]) return common[clean];
  return clean.slice(0, Math.min(clean.length, 4));
};
const today = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).formatToParts(new Date());
  const value = type => parts.find(part => part.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
};
const currentTime = () => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
function opening(office, date) { const hours = { ...DEFAULT_HOURS, ...(office.operating_hours || {}) }; const value = hours[DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]]; return value && validTime(value.open) && validTime(value.close) && value.open < value.close ? value : null; }
function validSlot(office, date, time) { const hours = opening(office, date); if (!hours || !validTime(time) || time < hours.open || time >= hours.close) return false; const minutes = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)); const start = Number(hours.open.slice(0, 2)) * 60 + Number(hours.open.slice(3)); return (minutes - start) % APPOINTMENT_INTERVAL_MINUTES === 0; }
function signal(officeId) {
  queueEvents.emit('updated', officeId);
  broadcastRealtime('queueing', { officeId: officeId || null });
}
async function officeFor(req, id) { const [rows] = await pool.query(isSuperadmin(req) ? 'SELECT * FROM queue_offices WHERE id=?' : 'SELECT * FROM queue_offices WHERE id=? AND (manager_user_id=? OR manager_user_id IS NULL)', isSuperadmin(req) ? [id] : [id, req.user.id]); return rows && rows[0]; }
function priority(body) { const isPriority = body.is_priority === true || body.is_priority === 'true'; const type = String(body.priority_type || '').trim(); if (isPriority && (!type || type.length > 80)) throw new Error('PRIORITY_TYPE_REQUIRED'); return { isPriority, type: isPriority ? type : null }; }

let schemaReadyPromise = null;

async function hasColumn(tableName, columnName) {
  const [rows] = await pool.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName]
  );
  return rows.length > 0;
}

async function hasIndex(tableName, indexName) {
  const [rows] = await pool.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [tableName, indexName]
  );
  return rows.length > 0;
}

async function ensureQueueSchema() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS queue_daily_counters (
          office_id CHAR(36) NOT NULL,
          queue_date DATE NOT NULL,
          last_seq INT NOT NULL DEFAULT 0,
          last_order BIGINT NOT NULL DEFAULT 0,
          PRIMARY KEY (office_id, queue_date)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
      `);

      if (!(await hasColumn('queue_tickets', 'sequence_no'))) {
        await pool.query(`ALTER TABLE queue_tickets ADD COLUMN sequence_no INT NOT NULL DEFAULT 0 AFTER ticket_number`);
      }
      if (!(await hasColumn('queue_tickets', 'queue_order'))) {
        await pool.query(`ALTER TABLE queue_tickets ADD COLUMN queue_order BIGINT NOT NULL DEFAULT 0 AFTER sequence_no`);
      }

      const [precRows] = await pool.query(
        `SELECT COLUMN_NAME, DATETIME_PRECISION FROM INFORMATION_SCHEMA.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'queue_tickets' AND COLUMN_NAME IN ('created_at', 'queue_positioned_at')`
      );
      if (precRows.some(r => Number(r.DATETIME_PRECISION || 0) < 3)) {
        await pool.query(`
          ALTER TABLE queue_tickets
          MODIFY COLUMN queue_positioned_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          MODIFY COLUMN created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
        `);
      }

      // Office pause columns (#6)
      if (!(await hasColumn('queue_offices', 'is_paused'))) {
        await pool.query(`ALTER TABLE queue_offices ADD COLUMN is_paused TINYINT(1) NOT NULL DEFAULT 0`);
      }
      if (!(await hasColumn('queue_offices', 'pause_reason'))) {
        await pool.query(`ALTER TABLE queue_offices ADD COLUMN pause_reason VARCHAR(255) NULL DEFAULT NULL`);
      }
      if (!(await hasColumn('queue_offices', 'paused_at'))) {
        await pool.query(`ALTER TABLE queue_offices ADD COLUMN paused_at DATETIME NULL DEFAULT NULL`);
      }
      if (!(await hasColumn('queue_offices', 'paused_by'))) {
        await pool.query(`ALTER TABLE queue_offices ADD COLUMN paused_by CHAR(36) NULL DEFAULT NULL`);
      }
      if (!(await hasColumn('queue_offices', 'block_new_tickets'))) {
        await pool.query(`ALTER TABLE queue_offices ADD COLUMN block_new_tickets TINYINT(1) NOT NULL DEFAULT 0`);
      }

      // Idempotent backfill of existing queue_tickets rows per (office_id, queue_date)
      const [unnumberedGroups] = await pool.query(
        `SELECT DISTINCT office_id, DATE_FORMAT(queue_date, '%Y-%m-%d') AS qdate
         FROM queue_tickets
         WHERE sequence_no = 0 OR queue_order = 0`
      );
      if (unnumberedGroups.length > 0) {
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          for (const g of unnumberedGroups) {
            const [rows] = await conn.query(
              `SELECT id, sequence_no, queue_order
               FROM queue_tickets
               WHERE office_id = ? AND queue_date = ?
               ORDER BY created_at ASC, ticket_number ASC, id ASC
               FOR UPDATE`,
              [g.office_id, g.qdate]
            );
            let maxSeq = 0;
            let maxOrder = 0;
            for (let idx = 0; idx < rows.length; idx++) {
              const row = rows[idx];
              const seq = row.sequence_no > 0 ? Number(row.sequence_no) : idx + 1;
              const ord = row.queue_order > 0 ? Number(row.queue_order) : seq;
              if (row.sequence_no === 0 || row.queue_order === 0) {
                await conn.query(`UPDATE queue_tickets SET sequence_no = ?, queue_order = ? WHERE id = ?`, [seq, ord, row.id]);
              }
              if (seq > maxSeq) maxSeq = seq;
              if (ord > maxOrder) maxOrder = ord;
            }
            await conn.query(
              `INSERT INTO queue_daily_counters (office_id, queue_date, last_seq, last_order)
               VALUES (?, ?, ?, ?)
               ON DUPLICATE KEY UPDATE
                 last_seq = GREATEST(last_seq, VALUES(last_seq)),
                 last_order = GREATEST(last_order, VALUES(last_order))`,
              [g.office_id, g.qdate, maxSeq, Math.max(maxSeq, maxOrder)]
            );
          }
          await conn.commit();
        } catch (err) {
          try { await conn.rollback(); } catch (_) {}
          throw err;
        } finally {
          conn.release();
        }
      }

      if (!(await hasIndex('queue_tickets', 'uniq_queue_office_date_seq'))) {
        await pool.query(`ALTER TABLE queue_tickets ADD UNIQUE INDEX uniq_queue_office_date_seq (office_id, queue_date, sequence_no)`);
      }
      if (!(await hasIndex('queue_tickets', 'idx_queue_tickets_fifo'))) {
        await pool.query(`ALTER TABLE queue_tickets ADD INDEX idx_queue_tickets_fifo (office_id, queue_date, status, queue_order, sequence_no)`);
      }
    })().catch(err => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

ensureQueueSchema().catch(err => console.error('[QUEUE] Schema initialization failed:', err.message));

async function allocateNextCounter(client, officeId, queueDate) {
  await client.query(
    `INSERT INTO queue_daily_counters (office_id, queue_date, last_seq, last_order)
     VALUES (?, ?, 0, 0)
     ON DUPLICATE KEY UPDATE office_id = office_id`,
    [officeId, queueDate]
  );
  const [counterRows] = await client.query(
    `SELECT last_seq, last_order FROM queue_daily_counters WHERE office_id = ? AND queue_date = ? FOR UPDATE`,
    [officeId, queueDate]
  );
  const [maxRows] = await client.query(
    `SELECT COALESCE(MAX(sequence_no), 0) AS max_seq, COALESCE(MAX(queue_order), 0) AS max_order
     FROM queue_tickets WHERE office_id = ? AND queue_date = ?`,
    [officeId, queueDate]
  );
  const nextSeq = Math.max(Number(counterRows[0].last_seq || 0), Number(maxRows[0].max_seq || 0)) + 1;
  const nextOrder = Math.max(Number(counterRows[0].last_order || 0), Number(maxRows[0].max_order || 0), nextSeq - 1) + 1;
  await client.query(
    `UPDATE queue_daily_counters SET last_seq = ?, last_order = ? WHERE office_id = ? AND queue_date = ?`,
    [nextSeq, nextOrder, officeId, queueDate]
  );
  return { nextSeq, nextOrder };
}

async function allocateEndOrder(client, officeId, queueDate) {
  await client.query(
    `INSERT INTO queue_daily_counters (office_id, queue_date, last_seq, last_order)
     VALUES (?, ?, 0, 0)
     ON DUPLICATE KEY UPDATE office_id = office_id`,
    [officeId, queueDate]
  );
  const [counterRows] = await client.query(
    `SELECT last_order FROM queue_daily_counters WHERE office_id = ? AND queue_date = ? FOR UPDATE`,
    [officeId, queueDate]
  );
  const [maxRows] = await client.query(
    `SELECT COALESCE(MAX(queue_order), 0) AS max_order FROM queue_tickets WHERE office_id = ? AND queue_date = ?`,
    [officeId, queueDate]
  );
  const nextOrder = Math.max(Number(counterRows[0].last_order || 0), Number(maxRows[0].max_order || 0)) + 1;
  await client.query(
    `UPDATE queue_daily_counters SET last_order = ? WHERE office_id = ? AND queue_date = ?`,
    [nextOrder, officeId, queueDate]
  );
  return nextOrder;
}

async function issueTicket(client, { office, serviceName, visitorName, studentId, source = 'walk_in', appointmentId = null, isPriority = false, priorityType = null, contactNumber = null }) {
  await ensureQueueSchema();
  const queueDate = today();
  const { nextSeq, nextOrder } = await allocateNextCounter(client, office.id, queueDate);
  const seq = String(nextSeq).padStart(3, '0');
  const officeCode = (office.code || codeFor(office.name) || 'Q').slice(0, 5);
  const number = `${officeCode}-${isPriority ? 'P' : ''}${seq}`;
  const newId = uuidv4();
  await client.query(
    `INSERT INTO queue_tickets (id, office_id, ticket_number, sequence_no, queue_order, service_name, visitor_name, student_user_id, source, appointment_id, queue_date, is_priority, priority_type, contact_number)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [newId, office.id, number, nextSeq, nextOrder, serviceName || null, visitorName || null, studentId || null, source, appointmentId, queueDate, isPriority, priorityType, contactNumber || null]
  );
  const [ticketRows] = await client.query('SELECT * FROM queue_tickets WHERE id = ?', [newId]);
  return ticketRows[0];
}

router.get('/offices', async (_req, res) => {
  await ensureQueueSchema();
  const [rows] = await pool.query('SELECT id, name, code, operating_hours, is_paused, pause_reason, paused_at, block_new_tickets FROM queue_offices WHERE is_active = TRUE ORDER BY name');
  res.json(rows || []);
});

router.get('/offices/:id/closures', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(schedule_date, '%Y-%m-%d') AS schedule_date
     FROM queue_schedule_closures
     WHERE office_id = ? AND schedule_date >= CURDATE()
     ORDER BY schedule_date ASC`,
    [req.params.id]
  );
  res.json((rows || []).map(r => r.schedule_date));
});

router.get('/offices/:id/availability', async (req, res) => {
  const date = String(req.query.date || '');
  if (!validDate(date)) return res.status(400).json({ error: 'A valid date is required.' });
  const [officeRows] = await pool.query('SELECT * FROM queue_offices WHERE id = ? AND is_active = TRUE', [req.params.id]);
  const office = officeRows && officeRows[0];
  if (!office) return res.status(404).json({ error: 'Office not found.' });
  if (date <= today()) return res.json({ date, slots: [], message: 'Appointments must be booked at least one day ahead.' });
  const hours = opening(office, date);
  if (!hours) return res.json({ date, slots: [], message: 'This office is closed on the selected day.' });

  const [closureRows] = await pool.query('SELECT 1 FROM queue_schedule_closures WHERE office_id = ? AND schedule_date = ?', [office.id, date]);
  if (closureRows && closureRows.length) return res.json({ date, slots: [], is_unavailable: true, message: 'The office/admin is unavailable for appointments on this date.' });

  const [bookedRows] = await pool.query(`SELECT COUNT(*) AS total FROM queue_appointments WHERE office_id = ? AND DATE(appointment_at) = ? AND status IN ('booked', 'checked_in')`, [office.id, date]);
  if (Number(bookedRows[0].total) >= DAILY_APPOINTMENT_LIMIT) return res.json({ date, slots: [], message: 'Fully booked for this day.' });

  const [usedRows] = await pool.query(`SELECT DATE_FORMAT(appointment_at, '%H:%i') AS time FROM queue_appointments WHERE office_id = ? AND DATE(appointment_at) = ? AND status IN ('booked', 'checked_in')`, [office.id, date]);
  const usedTimes = new Set((usedRows || []).map(row => row.time));

  const slots = [];
  for (let minutes = Number(hours.open.slice(0, 2)) * 60 + Number(hours.open.slice(3)); minutes < Number(hours.close.slice(0, 2)) * 60 + Number(hours.close.slice(3)); minutes += APPOINTMENT_INTERVAL_MINUTES) {
    const slot = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    if (!usedTimes.has(slot)) slots.push(slot);
  }
  res.json({ date, slots, interval_minutes: APPOINTMENT_INTERVAL_MINUTES });
});

router.get('/display/:code', async (req, res) => {
  await ensureQueueSchema();
  const [officeRows] = await pool.query(
    "SELECT id, name, code, is_paused, pause_reason, paused_at, block_new_tickets FROM queue_offices WHERE (code = UPPER(?) OR (code = 'OSA' AND UPPER(?) = 'OFFICEOFSTUD') OR (code = 'REG' AND UPPER(?) = 'REGISTRAR')) AND is_active = TRUE",
    [req.params.code, req.params.code, req.params.code]
  );
  const office = officeRows && officeRows[0];
  if (!office) return res.status(404).json({ error: 'Office not found.' });
  const date = today();

  const [[currentRows], [waitingRows], [closureRows], [walkInsRows], [appointmentsRows]] = await Promise.all([
    pool.query(`SELECT ticket_number, sequence_no, queue_order, service_name, source, is_priority, priority_type, status FROM queue_tickets WHERE office_id = ? AND status IN ('called', 'serving') AND queue_date = ? ORDER BY called_at IS NULL, called_at DESC, queue_order ASC, sequence_no ASC LIMIT 1`, [office.id, date]),
    pool.query(`SELECT ticket_number, sequence_no, queue_order, service_name, source, is_priority, priority_type FROM queue_tickets WHERE office_id = ? AND status = 'waiting' AND queue_date = ? ORDER BY queue_order ASC, sequence_no ASC, id ASC`, [office.id, date]),
    pool.query('SELECT 1 FROM queue_schedule_closures WHERE office_id = ? AND schedule_date = ?', [office.id, date]),
    pool.query(`SELECT COUNT(*) AS total FROM queue_tickets WHERE office_id = ? AND queue_date = ? AND source = 'walk_in'`, [office.id, date]),
    pool.query(`SELECT COUNT(*) AS total FROM queue_appointments WHERE office_id = ? AND DATE(appointment_at) = ? AND status IN ('booked', 'checked_in')`, [office.id, date])
  ]);

  const waitingScheduled = (waitingRows || []).filter(ticket => ticket.source === 'appointment');
  const waitingWalkIns = (waitingRows || []).filter(ticket => ticket.source === 'walk_in');

  res.json({
    office,
    is_paused: Boolean(office.is_paused),
    pause_reason: office.pause_reason || null,
    paused_at: office.paused_at || null,
    block_new_tickets: Boolean(office.block_new_tickets),
    now_serving: currentRows && currentRows[0] ? currentRows[0] : null,
    waiting: (waitingRows || []).slice(0, 15),
    scheduled: waitingScheduled.slice(0, 10),
    walk_ins: waitingWalkIns.slice(0, 10),
    scheduled_count: waitingScheduled.length,
    walk_ins_count: waitingWalkIns.length,
    scheduled_full: (closureRows && closureRows.length > 0) || Number(appointmentsRows[0].total) >= DAILY_APPOINTMENT_LIMIT,
    walk_ins_full: Number(walkInsRows[0].total) >= DAILY_WALK_IN_LIMIT
  });
});

router.get('/stream/:code', async (req, res) => {
  const [officeRows] = await pool.query(
    "SELECT id FROM queue_offices WHERE (code = UPPER(?) OR (code = 'OSA' AND UPPER(?) = 'OFFICEOFSTUD') OR (code = 'REG' AND UPPER(?) = 'REGISTRAR')) AND is_active = TRUE",
    [req.params.code, req.params.code, req.params.code]
  );
  if (!officeRows || !officeRows[0]) return res.status(404).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n: connected\n\n');
  const update = id => {
    if (String(id) === String(officeRows[0].id)) res.write('event: queue-update\ndata: updated\n\n');
  };
  queueEvents.on('updated', update);
  const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    queueEvents.off('updated', update);
  });
});

router.post('/appointments', authenticateToken, async (req, res) => {
  const { office_id: officeId, date, time, service_name: serviceName, visitor_name: visitorName, contact_number: contactNumber } = req.body;
  if (!validDate(date) || !validTime(time)) return res.status(400).json({ error: 'Choose a valid appointment date and time.' });
  if (date <= today()) return res.status(400).json({ error: 'Appointments must be booked at least one day ahead.' });

  if (req.user.role === 'guest') {
    const trimmedName = String(visitorName || '').trim();
    const trimmedContact = String(contactNumber || '').trim();
    if (!trimmedName) {
      return res.status(400).json({ error: 'Please provide your full name for the appointment.' });
    }
    if (!trimmedContact) {
      return res.status(400).json({ error: 'Please provide your contact number for the appointment.' });
    }
    const cleanPhone = trimmedContact.replace(/[\s\-\(\)]/g, '');
    if (!/^(\+?63|0)?[0-9]{7,12}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Please provide a valid contact number (e.g. 09123456789).' });
    }
  }

  let p;
  try { p = priority(req.body); } catch (_) { return res.status(400).json({ error: 'Specify the priority group type.' }); }
  const [officeRows] = await pool.query('SELECT * FROM queue_offices WHERE id = ? AND is_active = TRUE', [officeId]);
  const office = officeRows && officeRows[0];
  if (!office) return res.status(404).json({ error: 'Office not found.' });
  if (!validSlot(office, date, time)) return res.status(400).json({ error: 'Choose an available 15-minute appointment slot.' });

  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [closureRows] = await client.query('SELECT 1 FROM queue_schedule_closures WHERE office_id = ? AND schedule_date = ?', [officeId, date]);
    if (closureRows && closureRows.length) throw new Error('SCHEDULE_CLOSED');

    const [dailyRows] = await client.query(
      `SELECT COUNT(*) AS total FROM queue_appointments WHERE office_id = ? AND DATE(appointment_at) = ? AND status IN ('booked', 'checked_in')`,
      [officeId, date]
    );
    if (Number(dailyRows[0].total) >= DAILY_APPOINTMENT_LIMIT) throw new Error('DAY_FULL');

    const appointmentTime = `${date} ${time}:00`;
    const [slotRows] = await client.query(
      `SELECT 1 FROM queue_appointments WHERE office_id = ? AND appointment_at = ? AND status IN ('booked', 'checked_in')`,
      [officeId, appointmentTime]
    );
    if (slotRows && slotRows.length) throw new Error('SLOT_FULL');

    const vName = visitorName?.trim() || (req.user.role !== 'guest' ? `${req.user.first_name || ''} ${req.user.last_name || ''}`.trim() : null);
    const cNumber = contactNumber?.trim() || null;
    const newId = uuidv4();

    await client.query(
      `INSERT INTO queue_appointments (id, office_id, student_user_id, appointment_at, service_name, is_priority, priority_type, visitor_name, contact_number)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [newId, officeId, req.user.id, appointmentTime, serviceName || null, p.isPriority, p.type, vName, cNumber]
    );
    await client.commit();
    const [createdRows] = await pool.query('SELECT * FROM queue_appointments WHERE id = ?', [newId]);
    res.status(201).json(createdRows[0]);
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    const messages = { SCHEDULE_CLOSED: 'Appointment scheduling is closed for this date.', DAY_FULL: 'Fully booked for this day.', SLOT_FULL: 'That slot was just booked. Choose another time.' };
    res.status(messages[error.message] ? 409 : 500).json({ error: messages[error.message] || 'Unable to book the appointment.' });
  } finally {
    client.release();
  }
});

router.get('/my-appointments', authenticateToken, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT qa.*, qo.name AS office_name,
            DATE_FORMAT(qa.appointment_at, '%Y-%m-%d') AS date,
            DATE_FORMAT(qa.appointment_at, '%H:%i') AS time
     FROM queue_appointments qa
     JOIN queue_offices qo ON qo.id = qa.office_id
     WHERE qa.student_user_id = ? AND qa.status IN ('booked', 'checked_in')
     ORDER BY qa.appointment_at`,
    [req.user.id]
  );
  res.json(rows || []);
});

router.post('/my-appointments/:id/cancel', authenticateToken, async (req, res) => {
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [appointmentRows] = await client.query(
      `SELECT * FROM queue_appointments WHERE id = ? AND student_user_id = ? AND status IN ('booked', 'checked_in') FOR UPDATE`,
      [req.params.id, req.user.id]
    );
    const appointment = appointmentRows && appointmentRows[0];
    if (!appointment) return res.status(404).json({ error: 'Appointment not found or already cancelled.' });

    await client.query(`UPDATE queue_appointments SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?`, [appointment.id]);
    await client.query(`UPDATE queue_tickets SET status = 'cancelled' WHERE appointment_id = ? AND status IN ('waiting', 'called')`, [appointment.id]);
    await client.commit();
    signal(appointment.office_id);
    res.json({ message: 'Appointment cancelled successfully.', appointment });
  } catch (err) {
    try { await client.rollback(); } catch (_) {}
    res.status(500).json({ error: 'Unable to cancel appointment.' });
  } finally {
    client.release();
  }
});

router.post('/appointments/:id/check-in', authenticateToken, async (req, res) => {
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [appointmentRows] = await client.query(
      `SELECT qa.*, qo.code, qo.operating_hours, qo.name, qo.is_active
       FROM queue_appointments qa
       JOIN queue_offices qo ON qo.id = qa.office_id
       WHERE qa.id = ? AND qa.student_user_id = ? FOR UPDATE`,
      [req.params.id, req.user.id]
    );
    const appointment = appointmentRows && appointmentRows[0];
    if (!appointment || appointment.status !== 'booked') throw new Error('NOT_AVAILABLE');

    const [dateRows] = await client.query(`SELECT DATE_FORMAT(appointment_at, '%Y-%m-%d') AS date FROM queue_appointments WHERE id = ?`, [appointment.id]);
    if (dateRows[0].date !== today()) throw new Error('NOT_TODAY');

    const ticket = await issueTicket(client, {
      office: appointment,
      serviceName: appointment.service_name,
      visitorName: appointment.visitor_name,
      contactNumber: appointment.contact_number,
      studentId: req.user.id,
      source: 'appointment',
      appointmentId: appointment.id,
      isPriority: appointment.is_priority,
      priorityType: appointment.priority_type
    });
    await client.query(`UPDATE queue_appointments SET status = 'checked_in', checked_in_at = NOW() WHERE id = ?`, [appointment.id]);
    await client.commit();
    signal(appointment.office_id);
    res.status(201).json(ticket);
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    res.status(400).json({ error: error.message === 'NOT_TODAY' ? 'Appointments can only be checked in on their scheduled date.' : 'This appointment cannot be checked in.' });
  } finally {
    client.release();
  }
});

router.post('/tickets', optionalAuth, async (req, res) => {
  await ensureQueueSchema();
  const { office_id: officeId, service_name: serviceName, visitor_name: visitorName } = req.body;
  let p;
  try { p = priority(req.body); } catch (_) { return res.status(400).json({ error: 'Specify the priority group type.' }); }
  const [officeRows] = await pool.query('SELECT * FROM queue_offices WHERE id = ? AND is_active = TRUE', [officeId]);
  const office = officeRows && officeRows[0];
  if (!office) return res.status(404).json({ error: 'Office not found.' });
  if (office.is_paused && office.block_new_tickets) {
    return res.status(409).json({
      error: office.pause_reason ? `Queueing is paused: ${office.pause_reason}` : 'This office queue is currently paused and not accepting new walk-in tickets.'
    });
  }
  if (currentTime() < WALK_IN_OPEN || currentTime() >= WALK_IN_CLOSE) return res.status(400).json({ error: 'Walk-in tickets are available daily from 06:00 to 18:00 only.' });

  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [countRows] = await client.query(
      `SELECT COUNT(*) AS total FROM queue_tickets WHERE office_id = ? AND queue_date = ? AND source = 'walk_in'`,
      [officeId, today()]
    );
    if (Number(countRows[0].total) >= DAILY_WALK_IN_LIMIT) throw new Error('DAY_FULL');

    if (req.user?.id && req.user.role !== 'guest') {
      const [activeRows] = await client.query(
        `SELECT 1 FROM queue_tickets WHERE office_id = ? AND student_user_id = ? AND status IN ('waiting', 'called', 'serving') AND queue_date = ?`,
        [officeId, req.user.id, today()]
      );
      if (activeRows && activeRows.length) throw new Error('ACTIVE_TICKET');
    }

    const ticket = await issueTicket(client, { office, serviceName, visitorName, studentId: req.user?.id, isPriority: p.isPriority, priorityType: p.type });
    await client.commit();
    signal(officeId);
    res.status(201).json(ticket);
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    const messages = { DAY_FULL: 'Fully booked for today.', ACTIVE_TICKET: 'You already have an active ticket for this office today.' };
    res.status(messages[error.message] ? 409 : 500).json({ error: messages[error.message] || 'Unable to issue a ticket.' });
  } finally {
    client.release();
  }
});

router.get('/my-tickets/active/current', authenticateToken, async (req, res) => {
  await ensureQueueSchema();
  const qDate = today();
  const [rows] = await pool.query(
    `SELECT qt.id, qt.office_id, qt.ticket_number, qt.sequence_no, qt.queue_order, qt.status, qt.service_name, qt.source, qt.is_priority, qt.priority_type,
            qo.name AS office_name, qo.code AS office_code, qo.is_paused, qo.pause_reason
     FROM queue_tickets qt
     JOIN queue_offices qo ON qo.id = qt.office_id
     WHERE qt.student_user_id = ? AND qt.status IN ('waiting', 'called', 'serving') AND qt.queue_date = ?
     ORDER BY qt.created_at DESC LIMIT 1`,
    [req.user.id, qDate]
  );
  const current = rows && rows[0] ? rows[0] : null;
  if (current && current.status === 'waiting') {
    const [aheadRows] = await pool.query(
      `SELECT COUNT(*) AS ahead
       FROM queue_tickets
       WHERE office_id = ? AND queue_date = ? AND status = 'waiting'
         AND (queue_order < ? OR (queue_order = ? AND sequence_no < ?))`,
      [current.office_id, qDate, current.queue_order, current.queue_order, current.sequence_no]
    );
    current.queue_position = Number(aheadRows[0]?.ahead || 0) + 1;
  }
  res.json(current);
});

router.post('/my-tickets/:id/cancel', authenticateToken, async (req, res) => {
  const [checkRows] = await pool.query('SELECT * FROM queue_tickets WHERE id = ? AND student_user_id = ? AND status IN (\'waiting\', \'called\')', [req.params.id, req.user.id]);
  if (!checkRows || !checkRows[0]) return res.status(409).json({ error: 'This ticket can no longer be cancelled. Please ask the office for assistance.' });

  await pool.query(`UPDATE queue_tickets SET status = 'cancelled' WHERE id = ?`, [req.params.id]);
  signal(checkRows[0].office_id);
  res.json({ message: 'Queue ticket cancelled.', ticket: { ...checkRows[0], status: 'cancelled' } });
});

router.use('/manage', authenticateToken, requirePermission('queueing'));

router.get('/manage/offices', async (req, res) => {
  await ensureQueueSchema();
  const [rows] = await pool.query(
    isSuperadmin(req) ? 'SELECT * FROM queue_offices ORDER BY name' : 'SELECT * FROM queue_offices WHERE manager_user_id = ? OR manager_user_id IS NULL ORDER BY name',
    isSuperadmin(req) ? [] : [req.user.id]
  );
  res.json(rows || []);
});

router.get('/manage/offices/code/:code', async (req, res) => {
  await ensureQueueSchema();
  const [rows] = await pool.query(
    isSuperadmin(req)
      ? "SELECT id, name, code, is_paused, pause_reason, paused_at, block_new_tickets FROM queue_offices WHERE (code = UPPER(?) OR (code = 'OSA' AND UPPER(?) = 'OFFICEOFSTUD') OR (code = 'REG' AND UPPER(?) = 'REGISTRAR'))"
      : "SELECT id, name, code, is_paused, pause_reason, paused_at, block_new_tickets FROM queue_offices WHERE (code = UPPER(?) OR (code = 'OSA' AND UPPER(?) = 'OFFICEOFSTUD') OR (code = 'REG' AND UPPER(?) = 'REGISTRAR')) AND (manager_user_id = ? OR manager_user_id IS NULL)",
    isSuperadmin(req) ? [req.params.code, req.params.code, req.params.code] : [req.params.code, req.params.code, req.params.code, req.user.id]
  );
  if (!rows || !rows[0]) return res.status(404).json({ error: 'Office access denied.' });
  res.json(rows[0]);
});

router.post('/manage/offices', requireRole('superadmin'), async (req, res) => {
  const { name, code, manager_user_id: managerId } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Office name is required.' });
  const officeCode = String(code || '').trim() ? codeFor(code) : codeFor(name);
  const newId = uuidv4();
  try {
    await pool.query(
      `INSERT INTO queue_offices (id, name, code, manager_user_id, appointment_interval_minutes, appointment_capacity, operating_hours)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [newId, name.trim(), officeCode, managerId || null, APPOINTMENT_INTERVAL_MINUTES, JSON.stringify(DEFAULT_HOURS)]
    );
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: `Office code "${officeCode}" already exists. Please specify a unique code.` });
    }
    throw err;
  }
  const [createdRows] = await pool.query('SELECT * FROM queue_offices WHERE id = ?', [newId]);
  signal(newId);
  res.status(201).json(createdRows[0]);
});

router.delete('/manage/offices/:id', requireRole('superadmin'), async (req, res) => {
  const [checkRows] = await pool.query('SELECT id, name FROM queue_offices WHERE id = ?', [req.params.id]);
  if (!checkRows || !checkRows[0]) return res.status(404).json({ error: 'Office not found.' });
  await pool.query('DELETE FROM queue_offices WHERE id = ?', [req.params.id]);
  signal(req.params.id);
  res.json({ message: 'Office deleted.', office: checkRows[0] });
});

router.get('/manage/admins', requireRole('superadmin'), async (_req, res) => {
  const [rows] = await pool.query(`SELECT id, first_name, department FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY first_name`);
  res.json(rows || []);
});

router.get('/manage/offices/:id/tickets', async (req, res) => {
  await ensureQueueSchema();
  if (!await officeFor(req, req.params.id)) return res.status(403).json({ error: 'Office access denied.' });
  const [rows] = await pool.query(
    `SELECT qt.*, qa.appointment_at
     FROM queue_tickets qt
     LEFT JOIN queue_appointments qa ON qa.id = qt.appointment_id
     WHERE qt.office_id = ? AND qt.queue_date = ? AND qt.status NOT IN ('completed', 'cancelled')
     ORDER BY CASE qt.status WHEN 'serving' THEN 0 WHEN 'called' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END,
              qt.queue_order ASC,
              qt.sequence_no ASC,
              qt.id ASC`,
    [req.params.id, today()]
  );
  res.json(rows || []);
});

router.get('/manage/offices/:id/appointments', async (req, res) => {
  if (!await officeFor(req, req.params.id)) return res.status(403).json({ error: 'Office access denied.' });
  const [rows] = await pool.query(
    `SELECT qa.id, qa.status, qa.service_name, qa.is_priority, qa.priority_type,
            qa.visitor_name, qa.contact_number,
            DATE_FORMAT(qa.appointment_at, '%Y-%m-%d') AS date,
            DATE_FORMAT(qa.appointment_at, '%H:%i') AS time,
            u.first_name, u.last_name, u.role,
            qt.ticket_number, qt.status AS ticket_status
     FROM queue_appointments qa
     JOIN users u ON u.id = qa.student_user_id
     LEFT JOIN queue_tickets qt ON qt.appointment_id = qa.id
     WHERE qa.office_id = ?
       AND qa.status IN ('booked', 'checked_in')
       AND qa.appointment_at >= CURDATE()
     ORDER BY qa.appointment_at LIMIT 50`,
    [req.params.id]
  );
  res.json(rows || []);
});

router.post('/manage/appointments/:id/check-in', async (req, res) => {
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [appointmentRows] = await client.query(
      `SELECT qa.*, qo.code, qo.operating_hours, qo.name, qo.is_active
       FROM queue_appointments qa
       JOIN queue_offices qo ON qo.id = qa.office_id
       WHERE qa.id = ? FOR UPDATE`,
      [req.params.id]
    );
    const appointment = appointmentRows && appointmentRows[0];
    if (!appointment) throw new Error('NOT_FOUND');
    if (!await officeFor(req, appointment.office_id)) return res.status(403).json({ error: 'Office access denied.' });
    if (appointment.status !== 'booked') throw new Error('ALREADY_CHECKED_IN');

    const ticket = await issueTicket(client, {
      office: appointment,
      serviceName: appointment.service_name,
      visitorName: appointment.visitor_name,
      contactNumber: appointment.contact_number,
      studentId: appointment.student_user_id,
      source: 'appointment',
      appointmentId: appointment.id,
      isPriority: appointment.is_priority,
      priorityType: appointment.priority_type
    });
    await client.query(`UPDATE queue_appointments SET status = 'checked_in', checked_in_at = NOW() WHERE id = ?`, [appointment.id]);
    await client.commit();
    signal(appointment.office_id);
    res.status(201).json({ message: 'Admitted to live queue', ticket });
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    const errMap = { NOT_FOUND: 'Appointment not found.', ALREADY_CHECKED_IN: 'This appointment has already been checked in.' };
    res.status(400).json({ error: errMap[error.message] || 'Unable to admit appointment to queue.' });
  } finally {
    client.release();
  }
});

router.post('/manage/appointments/:id/decline', async (req, res) => {
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [appointmentRows] = await client.query(
      `SELECT qa.*, qo.name AS office_name,
              DATE_FORMAT(qa.appointment_at, '%Y-%m-%d') AS date,
              DATE_FORMAT(qa.appointment_at, '%H:%i') AS time
       FROM queue_appointments qa
       JOIN queue_offices qo ON qo.id = qa.office_id
       WHERE qa.id = ? FOR UPDATE`,
      [req.params.id]
    );
    const appointment = appointmentRows && appointmentRows[0];
    if (!appointment) throw new Error('NOT_FOUND');
    if (!await officeFor(req, appointment.office_id)) return res.status(403).json({ error: 'Office access denied.' });

    await client.query(`UPDATE queue_appointments SET status = 'cancelled', cancelled_at = NOW() WHERE id = ?`, [appointment.id]);
    await client.query(`UPDATE queue_tickets SET status = 'cancelled' WHERE appointment_id = ? AND status IN ('waiting', 'called')`, [appointment.id]);
    await client.commit();
    signal(appointment.office_id);

    await safeNotify('appointment declined', () =>
      notifyUser(pool, appointment.student_user_id, {
        title: 'Appointment Declined',
        message: `Your appointment for ${appointment.date} at ${appointment.time} (${appointment.office_name}) was declined by the office administration.`,
        type: 'queueing',
        link: buildDeepLink('queueing', { id: appointment.id, section: 'appointments' })
      })
    );

    res.json({ message: 'Appointment request declined.', appointment });
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    res.status(error.message === 'NOT_FOUND' ? 404 : 500).json({ error: error.message === 'NOT_FOUND' ? 'Appointment not found.' : 'Unable to decline appointment.' });
  } finally {
    client.release();
  }
});

router.delete('/manage/appointments/:id', async (req, res) => {
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [appointmentRows] = await client.query(
      `SELECT qa.* FROM queue_appointments qa WHERE qa.id = ? FOR UPDATE`,
      [req.params.id]
    );
    const appointment = appointmentRows && appointmentRows[0];
    if (!appointment) throw new Error('NOT_FOUND');
    if (!await officeFor(req, appointment.office_id)) return res.status(403).json({ error: 'Office access denied.' });

    await client.query(`UPDATE queue_tickets SET appointment_id = NULL WHERE appointment_id = ?`, [appointment.id]);
    await client.query(`DELETE FROM queue_appointments WHERE id = ?`, [appointment.id]);
    await client.commit();
    signal(appointment.office_id);

    res.json({ message: 'Appointment permanently deleted.' });
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    res.status(error.message === 'NOT_FOUND' ? 404 : 500).json({ error: error.message === 'NOT_FOUND' ? 'Appointment not found.' : 'Unable to delete appointment.' });
  } finally {
    client.release();
  }
});

router.post('/manage/offices/:id/schedule-closures', async (req, res) => {
  const office = await officeFor(req, req.params.id);
  const date = String(req.body?.date || '');
  if (!office) return res.status(403).json({ error: 'Office access denied.' });
  if (!validDate(date) || date < today()) return res.status(400).json({ error: 'Choose today or a future date.' });
  await pool.query(
    `INSERT IGNORE INTO queue_schedule_closures (office_id, schedule_date, closed_by_user_id) VALUES (?, ?, ?)`,
    [office.id, date, req.user.id]
  );
  signal(office.id);
  res.status(201).json({ message: 'Appointment schedule ended for the selected date.', date });
});

router.get('/manage/offices/:id/schedule-closures', async (req, res) => {
  const office = await officeFor(req, req.params.id);
  if (!office) return res.status(403).json({ error: 'Office access denied.' });
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(schedule_date, '%Y-%m-%d') AS schedule_date, created_at
     FROM queue_schedule_closures
     WHERE office_id = ? AND schedule_date >= CURDATE()
     ORDER BY schedule_date ASC`,
    [office.id]
  );
  res.json((rows || []).map(r => r.schedule_date));
});

router.delete('/manage/offices/:id/schedule-closures/:date', async (req, res) => {
  const office = await officeFor(req, req.params.id);
  const date = String(req.params.date || '');
  if (!office) return res.status(403).json({ error: 'Office access denied.' });
  if (!validDate(date)) return res.status(400).json({ error: 'Invalid date.' });
  await pool.query(
    `DELETE FROM queue_schedule_closures WHERE office_id = ? AND schedule_date = ?`,
    [office.id, date]
  );
  signal(office.id);
  res.json({ message: 'Appointment schedule reopened for the selected date.', date });
});

router.post('/manage/offices/:id/pause', async (req, res) => {
  await ensureQueueSchema();
  const office = await officeFor(req, req.params.id);
  if (!office) return res.status(403).json({ error: 'Office access denied.' });

  const isPaused = req.body?.is_paused === undefined ? !Boolean(office.is_paused) : Boolean(req.body.is_paused);
  const pauseReason = isPaused ? (String(req.body?.pause_reason || '').trim().slice(0, 255) || null) : null;
  const blockNewTickets = isPaused && (req.body?.block_new_tickets === true || req.body?.block_new_tickets === 'true') ? 1 : 0;

  if (isPaused) {
    await pool.query(
      `UPDATE queue_offices
       SET is_paused = 1, pause_reason = ?, paused_at = NOW(), paused_by = ?, block_new_tickets = ?
       WHERE id = ?`,
      [pauseReason, req.user.id, blockNewTickets, office.id]
    );
  } else {
    await pool.query(
      `UPDATE queue_offices
       SET is_paused = 0, pause_reason = NULL, paused_at = NULL, paused_by = NULL, block_new_tickets = 0
       WHERE id = ?`,
      [office.id]
    );
  }

  const [updatedRows] = await pool.query('SELECT * FROM queue_offices WHERE id = ?', [office.id]);
  signal(office.id);
  res.json(updatedRows[0]);
});

router.post('/manage/offices/:id/next', async (req, res) => {
  await ensureQueueSchema();
  const office = await officeFor(req, req.params.id);
  if (!office) return res.status(403).json({ error: 'Office access denied.' });
  const queueDate = today();
  const client = await pool.getConnection();
  try {
    await client.beginTransaction();
    const [lockedOfficeRows] = await client.query(`SELECT id, is_paused, pause_reason FROM queue_offices WHERE id = ? FOR UPDATE`, [office.id]);
    const lockedOffice = lockedOfficeRows && lockedOfficeRows[0];

    const [activeRows] = await client.query(
      `SELECT id, ticket_number, status FROM queue_tickets WHERE office_id = ? AND status IN ('called', 'serving') AND queue_date = ? ORDER BY queue_order ASC, sequence_no ASC FOR UPDATE`,
      [office.id, queueDate]
    );
    if (req.body?.action === 'skip') {
      if (!activeRows[0]) throw new Error('NO_ACTIVE');
      const endOrder = await allocateEndOrder(client, office.id, queueDate);
      await client.query(
        `UPDATE queue_tickets SET status = 'waiting', called_at = NULL, queue_positioned_at = NOW(3), queue_order = ? WHERE id = ?`,
        [endOrder, activeRows[0].id]
      );
      const [requeuedRows] = await client.query('SELECT * FROM queue_tickets WHERE id = ?', [activeRows[0].id]);
      await client.commit();
      signal(office.id);
      return res.json({ requeued_ticket: requeuedRows[0] });
    }

    if (lockedOffice && lockedOffice.is_paused) {
      throw new Error('QUEUE_PAUSED');
    }

    let completed = null;
    if (activeRows[0]) {
      await client.query(`UPDATE queue_tickets SET status = 'completed', completed_at = NOW() WHERE id = ?`, [activeRows[0].id]);
      const [compRows] = await client.query('SELECT * FROM queue_tickets WHERE id = ?', [activeRows[0].id]);
      completed = compRows[0];
    }

    const [nextRows] = await client.query(
      `SELECT qt.id
       FROM queue_tickets qt
       LEFT JOIN queue_appointments qa ON qa.id = qt.appointment_id
       WHERE qt.office_id = ? AND qt.status = 'waiting' AND qt.queue_date = ? AND (qt.source = 'walk_in' OR qa.appointment_at IS NULL OR qa.appointment_at <= NOW())
       ORDER BY qt.queue_order ASC, qt.sequence_no ASC, qt.id ASC
       LIMIT 1
       FOR UPDATE`,
      [office.id, queueDate]
    );

    if (!nextRows || !nextRows[0]) {
      await client.commit();
      signal(office.id);
      return res.json({ ticket: null, completed_ticket: completed });
    }

    await client.query(`UPDATE queue_tickets SET status = 'called', called_at = NOW() WHERE id = ?`, [nextRows[0].id]);
    const [ticketRows] = await client.query('SELECT * FROM queue_tickets WHERE id = ?', [nextRows[0].id]);
    const ticket = ticketRows[0];
    await client.commit();
    signal(office.id);

    await safeNotify('queue ticket called', () =>
      notifyUser(pool, ticket.student_user_id, {
        title: 'Ticket Called',
        message: `Queue ticket ${ticket.ticket_number} has been called. Please proceed to the office counter.`,
        type: 'queueing',
        link: buildDeepLink('queueing', { id: ticket.id })
      })
    );
    res.json({ ...ticket, completed_ticket: completed });
  } catch (error) {
    try { await client.rollback(); } catch (_) {}
    if (error.message === 'QUEUE_PAUSED') {
      return res.status(409).json({
        error: 'Queue is currently paused. Resume the queue before calling the next ticket.',
        code: 'QUEUE_PAUSED',
        pause_reason: office.pause_reason || null
      });
    }
    res.status(error.message === 'NO_ACTIVE' ? 409 : 500).json({ error: error.message === 'NO_ACTIVE' ? 'There is no active ticket to skip.' : 'Unable to update the queue.' });
  } finally {
    client.release();
  }
});

router.patch('/manage/tickets/:id', async (req, res) => {
  await ensureQueueSchema();
  const { status } = req.body;
  if (!['serving', 'skipped', 'completed', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
  const [ticketRows] = await pool.query('SELECT * FROM queue_tickets WHERE id = ?', [req.params.id]);
  const ticket = ticketRows && ticketRows[0];
  if (!ticket || !await officeFor(req, ticket.office_id)) return res.status(403).json({ error: 'Office access denied.' });
  if (status === 'serving' && ticket.status !== 'called') return res.status(409).json({ error: 'Only a called queue number can be marked in progress.' });

  if (status === 'skipped') {
    const client = await pool.getConnection();
    try {
      await client.beginTransaction();
      const qDate = ticket.queue_date instanceof Date
        ? new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(ticket.queue_date)
        : String(ticket.queue_date).slice(0, 10);
      const endOrder = await allocateEndOrder(client, ticket.office_id, qDate);
      await client.query(
        `UPDATE queue_tickets SET status = 'waiting', called_at = NULL, queue_positioned_at = NOW(3), queue_order = ? WHERE id = ?`,
        [endOrder, ticket.id]
      );
      await client.commit();
    } catch (err) {
      try { await client.rollback(); } catch (_) {}
      return res.status(500).json({ error: 'Unable to skip ticket.' });
    } finally {
      client.release();
    }
  } else {
    await pool.query(
      `UPDATE queue_tickets SET status = ?, completed_at = CASE WHEN ? = 'completed' THEN NOW() ELSE completed_at END WHERE id = ?`,
      [status, status, ticket.id]
    );
  }
  const [updatedRows] = await pool.query('SELECT * FROM queue_tickets WHERE id = ?', [ticket.id]);
  signal(ticket.office_id);
  res.json(updatedRows[0]);
});

module.exports = router;
