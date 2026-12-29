// SLAM 建图状态控制：官方 pause_new_measurements 为翻转开关，必须先读参数判定当前态并在翻转后复读确认
import fs from 'node:fs'

const GET_PARAMETERS_SRV = '/slam_toolbox/get_parameters'
const GET_PARAMETERS_TYPE = 'rcl_interfaces/srv/GetParameters'
const PAUSE_SRV = '/slam_toolbox/pause_new_measurements'
const PAUSE_TYPE = 'slam_toolbox/srv/Pause'
const SAVE_MAP_SRV = '/slam_toolbox/save_map'
const SAVE_MAP_TYPE = 'slam_toolbox/srv/SaveMap'

export async function readPausedMeasurements(rosClient) {
  if (typeof rosClient?.callService !== 'function') throw new Error('后端 ROS 服务客户端不可用')
  const res = await rosClient.callService(GET_PARAMETERS_SRV, GET_PARAMETERS_TYPE, { names: ['paused_new_measurements'] }, 6000)
  const values = res?.values
  if (!Array.isArray(values) || !values.length || typeof values[0]?.bool_value !== 'boolean') {
    throw new Error('读取 SLAM paused_new_measurements 参数响应异常')
  }
  return values[0].bool_value
}

export async function getMappingStatus(rosClient) {
  const paused = await readPausedMeasurements(rosClient)
  return { paused, mapping: !paused }
}

export async function setMappingPaused(rosClient, targetPaused) {
  if (typeof targetPaused !== 'boolean') throw new Error('targetPaused 必须为布尔值')
  const current = await readPausedMeasurements(rosClient)
  if (current !== targetPaused) {
    await rosClient.callService(PAUSE_SRV, PAUSE_TYPE, {}, 6000)
  }
  const verified = await readPausedMeasurements(rosClient)
  if (verified !== targetPaused) throw new Error('SLAM 建图暂停状态回读与目标不一致')
  return { paused: verified, mapping: !verified }
}

// 调用官方 /slam_toolbox/save_map 并核实落盘文件非空后才返回成功
export async function saveMapViaService(rosClient, absTargetBase, { fsImpl = fs, timeoutMs = 25000 } = {}) {
  if (typeof rosClient?.callService !== 'function') throw new Error('后端 ROS 服务客户端不可用')
  const res = await rosClient.callService(SAVE_MAP_SRV, SAVE_MAP_TYPE, { name: { data: absTargetBase } }, timeoutMs)
  const result = Number(res?.result)
  const pgmPath = absTargetBase + '.pgm'
  const yamlPath = absTargetBase + '.yaml'
  let filesOk = false
  try {
    filesOk = fsImpl.existsSync(pgmPath) && fsImpl.existsSync(yamlPath) && fsImpl.statSync(pgmPath).size > 0 && fsImpl.statSync(yamlPath).size > 0
  } catch { filesOk = false }
  return { ok: result === 0 && filesOk, result, pgmPath, yamlPath }
}
