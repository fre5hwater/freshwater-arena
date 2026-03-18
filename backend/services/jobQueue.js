const { v4: uuidv4 } = require('uuid');

class JobQueue {
  constructor(db) {
    this.db = db;
  }

  create(type, payload) {
    const id = uuidv4().slice(0, 8);
    this.db.prepare(`
      INSERT INTO jobs (id, type, payload, status) VALUES (?, ?, ?, 'queued')
    `).run(id, type, JSON.stringify(payload));
    return id;
  }

  poll(type = null) {
    const query = type
      ? `SELECT * FROM jobs WHERE status = 'queued' AND type = ? ORDER BY created_at ASC LIMIT 1`
      : `SELECT * FROM jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT 1`;

    const job = type ? this.db.prepare(query).get(type) : this.db.prepare(query).get();
    if (!job) return null;

    this.db.prepare(`UPDATE jobs SET status = 'running', started_at = datetime('now') WHERE id = ?`).run(job.id);
    job.payload = JSON.parse(job.payload);
    return job;
  }

  complete(id, result) {
    this.db.prepare(`
      UPDATE jobs SET status = 'completed', result = ?, completed_at = datetime('now') WHERE id = ?
    `).run(JSON.stringify(result), id);
  }

  fail(id, error) {
    const job = this.db.prepare(`SELECT retries FROM jobs WHERE id = ?`).get(id);
    const retries = (job?.retries || 0) + 1;

    if (retries >= 3) {
      this.db.prepare(`UPDATE jobs SET status = 'failed', error = ?, retries = ? WHERE id = ?`).run(error, retries, id);
    } else {
      this.db.prepare(`UPDATE jobs SET status = 'queued', error = ?, retries = ? WHERE id = ?`).run(error, retries, id);
    }
  }

  getById(id) {
    const job = this.db.prepare(`SELECT * FROM jobs WHERE id = ?`).get(id);
    if (job && job.payload) job.payload = JSON.parse(job.payload);
    if (job && job.result) job.result = JSON.parse(job.result);
    return job;
  }

  pending(type = null) {
    const query = type
      ? `SELECT COUNT(*) as count FROM jobs WHERE status = 'queued' AND type = ?`
      : `SELECT COUNT(*) as count FROM jobs WHERE status = 'queued'`;
    return type ? this.db.prepare(query).get(type).count : this.db.prepare(query).get().count;
  }

  cleanup(olderThanDays = 7) {
    this.db.prepare(`
      DELETE FROM jobs WHERE status IN ('completed', 'failed') AND created_at < datetime('now', ?)
    `).run(`-${olderThanDays} days`);
  }
}

module.exports = JobQueue;
