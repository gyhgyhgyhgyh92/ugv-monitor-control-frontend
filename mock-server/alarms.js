export class AlarmEngine {
  constructor(physics, scenario, store, broadcastWs) {
    this.physics = physics
    this.scenario = scenario
    this.store = store
    this.broadcastWs = broadcastWs || (() => {})
    this.rules = store.getRules()
    this.alarms = store.getAlarms()
    this.seq = 0
    this.timer = null
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => this.evaluateNow(), 400)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  ruleFor(key) {
    return this.rules.find((r) => (r.key || r.type) === key)
  }

  applyRule(key, condition, triggerValue, message) {
    const rule = this.ruleFor(key)
    if (!rule || rule.enabled === false) {
      this.recoverActive(key)
      return
    }
    if (condition) {
      const existing = this.alarms.find((a) => a.type === key && !a.acked && !a.recovered)
      if (existing) {
        existing.triggerValue = triggerValue
        existing.threshold = rule.threshold
        existing.unit = rule.unit
        existing.message = message || existing.message
        return
      }
      const now = Date.now()
      this.seq++
      const alarm = {
        alarmId: `ALM-${now.toString(36).toUpperCase()}-${this.seq}`,
        type: key,
        category: rule.label || key,
        severity: rule.severity || 'WARN',
        title: `${rule.label || key}告警`,
        message: message || `${rule.label || key}：触发值 ${triggerValue}${rule.unit || ''}（阈值 ${rule.threshold}${rule.unit || ''}）`,
        triggerValue,
        threshold: rule.threshold,
        unit: rule.unit,
        vehicleName: 'UGV-01 巡检无人车',
        acked: false,
        createdAt: new Date(now).toISOString(),
        timestamp: now,
        recovered: false,
      }
      this.alarms.unshift(alarm)
      if (this.alarms.length > 2000) this.alarms.length = 2000
      this.store.saveAlarms()
      this.broadcastWs({ type: 'alarm', data: alarm })
    } else {
      this.recoverActive(key)
    }
  }

  recoverActive(key) {
    let changed = false
    for (const a of this.alarms) {
      if (a.type === key && !a.recovered) {
        a.recovered = true
        changed = true
        this.broadcastWs({ type: 'alarm_update', data: a })
      }
    }
    if (changed) this.store.saveAlarms()
  }

  evaluateNow() {
    const p = this.physics
    const s = p.state

    this.applyRule(
      'offline',
      !!this.scenario.offline,
      this.scenario.offline ? 5000 : 0,
      `设备心跳超时超过阈值（模拟离线持续 5000ms > ${this.ruleFor('offline')?.threshold ?? 3000}ms）`
    )
    const batt = Number(s.batteryPct.toFixed(1))
    const battRule = this.ruleFor('low_battery')
    this.applyRule(
      'low_battery',
      !!battRule && battRule.enabled !== false && s.batteryPct < Number(battRule.threshold),
      batt,
      `当前电量 ${batt}% 低于阈值 ${battRule?.threshold ?? 20}%`
    )
    const spd = Number(p.speedKmh.toFixed(2))
    const spdRule = this.ruleFor('overspeed')
    this.applyRule(
      'overspeed',
      !!spdRule && spdRule.enabled !== false && spd > Number(spdRule.threshold),
      spd,
      `上报车速 ${spd}km/h 超过限速阈值 ${spdRule?.threshold ?? 12}km/h`
    )
    const distRule = this.ruleFor('obstacle_near')
    this.applyRule(
      'obstacle_near',
      !!distRule && distRule.enabled !== false && p.obstacleDistance < Number(distRule.threshold),
      p.obstacleDistance,
      `前方最近障碍物距离 ${p.obstacleDistance}m，小于安全阈值 ${distRule?.threshold ?? 0.8}m`
    )
    this.applyRule('loc_lost', !!s.localizationLost, s.localizationLost ? 1 : 0, '定位系统状态异常，车辆定位丢失')

    const temp = p.currentTemperature
    const recentAnomaly = Date.now() - p.lastAnomalyAt < 1200
    const tempRule = this.ruleFor('sensor_anomaly')
    const threshold = Number(tempRule?.threshold ?? 50)
    const tempInvalid = temp === null || !Number.isFinite(Number(temp)) || Number(temp) > threshold || Number(temp) < -30
    const sensorBad = recentAnomaly || tempInvalid
    const triggerVal = tempInvalid ? (temp === null ? 'null(NaN)' : Number(temp)) : recentAnomaly ? p.lastAnomalyValue : Number(Number(temp).toFixed(2))
    this.applyRule(
      'sensor_anomaly',
      !!tempRule && tempRule.enabled !== false && sensorBad,
      triggerVal,
      `传感器温度数据异常（当前帧 ${temperatureLabel(temp)}，阈值上限 ${threshold}℃）`
    )
  }

  setRules(nextRules) {
    if (!Array.isArray(nextRules)) return null
    const merged = []
    for (const r of nextRules) {
      if (!r || typeof r !== 'object') continue
      const key = r.key || r.type
      if (!key) continue
      const prev = this.ruleFor(key) || {}
      merged.push({
        ...prev,
        ...r,
        key,
        type: key,
        label: r.label || prev.label || key,
        enabled: r.enabled !== undefined ? !!r.enabled : prev.enabled !== false,
        threshold: Number.isFinite(Number(r.threshold)) ? Number(r.threshold) : Number(prev.threshold || 0),
        unit: r.unit !== undefined ? String(r.unit) : prev.unit || '',
        severity: r.severity === 'ERROR' ? 'ERROR' : r.severity === 'WARN' ? 'WARN' : prev.severity || 'WARN',
      })
    }
    if (!merged.length) return null
    this.rules = merged
    this.store.saveRules(merged)
    this.evaluateNow()
    return this.rules
  }

  ack(alarmId) {
    const alarm = this.alarms.find((a) => String(a.alarmId) === String(alarmId))
    if (!alarm) return null
    alarm.acked = true
    this.store.saveAlarms()
    this.broadcastWs({ type: 'alarm_update', data: alarm })
    return alarm
  }

  query(q = {}) {
    return this.alarms
      .filter((a) => {
        if (q.type && a.type !== q.type) return false
        if (q.category && a.category !== q.category) return false
        if (q.severity && a.severity.toUpperCase() !== String(q.severity).toUpperCase()) return false
        if (q.acked === 'true' || q.acked === true) {
          if (!a.acked) return false
        } else if (q.acked === 'false' || q.acked === false) {
          if (a.acked) return false
        }
        if (q.keyword) {
          const kw = String(q.keyword).toLowerCase()
          const hay = `${a.title} ${a.message} ${a.category} ${a.type} ${a.alarmId} ${a.triggerValue}`.toLowerCase()
          if (!hay.includes(kw)) return false
        }
        return true
      })
      .sort((a, b) => b.timestamp - a.timestamp)
  }
}

function temperatureLabel(temp) {
  if (temp === null || !Number.isFinite(Number(temp))) return 'null/NaN'
  return `${Number(temp).toFixed(1)}℃`
}
