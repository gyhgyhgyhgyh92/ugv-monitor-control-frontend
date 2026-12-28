// 真实告警规则引擎：只根据真实 ROS 遥测状态与数据新鲜度计算，绝不读取任何 scenario 假标志

export function computeTriggers({ store, bridgeConnected, estopActive, rules, now = Date.now() }) {
  const ruleMap = new Map(rules.map((r) => [r.key || r.type, r]))
  const out = {}
  const push = (key, active, triggerValue, message) => { out[key] = { active, triggerValue, message, rule: ruleMap.get(key) } }

  // 1. 离线：rosbridge 未连接超过阈值，或已收到过遥测但超过阈值未再收到真实数据
  const offlineRule = ruleMap.get('offline')
  const offThreshold = Number(offlineRule?.threshold ?? 3000)
  const silentMs = store.state.lastMsgAt > 0 ? now - store.state.lastMsgAt : (bridgeConnected ? now - (store.state.connectedSince || now) : offThreshold + 1)
  // 首帧遥测到达前视为启动接入期，不报离线；有过真实遥测后断流/断桥才判离线
  const isOffline = store.state.lastMsgAt > 0 && (!bridgeConnected || silentMs > offThreshold)
  push('offline', isOffline, Math.round(silentMs), `真实遥测数据流中断 ${Math.round(silentMs)}ms（阈值 ${offThreshold}ms，rosbridge ${bridgeConnected ? '已连接' : '未连接'}）`)

  // 2. 电量低
  const bRule = ruleMap.get('low_battery')
  const batt = store.batteryPct()
  const bTh = Number(bRule?.threshold ?? 20)
  const battValid = typeof batt === 'number' && Number.isFinite(batt)
  push('low_battery', battValid && batt < bTh, battValid ? Math.round(batt * 10) / 10 : 0, battValid ? `真实电池电量 ${Math.round(batt * 10) / 10}% 低于阈值 ${bTh}%` : '')

  // 3. 车速超限
  const sRule = ruleMap.get('overspeed')
  const spd = store.speedKmh()
  const sTh = Number(sRule?.threshold ?? 12)
  const spdThrottled = typeof spd === 'number' && Number.isFinite(spd)
  push('overspeed', spdThrottled && spd > sTh, Math.round(spd * 100) / 100, `真实车速 ${spd.toFixed(2)} km/h 超过阈值 ${sTh} km/h`)

  // 4. 障碍物距离过近
  const oRule = ruleMap.get('obstacle_near')
  const dist = store.obstacleDistance()
  const oTh = Number(oRule?.threshold ?? 0.8)
  const dValid = typeof dist === 'number' && Number.isFinite(dist)
  push('obstacle_near', dValid && dist < oTh, dValid ? Math.round(dist * 1000) / 1000 : 0, dValid ? `真实激光前方障碍物距离 ${dist.toFixed(3)}m 小于阈值 ${oTh}m` : '')

  // 5. 定位丢失
  const lRule = ruleMap.get('loc_lost')
  const locLost = !!store.state.localizationLost
  push('loc_lost', locLost, locLost ? 1 : 0, '定位状态反馈为丢失（localizationLost=true）')

  // 6. 传感器异常（温度超量程或非有限值）
  const tRule = ruleMap.get('sensor_anomaly')
  const temp = store.state.env.temperature
  const tTh = Number(tRule?.threshold ?? 50)
  const tBad = temp !== null && (typeof temp !== 'number' || !Number.isFinite(temp) || temp > tTh || temp < -30)
  const tVal = temp === null ? 'null(NaN)' : (Number.isFinite(Number(temp)) ? Number(Number(temp).toFixed(2)) : String(temp))
  push('sensor_anomaly', tBad, tVal, `真实环境温度数据异常（当前 ${tVal}，正常上限阈值 ${tTh}℃）`)

  for (const [k, v] of Object.entries(out)) {
    if (v.rule && v.rule.enabled === false) v.active = false
  }
  return out
}

export function createAlarmEngine({ db, store, getBridgeConnected, getEstopActive, broadcast, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
  let rules = db.getRules()
  let timer = null
  const activeInstances = new Map() // key -> alarm object currently active
  let seq = 0

  // 从数据库恢复未恢复的活跃告警索引（重启后不会因重启重复狂插同一未恢复告警）
  for (const a of db.listAlarms(500)) {
    if (!a.recovered && !activeInstances.has(a.type)) activeInstances.set(a.type, a)
  }

  function evaluateOnce(now = Date.now()) {
    const triggers = computeTriggers({ store, bridgeConnected: getBridgeConnected(), estopActive: getEstopActive(), rules, now })
    for (const [key, t] of Object.entries(triggers)) {
      const rule = t.rule
      if (!rule || rule.enabled === false) {
        const ex = activeInstances.get(key)
        if (ex) { ex.recovered = true; db.updateAlarm(ex); broadcast({ type: 'alarm_update', data: ex }); activeInstances.delete(key) }
        continue
      }
      if (t.active) {
        const existing = activeInstances.get(key)
        if (existing) {
          existing.triggerValue = t.triggerValue
          existing.message = t.message || existing.message
          existing.threshold = rule.threshold
          if (now - (existing._lastDbWrite || 0) > 2000) {
            existing._lastDbWrite = now
            db.updateAlarm(existing)
          }
        } else {
          seq++
          const alarm = {
            alarmId: `ALM-${now.toString(36).toUpperCase()}-${seq}`,
            type: key,
            category: rule.label || key,
            severity: rule.severity || 'WARN',
            title: `${rule.label || key}告警`,
            message: t.message || `${rule.label || key}：触发值 ${t.triggerValue}${rule.unit || ''}`,
            triggerValue: t.triggerValue,
            threshold: rule.threshold,
            unit: rule.unit || '',
            vehicleName: 'UGV-01 巡检无人车',
            acked: false,
            createdAt: new Date(now).toISOString(),
            timestamp: now,
            recovered: false,
          }
          activeInstances.set(key, alarm)
          db.insertAlarm(alarm)
          broadcast({ type: 'alarm', data: alarm })
        }
      } else {
        const existing = activeInstances.get(key)
        if (existing) {
          existing.recovered = true
          db.updateAlarm(existing)
          broadcast({ type: 'alarm_update', data: existing })
          activeInstances.delete(key)
        }
      }
    }
  }

  return {
    start() { if (!timer) { timer = setIntervalFn(() => evaluateOnce(), 400) } },
    stop() { if (timer) { clearIntervalFn(timer); timer = null } },
    evaluateOnce,
    getRules: () => rules,
    reloadRules(next) {
      if (!Array.isArray(next) || !next.length) return null
      const clean = []
      for (const r of next) {
        if (!r || typeof r !== 'object') continue
        const key = r.key || r.type
        if (!key) continue
        const prev = rules.find((p) => (p.key || p.type) === key) || {}
        clean.push({
          ...prev, ...r, key, type: key,
          label: r.label || prev.label || key,
          enabled: r.enabled !== undefined ? !!r.enabled : prev.enabled !== false,
          threshold: Number.isFinite(Number(r.threshold)) ? Number(r.threshold) : Number(prev.threshold || 0),
          unit: r.unit !== undefined ? String(r.unit) : (prev.unit || ''),
          severity: r.severity === 'ERROR' ? 'ERROR' : r.severity === 'WARN' ? 'WARN' : (prev.severity || 'WARN'),
        })
      }
      if (!clean.length) return null
      rules = clean
      db.saveRules(rules)
      evaluateOnce()
      return rules
    },
    ack(alarmId) {
      const all = db.listAlarms(2000)
      const found = all.find((a) => String(a.alarmId) === String(alarmId))
      if (!found) return null
      found.acked = true
      db.updateAlarm(found)
      broadcast({ type: 'alarm_update', data: found })
      return found
    },
    activeCount() {
      let n = 0
      for (const a of activeInstances.values()) if (!a.acked && !a.recovered) n++
      return n
    },
  }
}
