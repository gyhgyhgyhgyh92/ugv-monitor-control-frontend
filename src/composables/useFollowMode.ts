import request from '@/api/request'
import { ref, computed } from 'vue'
import { ElMessage } from 'element-plus'
import { rosApi } from '@/api/ros'
import type { FollowModeType, DetectionTarget, YoloDetectionsMsg, YoloBBox } from '@/types'

// ===== ROS 话题名称常量（ROI/锁定已收口后端 REST，仅订阅检测框话题） =====
const TOPIC_YOLO_DETECTIONS = '/yolo_detections'

/**
 * 全局跟随模式状态（单例）
 *
 * 核心流程：
 *   1. Header 点击"一键跟随" → startFollow() → 弹出摄像头画面
 *   2. 用户在画面上框选目标 / 点击 YOLO 绿色标记 → 发送 ROI / lock 指令
 *   3. 选择跟随模式（平行/尾随/环绕） → 发送配置到后端
 *   4. 点击关闭 → stopFollow() → 停止跟随并清理所有状态
 */
const followActive = ref(false)
const followLoading = ref(false)

// ===== 图传画面尺寸（由 img @load 回调写入，用于 Canvas 坐标转换） =====
const streamNaturalWidth = ref(0)
const streamNaturalHeight = ref(0)

// ===== 目标扫描开关 =====
const scanEnabled = ref(false)

// ===== YOLO 检测结果列表 =====
const detections = ref<DetectionTarget[]>([])

// ===== 当前锁定目标 ID（null 表示未锁定） =====
const lockedTargetId = ref<number | null>(null)

// ===== 当前跟随模式 =====
const followMode = ref<FollowModeType>('trace')

// ===== 框选 ROI 状态（像素坐标，相对于画面） =====
const roiBox = ref<{ xMin: number; yMin: number; xMax: number; yMax: number } | null>(null)

// ===== ROS YOLO 订阅是否已激活 =====
let yoloSubscribed = false

export function useFollowMode() {

  // ===== 计算属性 =====
  const isLocked = computed(() => lockedTargetId.value !== null)

  const lockedTarget = computed(() => {
    if (lockedTargetId.value === null) return null
    return detections.value.find(d => d.id === lockedTargetId.value) ?? null
  })

  /** 跟随模式中文标签 */
  const followModeLabel = computed(() => {
    switch (followMode.value) {
      case 'parallel': return '平行跟随'
      case 'trace': return '尾随追踪'
      case 'orbit': return '环绕监视'
      default: return '尾随追踪'
    }
  })

  // ================================================================
  //  启动跟随
  // ================================================================
  async function startFollow(): Promise<boolean> {
    followLoading.value = true
    try {
      const data: any = await request({ url: '/api/follow/start', method: 'post', data: {}, silentError: true })

      if (data.ok) {
        followActive.value = true
        ElMessage.success(data.detail || '跟随模式已启动，请在画面上框选或点击目标')
        // 启动后自动开启目标扫描
        enableScan(true)
        return true
      } else {
        ElMessage.error(data.detail || '启动跟随失败')
        return false
      }
    } catch (err: any) {
      console.error('[FollowMode] 启动跟随请求失败:', err)
      ElMessage.error(err?.message || '启动跟随失败，请检查后端服务连接、权限或急停状态')
      return false
    } finally {
      followLoading.value = false
    }
  }

  // ================================================================
  //  停止跟随（清理所有状态）
  // ================================================================
  async function stopFollow(): Promise<void> {
    try {
      await request({ url: '/api/follow/stop', method: 'post', data: {}, silentError: true }).catch(() => {})
    } catch (err) {
      console.warn('[FollowMode] 停止跟随请求失败（后端可能已关闭）:', err)
    } finally {
      // 无论后端是否成功，前端都清理状态
      followActive.value = false
      followLoading.value = false
      scanEnabled.value = false
      detections.value = []
      lockedTargetId.value = null
      followMode.value = 'trace'
      roiBox.value = null
      streamNaturalWidth.value = 0
      streamNaturalHeight.value = 0
      unsubscribeYolo()
    }
  }

  // ================================================================
  //  目标扫描：订阅 /yolo_detections 话题
  // ================================================================
  function enableScan(enabled: boolean) {
    scanEnabled.value = enabled
    if (enabled) {
      subscribeYolo()
    } else {
      detections.value = []
      unsubscribeYolo()
    }
  }

  function subscribeYolo() {
    if (yoloSubscribed) return
    yoloSubscribed = true

    // 订阅 std_msgs/String（JSON payload），兼容模拟器和真实 YOLO 节点
    rosApi.subscribeTopic<{ data: string }>(
      TOPIC_YOLO_DETECTIONS,
      'std_msgs/msg/String',
      (msg) => {
        if (!msg || !msg.data) {
          detections.value = []
          return
        }
        try {
          const payload: YoloDetectionsMsg = JSON.parse(msg.data)
          if (!payload.detections || payload.detections.length === 0) {
            detections.value = []
            return
          }
          const result: DetectionTarget[] = []
          const len = payload.detections.length
          for (let i = 0; i < len; i++) {
            const box: YoloBBox = payload.detections[i]
            const conf = payload.confidences?.[i] ?? 0
            const clsId = payload.class_ids?.[i] ?? 0
            const clsName = payload.class_names?.[i] ?? `class_${clsId}`
            if (conf < 0.35) continue
            result.push({
              id: i,
              cx: (box.x_min + box.x_max) / 2,
              cy: (box.y_min + box.y_max) / 2,
              bbox: box,
              confidence: conf,
              classId: clsId,
              className: clsName,
            })
          }
          detections.value = result
        } catch (e) {
          console.warn('[FollowMode] YOLO 消息解析失败:', e)
        }
      }
    )
  }

  function unsubscribeYolo() {
    if (!yoloSubscribed) return
    yoloSubscribed = false
    rosApi.unsubscribeTopic(TOPIC_YOLO_DETECTIONS)
  }

  // ================================================================
  //  框选 ROI → 发送到后端
  // ================================================================
  // 全部跟随写操作只走带 RBAC 鉴权的后端 REST，由后端统一发布 ROS 话题；失败回滚本地状态不假报成功
  async function sendRoi(roi: { xMin: number; yMin: number; xMax: number; yMax: number }) {
    const prevRoi = roiBox.value
    const prevLock = lockedTargetId.value
    try {
      const res: any = await request({
        url: '/api/follow/roi',
        method: 'post',
        data: {
          x_min: roi.xMin,
          y_min: roi.yMin,
          x_max: roi.xMax,
          y_max: roi.yMax,
          image_width: streamNaturalWidth.value,
          image_height: streamNaturalHeight.value,
        },
        silentError: true,
      })
      if (res?.ok === false) throw new Error(res?.detail || '框选区域下发失败')
      roiBox.value = roi
      lockedTargetId.value = null
      ElMessage.success('目标区域已发送')
    } catch (err: any) {
      roiBox.value = prevRoi
      lockedTargetId.value = prevLock
      ElMessage.error(err?.message || '框选区域下发失败，请检查权限或急停状态')
    }
  }

  // ================================================================
  //  锁定目标 → 发送到后端
  // ================================================================
  async function lockTarget(target: DetectionTarget) {
    const prevLock = lockedTargetId.value
    try {
      const res: any = await request({
        url: '/api/follow/lock',
        method: 'post',
        data: {
          target_id: target.id,
          class_id: target.classId,
          class_name: target.className,
          bbox: target.bbox,
          confidence: target.confidence,
        },
        silentError: true,
      })
      if (res?.ok === false) throw new Error(res?.detail || '锁定目标失败')
      lockedTargetId.value = target.id
      ElMessage.success(`已锁定目标: ${target.className} (${Math.round(target.confidence * 100)}%)`)
    } catch (err: any) {
      lockedTargetId.value = prevLock
      ElMessage.error(err?.message || '锁定目标失败，请检查权限或急停状态')
    }
  }

  /** 解除锁定 */
  async function unlockTarget() {
    try {
      const res: any = await request({ url: '/api/follow/lock', method: 'post', data: { locked: false, target_id: -1 }, silentError: true })
      if (res?.ok === false) throw new Error(res?.detail || '解除锁定失败')
      lockedTargetId.value = null
      ElMessage.info('目标锁定已解除')
    } catch (err: any) {
      ElMessage.error(err?.message || '解除锁定失败')
    }
  }

  // ================================================================
  //  切换跟随模式 → 发送到后端
  // ================================================================
  async function setFollowMode(mode: FollowModeType) {
    const prev = followMode.value
    try {
      const res: any = await request({ url: '/api/follow/config', method: 'post', data: { mode }, silentError: true })
      if (res && res.code && Number(res.code) !== 200) throw new Error(res.msg || '模式切换失败')
      if (res?.ok === false) throw new Error(res.detail || '模式下发失败')
      followMode.value = mode
      const label = { parallel: '平行跟随', trace: '尾随追踪', orbit: '环绕监视' }[mode]
      ElMessage.info(`跟随模式: ${label}`)
    } catch (err: any) {
      followMode.value = prev
      ElMessage.error(err?.message || '跟随模式切换失败，请检查权限与连接状态')
    }
  }

  // ================================================================
  //  图片尺寸更新（由 FollowCameraPopup img @load 触发）
  // ================================================================
  function updateStreamSize(w: number, h: number) {
    streamNaturalWidth.value = w
    streamNaturalHeight.value = h
  }

  function setFollowLoading(v: boolean) {
    followLoading.value = v
  }

  return {
    // 基础状态
    followActive,
    followLoading,
    // 图传尺寸
    streamNaturalWidth,
    streamNaturalHeight,
    // 目标扫描
    scanEnabled,
    detections,
    // 锁定
    lockedTargetId,
    lockedTarget,
    isLocked,
    // 跟随模式
    followMode,
    followModeLabel,
    // 框选 ROI
    roiBox,
    // 方法
    startFollow,
    stopFollow,
    enableScan,
    sendRoi,
    lockTarget,
    unlockTarget,
    setFollowMode,
    updateStreamSize,
    setFollowLoading,
  }
}
