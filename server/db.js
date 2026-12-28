// 真实 SQLite 持久化层（Node 22 内置 node:sqlite，真实文件落盘，支持 ':memory:' 供测试）
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_RULES, DEFAULT_SEED_ACCOUNTS, buildDefaultTemplates, formatTime } from './seedData.js'

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, passwordHash: crypto.scryptSync(String(password), salt, 64).toString('hex') }
}

export function verifyPassword(password, user) {
  if (!user || !user.passwordHash || !user.salt) return false
  const actual = crypto.scryptSync(String(password), user.salt, 64)
  const expected = Buffer.from(user.passwordHash, 'hex')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

export function createDatabase({ dbPath }) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      userId INTEGER PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      passwordHash TEXT NOT NULL,
      salt TEXT NOT NULL,
      nickName TEXT NOT NULL,
      role TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rules (key TEXT PRIMARY KEY, json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS alarms (
      alarmId TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      ts INTEGER NOT NULL,
      acked INTEGER NOT NULL,
      recovered INTEGER NOT NULL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alarms_ts ON alarms(ts DESC);
    CREATE TABLE IF NOT EXISTS history_track (
      ts INTEGER NOT NULL,
      lng REAL NOT NULL,
      lat REAL NOT NULL,
      source TEXT NOT NULL,
      speedKmh REAL,
      battery REAL,
      mode TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_track_ts ON history_track(ts ASC);
    CREATE TABLE IF NOT EXISTS history_sensor (
      ts INTEGER NOT NULL,
      temperature REAL,
      json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sensor_ts ON history_sensor(ts ASC);
    CREATE TABLE IF NOT EXISTS logs (
      id TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      username TEXT,
      role TEXT,
      commandType TEXT,
      params TEXT,
      result TEXT,
      message TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_logs_ts ON logs(ts DESC);
  `)

  const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?')
  const setMetaStmt = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')

  const seedNow = Date.now()
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c
  if (userCount === 0) {
    const ins = db.prepare('INSERT INTO users (userId, username, passwordHash, salt, nickName, role) VALUES (?, ?, ?, ?, ?, ?)')
    for (const a of DEFAULT_SEED_ACCOUNTS) {
      const { salt, passwordHash } = hashPassword(a.password)
      ins.run(a.userId, a.username, passwordHash, salt, a.nickName, a.role)
    }
  }
  const ruleCount = db.prepare('SELECT COUNT(*) AS c FROM rules').get().c
  if (ruleCount === 0) {
    const ins = db.prepare('INSERT INTO rules (key, json) VALUES (?, ?)')
    for (const r of DEFAULT_RULES) ins.run(r.key, JSON.stringify(r))
  }
  const tplCount = db.prepare('SELECT COUNT(*) AS c FROM templates').get().c
  if (tplCount === 0) {
    const ins = db.prepare('INSERT INTO templates (id, json) VALUES (?, ?)')
    for (const t of buildDefaultTemplates(seedNow)) ins.run(String(t.id), JSON.stringify(t))
  }
  const existingCreatedAt = getMetaStmt.get('dbCreatedAt')?.value
  const dbCreatedAt = existingCreatedAt ? Number(existingCreatedAt) : seedNow
  if (!existingCreatedAt) setMetaStmt.run('dbCreatedAt', String(seedNow))

  const setMeta = (key, value) => setMetaStmt.run(key, String(value))
  const getMeta = (key, fallback = null) => {
    const row = getMetaStmt.get(key)
    return row ? row.value : fallback
  }

  const listUsers = () =>
    db.prepare('SELECT userId, username, passwordHash, salt, nickName, role FROM users ORDER BY userId ASC').all()
  const findUserByName = (username) =>
    db.prepare('SELECT userId, username, passwordHash, salt, nickName, role FROM users WHERE username = ?').get(String(username))
  const findUserById = (userId) =>
    db.prepare('SELECT userId, username, passwordHash, salt, nickName, role FROM users WHERE userId = ?').get(Number(userId))
  const updateUserRole = (userId, role) => {
    db.prepare('UPDATE users SET role = ? WHERE userId = ?').run(role, Number(userId))
    return findUserById(userId)
  }

  const listTemplates = () =>
    db.prepare('SELECT json FROM templates').all().map((r) => JSON.parse(r.json))
      .sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99) || String(a.id).localeCompare(String(b.id)))
  const findTemplate = (id) => {
    const r = db.prepare('SELECT json FROM templates WHERE id = ?').get(String(id))
    return r ? JSON.parse(r.json) : null
  }
  const saveTemplate = (tpl) => {
    db.prepare('INSERT INTO templates (id, json) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json').run(String(tpl.id), JSON.stringify(tpl))
    return tpl
  }
  const deleteTemplates = (ids) => {
    const del = db.prepare('DELETE FROM templates WHERE id = ?')
    for (const id of ids) del.run(String(id))
  }

  const getRules = () => db.prepare('SELECT json FROM rules').all().map((r) => JSON.parse(r.json))
  const saveRules = (rules) => {
    db.exec('DELETE FROM rules')
    const ins = db.prepare('INSERT INTO rules (key, json) VALUES (?, ?)')
    for (const r of rules) ins.run(r.key, JSON.stringify(r))
    return getRules()
  }

  const insertAlarm = (alarm) => {
    db.prepare('INSERT INTO alarms (alarmId, type, ts, acked, recovered, json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(alarm.alarmId, alarm.type, alarm.timestamp, alarm.acked ? 1 : 0, alarm.recovered ? 1 : 0, JSON.stringify(alarm))
  }
  const updateAlarm = (alarm) => {
    db.prepare('UPDATE alarms SET ts = ?, acked = ?, recovered = ?, json = ? WHERE alarmId = ?')
      .run(alarm.timestamp, alarm.acked ? 1 : 0, alarm.recovered ? 1 : 0, JSON.stringify(alarm), alarm.alarmId)
  }
  const listAlarms = (limit = 2000) =>
    db.prepare('SELECT json FROM alarms ORDER BY ts DESC LIMIT ?').all(limit).map((r) => JSON.parse(r.json))
  const countAlarms = () => db.prepare('SELECT COUNT(*) AS c FROM alarms').get().c

  const insertTrack = (row) =>
    db.prepare('INSERT INTO history_track (ts, lng, lat, source, speedKmh, battery, mode) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(row.ts, row.lng, row.lat, row.source, row.speedKmh, row.battery, row.mode)
  // 共用 SQL 内等步抽样：只在 JS 里计算行号下标（O(maxPoints) 整数内存），绝不用 .all() 把全表拉进内存
  const querySampledRows = ({ table, selectCols, from, to, maxPoints }) => {
    const cap = Math.min(10000, Math.max(2, Math.floor(Number(maxPoints) || 3000)))
    const cond = []
    const params = []
    if (from !== undefined) { cond.push('ts >= ?'); params.push(from) }
    if (to !== undefined) { cond.push('ts <= ?'); params.push(to) }
    const where = cond.length ? ' WHERE ' + cond.join(' AND ') : ''
    const total = Number(db.prepare(`SELECT COUNT(*) AS c FROM ${table}${where}`).get(...params).c)
    if (total === 0) return []
    if (total <= cap) {
      return db.prepare(`SELECT ${selectCols} FROM ${table}${where} ORDER BY ts ASC LIMIT ?`).all(...params, cap)
    }
    const pickSet = new Set()
    for (let i = 0; i < cap; i++) pickSet.add(Math.floor((i * (total - 1)) / (cap - 1)) + 1)
    const picks = Array.from(pickSet).sort((a, b) => a - b)
    const placeholders = picks.map(() => '?').join(',')
    const innerCols = selectCols === 'json' ? 'ts, json' : selectCols
    return db.prepare(`SELECT ${selectCols} FROM (SELECT ${innerCols}, ROW_NUMBER() OVER (ORDER BY ts ASC) AS rn FROM ${table}${where}) WHERE rn IN (${placeholders}) ORDER BY ts ASC`).all(...params, ...picks)
  }

  const queryTrack = (from, to, maxPoints = 3000) =>
    querySampledRows({ table: 'history_track', selectCols: 'ts, lng, lat, source, speedKmh, battery, mode', from, to, maxPoints })
  const countTrack = () => db.prepare('SELECT COUNT(*) AS c FROM history_track').get().c

  const insertSensor = (row) =>
    db.prepare('INSERT INTO history_sensor (ts, temperature, json) VALUES (?, ?, ?)').run(row.ts, row.temperature ?? null, JSON.stringify(row))
  const querySensor = (from, to, maxPoints = 3000) =>
    querySampledRows({ table: 'history_sensor', selectCols: 'json', from, to, maxPoints }).map((r) => JSON.parse(r.json))
  const pruneHistory = (olderThanMs) => {
    const cutoff = Number(olderThanMs)
    if (!Number.isFinite(cutoff)) return 0
    db.exec('BEGIN')
    try {
      const r1 = db.prepare('DELETE FROM history_track WHERE ts < ?').run(cutoff)
      const r2 = db.prepare('DELETE FROM history_sensor WHERE ts < ?').run(cutoff)
      db.exec('COMMIT')
      return Number(r1.changes || 0) + Number(r2.changes || 0)
    } catch (e) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      throw e
    }
  }
  const countSensor = () => db.prepare('SELECT COUNT(*) AS c FROM history_sensor').get().c

  const addLog = (entry) => {
    const ts = Number(entry.ts || entry.timestamp || Date.now())
    db.prepare('INSERT INTO logs (id, ts, username, role, commandType, params, result, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(entry.id || `LOG-${ts}-${crypto.randomBytes(3).toString('hex')}`, ts, entry.username || 'system', entry.role || 'system', entry.commandType || 'command', typeof entry.params === 'string' ? entry.params : JSON.stringify(entry.params ?? {}), entry.result || 'success', String(entry.message || '').slice(0, 500))
  }
  const listLogs = (limit = 500) =>
    db.prepare('SELECT id, ts, timestamp, username, role, commandType, params, result, message FROM (SELECT id, ts, ts AS timestamp, username, role, commandType, params, result, message FROM logs ORDER BY ts DESC LIMIT ?)').all(limit)
  const countLogs = () => db.prepare('SELECT COUNT(*) AS c FROM logs').get().c

  const stats = () => ({
    dbCreatedAt,
    users: listUsers().length,
    rules: getRules().length,
    templates: listTemplates().length,
    alarms: countAlarms(),
    track: countTrack(),
    sensor: countSensor(),
    logs: countLogs(),
  })

  const close = () => db.close()

  return {
    getMeta, setMeta, formatTime,
    listUsers, findUserByName, findUserById, updateUserRole,
    listTemplates, findTemplate, saveTemplate, deleteTemplates,
    getRules, saveRules,
    insertAlarm, updateAlarm, listAlarms, countAlarms,
    insertTrack, queryTrack, countTrack,
    insertSensor, querySensor, countSensor, pruneHistory,
    addLog, listLogs, countLogs, stats, close,
  }
}
