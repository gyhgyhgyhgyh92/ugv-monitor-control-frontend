import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import type { MapInfo, MapBuffer, ActiveTool, DrawMode, DrawPoint, DrawLine, EditorMode, Wall, CustomPath, Poi, PlanPath, MapEditorPayload } from '@/types'
import * as mapApi from '@/api/map'
import { parsePointCloud2, projectTo2D, laserScanToMapPoints, parseLivoxCustomMsg } from '@/utils/pointCloudParser'
import { useRobotStore } from '@/pinia/robot'

export const useMapStore = defineStore('map', () => {
  const currentMap = ref<MapInfo>({
    name: '未连接',
    width: 0,
    height: 0,
    resolution: 0.05,
    origin: { x: 0, y: 0, theta: 0 },
    occupied: [],
    data: [],
  })
  const activeTool = ref<ActiveTool>('map')
  // “地图”一级菜单下的二级子页面：编辑地图 / 地图信息 / 连接状态
  const currentMapTab = ref<'edit' | 'info' | 'connection'>('edit')
  // “建图”一级菜单下的二级子页面：地图控制 / 地图管理 / 实时控制
  const currentMappingTab = ref<'settings' | 'manage' | 'control'>('settings')
  // SLAM 默认持续建图（VM 启动即 mapping）；进入工作台后以 GET /api/slam/mapping 真实回执同步
  const mapping = ref(true)
  const mappingStateLoaded = ref(false)
  // 正在预览历史磁盘地图快照（预览期间不被实时 /map 回灌覆盖）
  const viewingSnapshot = ref(false)
  const localizationReady = ref(false)
  const zoom = ref(1)
  const offset = ref({ x: 0, y: 0 })
  // 磁盘地图名称列表：由后端 GET /api/maps 真实磁盘文件填充，刷新页面不丢失
  const savedMaps = ref<string[]>([])
  const mapSource = ref<'local' | 'ros'>('local')

  const drawMode = ref<DrawMode>('none')
  const drawPoints = ref<DrawPoint[]>([])
  const drawLines = ref<DrawLine[]>([])
  const tempLinePoints = ref<{ x: number; y: number }[]>([])
  const mapDirty = ref(true)
  const pointCloudData = ref<{ x: number; y: number; z: number; intensity?: number }[]>([])
  const pointCloudDirty = ref(false)
  /** 点云渲染参数（对应点云密度调节、点大小、透明度，由 PointCloudSettings 修改） */
  const pointSize = ref(2)
  const pointOpacity = ref(0.9)
  const pointMaxPoints = ref(5000)
  const pointCloud2DCount = ref(0)
  const rawPointCloudPoints = ref<{ x: number; y: number; z: number }[]>([])

  function setPointCloudSettings(settings: { pointSize?: number; maxPoints?: number; opacity?: number }) {
    if (typeof settings.pointSize === 'number') pointSize.value = settings.pointSize
    if (typeof settings.maxPoints === 'number') pointMaxPoints.value = Math.max(100, Math.round(settings.maxPoints))
    if (typeof settings.opacity === 'number') pointOpacity.value = Math.max(0.1, Math.min(1, settings.opacity))
    pointCloudDirty.value = true
  }
  const pointCloud3DData = ref<Float32Array | null>(null)

  // ===== 多图层：Nav2 全局 / 局部路径（ROS 米坐标）=====
  const globalPlan = ref<PlanPath>({ poses: [] })
  const localPlan = ref<PlanPath>({ poses: [] })
  const planDirty = ref(false)

  function setGlobalPlan(msg: any) {
    globalPlan.value = parsePlan(msg)
    planDirty.value = true
  }
  function setLocalPlan(msg: any) {
    localPlan.value = parsePlan(msg)
    planDirty.value = true
  }
  function parsePlan(msg: any): PlanPath {
    try {
      const poses = (msg?.poses || []) as any[]
      return {
        poses: poses.map((p) => {
          const pos = p?.pose?.position || p?.position || { x: 0, y: 0 }
          const o = p?.pose?.orientation || p?.orientation || { z: 0 }
          const theta = Math.atan2(2 * (o.w || 1) * (o.z || 0), 1 - 2 * ((o.z || 0) * (o.z || 0)))
          return { x: pos.x, y: pos.y, theta: theta * 180 / Math.PI }
        }),
      }
    } catch {
      return { poses: [] }
    }
  }

  // ===== 地图编辑器：禁行区 / 虚拟墙 / 轨迹 / POI =====
  const editorMode = ref<EditorMode>('none')
  const walls = ref<Wall[]>([])
  const customPaths = ref<CustomPath[]>([])
  const pois = ref<Poi[]>([])
  const tempWallPoints = ref<{ x: number; y: number }[]>([])
  const tempPathPoints = ref<{ x: number; y: number }[]>([])
  const editorDirty = ref(false)

  function setEditorMode(mode: EditorMode) {
    editorMode.value = mode
    tempWallPoints.value = []
    tempPathPoints.value = []
  }

  function addWall(wall: Wall) {
    walls.value.push(wall)
    editorDirty.value = true
  }
  function addCustomPath(path: CustomPath) {
    customPaths.value.push(path)
    editorDirty.value = true
  }
  function addPoi(poi: Poi) {
    pois.value.push(poi)
    editorDirty.value = true
  }
  function clearEditor() {
    walls.value = []
    customPaths.value = []
    pois.value = []
    tempWallPoints.value = []
    tempPathPoints.value = []
    editorMode.value = 'none'
    editorDirty.value = true
  }

  function exportEditorJson(): MapEditorPayload {
    return {
      virtual_walls: walls.value.map((w) => ({ ...w, points: [...w.points] })),
      custom_paths: customPaths.value.map((p) => ({ ...p, points: [...p.points] })),
      pois: pois.value.map((p) => ({ ...p })),
    }
  }

  /** 保存图层标注到后端磁盘文件（不再向无人订阅的 /map_editor/update 话题空发）。 */
  async function publishMapEditor() {
    const payload = exportEditorJson()
    const res: any = await mapApi.saveMapAnnotations(payload)
    return res?.data || payload
  }

  async function loadEditorAnnotations() {
    const res: any = await mapApi.getMapAnnotations()
    const d = res?.data || {}
    if (Array.isArray(d.virtual_walls)) walls.value = d.virtual_walls as Wall[]
    if (Array.isArray(d.custom_paths)) customPaths.value = d.custom_paths as CustomPath[]
    if (Array.isArray(d.pois)) pois.value = d.pois as Poi[]
  }

  // Int8Array 直接存 OccupancyGrid 语义值（-1 未知 / 0..100），避免 Uint8Array 把 -1 变 255 后被写盘误判为障碍
  const mapBuffer = ref<MapBuffer>({
    data: new Int8Array(0),
    width: 0,
    height: 0,
    resolution: 0.05,
    originX: 0,
    originY: 0,
  })
  const mapBufferDirty = ref(false)

  // ===== 地图手绘编辑（画笔/橡皮擦 修补 OccupancyGrid）=====
  // mapEditTool: 'none' | 'pencil'(墙壁/障碍=100) | 'eraser'(擦除噪点/空闲=0)
  const mapEditTool = ref<'none' | 'pencil' | 'eraser'>('none')
  // 笔刷直径（单位：栅格像素），1 / 3 / 5
  const brushSize = ref<number>(3)
  // 撤销栈：每一笔记录被修改像素的「索引 + 旧值」
  const undoStack = ref<{ i: number; v: number }[][]>([])
  let currentStroke: { i: number; v: number }[] = []

  const mapEditActive = computed(() => mapEditTool.value !== 'none')
  const canUndoMap = computed(() => undoStack.value.length > 0)

  // 状态锁：正在手绘编辑地图时，拦截 ROS /map 话题的自动重绘，防止覆盖画板。
  const isEditingMap = ref(false)
  // 短暂的重载窗口锁：保存成功后等待小车 map_server 重新加载新地图期间，
  // 也拦截旧地图的回灌，避免保存瞬间被旧帧覆盖。保存成功后由调用方释放。
  const mapReloading = ref(false)

  function setMapEditTool(t: 'none' | 'pencil' | 'eraser') {
    mapEditTool.value = t
    // 状态锁：选了画笔/橡皮擦 -> 锁住话题重绘；切回 none -> 释放锁
    isEditingMap.value = t !== 'none'
    // 关闭编辑时丢弃未提交的一笔
    if (t === 'none') currentStroke = []
  }

  function beginMapStroke() {
    currentStroke = []
  }

  // 直接修改底层栅格数组：铅笔写 100（障碍），橡皮写 0（空闲）。
  // 重复值不写、同一笔内每索引只记录一次旧值，便于精确撤销。
  function paintCell(i: number, value: number) {
    const buf = mapBuffer.value
    if (i < 0 || i >= buf.data.length) return
    const old = buf.data[i]
    if (old === value) return
    if (!currentStroke.some((s) => s.i === i)) currentStroke.push({ i, v: old })
    buf.data[i] = value
    mapBufferDirty.value = true
    mapDirty.value = true
  }

  function endMapStroke() {
    if (currentStroke.length) undoStack.value.push(currentStroke)
    currentStroke = []
  }

  function undoMapEdit() {
    const stroke = undoStack.value.pop()
    if (!stroke) return
    const buf = mapBuffer.value
    for (const s of stroke) {
      if (s.i >= 0 && s.i < buf.data.length) buf.data[s.i] = s.v
    }
    mapBufferDirty.value = true
    mapDirty.value = true
  }

  // 将修补后的栅格数组 + 元数据发送给后端写入独立 PGM/YAML 快照；不抢占实时 SLAM /map
  async function saveEditedMap() {
    const buf = mapBuffer.value
    if (!buf.width || !buf.height) throw new Error('地图数据为空，无法保存')
    const payload = {
      width: buf.width,
      height: buf.height,
      resolution: buf.resolution,
      origin: { x: buf.originX, y: buf.originY },
      data: Array.from(buf.data),
    }
    const res: any = await mapApi.saveEditedGridMap(payload)
    if (!res || (res.code && Number(res.code) !== 200)) throw new Error(res?.msg || '保存修补地图失败')

    mapReloading.value = true
    isEditingMap.value = false
    setTimeout(() => { mapReloading.value = false }, 1500)
    return res
  }

  function finishMapReload() {
    mapReloading.value = false
  }

  /** 恢复接收新扫描建图（真实后端回执确认后才改状态，绝不本地假成功）。 */
  async function startMapping(): Promise<boolean> {
    const res: any = await mapApi.setMappingState('start')
    if (!res || typeof res.data?.mapping !== 'boolean') throw new Error(res?.msg || '继续建图未收到有效回执')
    mapping.value = res.data.mapping
    mappingStateLoaded.value = true
    return mapping.value
  }

  /** 暂停接收新扫描建图（停止新激光入图），回执确认后冻结画布。 */
  async function stopMapping(): Promise<boolean> {
    const res: any = await mapApi.setMappingState('stop')
    if (!res || typeof res.data?.mapping !== 'boolean') throw new Error(res?.msg || '暂停建图未收到有效回执')
    mapping.value = res.data.mapping
    mappingStateLoaded.value = true
    drawMode.value = 'none'
    tempLinePoints.value = []
    return !mapping.value
  }

  /** 从后端同步真实 SLAM 建图暂停状态（进入工作台或重连后调用）。 */
  async function refreshMappingState() {
    try {
      const res: any = await mapApi.getMappingState()
      if (typeof res?.data?.mapping === 'boolean') {
        mapping.value = res.data.mapping
        mappingStateLoaded.value = true
      }
    } catch { /* 查询失败保留当前已知状态，不弹假成功 */ }
  }

  /** 从后端磁盘目录拉取真实已保存地图名称列表。 */
  async function fetchSavedMaps() {
    const res: any = await mapApi.listMaps()
    const rows = Array.isArray(res?.data) ? res.data : []
    savedMaps.value = rows.map((m: any) => String(m?.name || '')).filter(Boolean)
    return savedMaps.value
  }

  function setDrawMode(mode: DrawMode) {
    drawMode.value = mode
    if (mode !== 'line') {
      tempLinePoints.value = []
    }
  }

  // 激活“地图”一级页面并切换到指定二级子页面
  function setMapTab(tab: 'edit' | 'info' | 'connection') {
    activeTool.value = 'map'
    currentMapTab.value = tab
  }

  // 激活“建图”一级页面并切换到指定二级子页面
  function setMappingTab(tab: 'settings' | 'manage' | 'control') {
    activeTool.value = 'mapping'
    currentMappingTab.value = tab
  }

  function addDrawPoint(x: number, y: number) {
    const point: DrawPoint = {
      id: 'dp' + Date.now(),
      x,
      y,
    }
    drawPoints.value.push(point)
    return point
  }

  function deleteDrawPoint(id: string) {
    drawPoints.value = drawPoints.value.filter((p) => p.id !== id)
  }

  function clearDrawPoints() {
    drawPoints.value = []
  }

  function addLinePoint(x: number, y: number) {
    tempLinePoints.value.push({ x, y })
  }

  function finishDrawLine() {
    if (tempLinePoints.value.length >= 2) {
      const line: DrawLine = {
        id: 'dl' + Date.now(),
        points: [...tempLinePoints.value],
      }
      drawLines.value.push(line)
    }
    tempLinePoints.value = []
  }

  function cancelDrawLine() {
    tempLinePoints.value = []
  }

  function deleteDrawLine(id: string) {
    drawLines.value = drawLines.value.filter((l) => l.id !== id)
  }

  function clearDrawLines() {
    drawLines.value = []
    tempLinePoints.value = []
  }

  function clearAllDrawings() {
    drawPoints.value = []
    drawLines.value = []
    tempLinePoints.value = []
  }

  /** 保存当前 SLAM 地图到磁盘（由后端调官方 /slam_toolbox/save_map 确认落盘后才成功）。 */
  async function saveMap(name: string, overwrite = false): Promise<boolean> {
    const res: any = await mapApi.saveMapFile(name, overwrite)
    if (!res || res.data?.ok === false) throw new Error(res?.msg || '地图保存失败')
    try {
      await fetchSavedMaps()
    } catch {
      if (!savedMaps.value.includes(name)) savedMaps.value = [...savedMaps.value, name]
    }
    return true
  }

  /** 删除磁盘地图文件（后端鉴权与防路径穿越），同步刷新列表。 */
  async function deleteMap(name: string): Promise<boolean> {
    await mapApi.deleteMapFile(name)
    try {
      await fetchSavedMaps()
    } catch {
      savedMaps.value = savedMaps.value.filter((m) => m !== name)
    }
    if (viewingSnapshot.value && currentMap.value.name === name) returnToLiveMap()
    return true
  }

  /** 加载历史磁盘地图到画布预览（不中断后台 SLAM、不改变控制坐标系）。 */
  async function loadMap(name: string): Promise<boolean> {
    const res: any = await mapApi.getMapFile(name)
    const d = res?.data
    if (!d || !d.width || !d.height || !Array.isArray(d.data)) throw new Error('历史地图数据格式异常')
    applyGridToState(
      name,
      Number(d.width),
      Number(d.height),
      Number(d.resolution) || 0.05,
      Number(d.origin?.x) || 0,
      Number(d.origin?.y) || 0,
      Number(d.origin?.theta) || 0,
      d.data,
    )
    viewingSnapshot.value = true
    return true
  }

  function localize() {
    localizationReady.value = true
  }

  let lastLivePayload: { width: number; height: number; resolution: number; originX: number; originY: number; theta: number; data: number[] } | null = null

  /** 退出历史快照预览并立即回到最新实时地图（后续实时 /map 帧继续正常回灌）。 */
  function returnToLiveMap() {
    viewingSnapshot.value = false
    if (lastLivePayload) {
      const p = lastLivePayload
      applyGridToState('ros_map', p.width, p.height, p.resolution, p.originX, p.originY, p.theta, p.data)
    } else {
      mapBufferDirty.value = true
    }
  }

  function normalizeGridCell(raw: unknown): number {
    const n = Number(raw)
    // rosbridge base64 解码下 int8 -1 表现为字节 255；统一归一化为 -1
    if (!Number.isFinite(n) || n === 255 || n < -1 || n > 100) return -1
    return Math.round(n)
  }

  function applyGridToState(name: string, width: number, height: number, resolution: number, originX: number, originY: number, theta: number, rawData: ArrayLike<number>) {
    const totalPixels = width * height
    const occupied: boolean[][] = []
    const mapData: number[][] = []
    const buf = new Int8Array(totalPixels)
    for (let y = 0; y < height; y++) {
      const occupiedRow: boolean[] = []
      const dataRow: number[] = []
      for (let x = 0; x < width; x++) {
        const index = y * width + x
        const value = normalizeGridCell(rawData[index])
        buf[index] = value
        occupiedRow.push(value >= 50)
        dataRow.push(value)
      }
      occupied.push(occupiedRow)
      mapData.push(dataRow)
    }

    currentMap.value = {
      name,
      width,
      height,
      resolution,
      origin: { x: originX, y: originY, theta },
      occupied,
      data: mapData,
    }
    mapBuffer.value = { data: buf, width, height, resolution, originX, originY }
    mapBufferDirty.value = true
    mapSource.value = 'ros'
    mapDirty.value = true
  }

  function updateMapFromRos(message: any) {
    // 历史快照预览或暂停建图期间冻结画布，不被 /map 心跳重发覆盖
    if (!message || viewingSnapshot.value || !mapping.value) return

    const info = message.info || message
    const data = message.data
    if (!data) return

    const width = info.width || 500
    const height = info.height || 500
    const resolution = info.resolution || 0.1

    let originX = 0
    let originY = 0
    let theta = 0

    if (info.origin) {
      if (info.origin.position) {
        originX = info.origin.position.x || 0
        originY = info.origin.position.y || 0
      } else if (typeof info.origin.x === 'number') {
        originX = info.origin.x
        originY = info.origin.y || 0
      }
      if (info.origin.orientation) {
        theta = info.origin.orientation.z ? Math.asin(info.origin.orientation.z) * 2 : 0
      }
    }

    let decodedData: number[] = []
    if (typeof data === 'string') {
      try {
        const binaryStr = atob(data)
        decodedData = Array.from(binaryStr).map(c => c.charCodeAt(0))
      } catch {
        console.error('[Map] Failed to decode base64 map data')
        return
      }
    } else if (Array.isArray(data) || ArrayBuffer.isView(data)) {
      decodedData = Array.from(data as ArrayLike<number>)
    } else {
      console.error('[Map] Unsupported map data format:', typeof data)
      return
    }

    lastLivePayload = { width, height, resolution, originX, originY, theta, data: decodedData }
    applyGridToState('ros_map', width, height, resolution, originX, originY, theta, decodedData)
  }

  let lastPointCloudUpdate = 0
  function updatePointCloudFromRos(message: any) {
    const now = Date.now()
    if (now - lastPointCloudUpdate < 100) return
    lastPointCloudUpdate = now
    
    
    const parsed = parsePointCloud2(message)
    
    
    if (parsed.points.length > 0) {
      const max3DPoints = 8000
      const step = Math.ceil(parsed.points.length / max3DPoints)
      
      
      const projected = projectTo2D(parsed.points, currentMap.value.origin, currentMap.value.resolution)
      const max2DPoints = pointMaxPoints.value
      const step2D = Math.ceil(projected.length / max2DPoints)
      const sampled2D = projected.filter((_, i) => i % step2D === 0)
      pointCloudData.value = sampled2D
      pointCloud2DCount.value = sampled2D.length
      rawPointCloudPoints.value = parsed.points.filter((p) => isFinite(p.x) && isFinite(p.y))
      pointCloudDirty.value = true

      const pos = new Float32Array(Math.min(max3DPoints, parsed.points.length) * 3)
      let valid = 0
      let minY = Infinity
      
      for (let i = 0; i < parsed.points.length; i += step) {
        const p = parsed.points[i]
        if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.z)) continue
        
        const yVal = p.z
        if (yVal < minY) minY = yVal
        
        pos[valid * 3] = p.x
        pos[valid * 3 + 1] = yVal
        pos[valid * 3 + 2] = -p.y
        valid++
        
        if (valid >= max3DPoints) break
      }
      
      
      if (valid > 0) {
        const offset = -minY + 0.0
        for (let i = 0; i < valid; i++) {
          pos[i * 3 + 1] += offset
        }
        const result = pos.slice(0, valid * 3)
        pointCloud3DData.value = result
      }
    }
  }

  // ===== 激光雷达 LaserScan → 2D 点云（按机器人位姿投影到地图坐标系）=====
  let lastScanUpdate = 0
  function updateScanFromRos(message: any) {
    const now = Date.now()
    if (now - lastScanUpdate < 100) return
    lastScanUpdate = now

    const robot = useRobotStore()
    // robot.status.theta 在 store 中按度存（sensor 适配层赋值角度），统一在此换算为弧度再传给纯函数
    const thetaRad = ((Number(robot.status.theta) || 0) * Math.PI) / 180
    const pts = laserScanToMapPoints(message, { x: robot.status.x, y: robot.status.y, theta: thetaRad })
    if (pts.length > 0) {
      const projected = projectTo2D(pts, currentMap.value.origin, currentMap.value.resolution)
      const max2DPoints = pointMaxPoints.value
      const step2D = Math.max(1, Math.ceil(projected.length / max2DPoints))
      const sampled = projected.filter((_, i) => i % step2D === 0)
      pointCloudData.value = sampled
      pointCloud2DCount.value = sampled.length
      rawPointCloudPoints.value = pts.map((p) => ({ x: p.x, y: p.y, z: p.z }))
      pointCloudDirty.value = true
    }
  }

  let lastLivoxUpdate = 0
  function updateLivoxPointCloud(message: any) {
    const now = Date.now()
    if (now - lastLivoxUpdate < 100) return
    lastLivoxUpdate = now


    const parsed = parseLivoxCustomMsg(message)

    if (parsed.points.length > 0) {
      const max3DPoints = 8000
      const step = Math.ceil(parsed.points.length / max3DPoints)

      const projected = projectTo2D(parsed.points, currentMap.value.origin, currentMap.value.resolution)
      const max2DPoints = pointMaxPoints.value
      const step2D = Math.ceil(projected.length / max2DPoints)
      const sampled2D = projected.filter((_, i) => i % step2D === 0)
      pointCloudData.value = sampled2D
      pointCloudDirty.value = true

      const pos = new Float32Array(Math.min(max3DPoints, parsed.points.length) * 3)
      let valid = 0
      let minY = Infinity

      for (let i = 0; i < parsed.points.length; i += step) {
        const p = parsed.points[i]
        if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.z)) continue

        const yVal = p.z
        if (yVal < minY) minY = yVal

        pos[valid * 3] = p.x
        pos[valid * 3 + 1] = yVal
        pos[valid * 3 + 2] = -p.y
        valid++

        if (valid >= max3DPoints) break
      }

      if (valid > 0) {
        const offset = -minY + 0.0
        for (let i = 0; i < valid; i++) {
          pos[i * 3 + 1] += offset
        }
        const result = pos.slice(0, valid * 3)
        pointCloud3DData.value = result
      }
    }
  }

  function clearPointCloud() {
    pointCloudData.value = []
    pointCloudDirty.value = true
    pointCloud3DData.value = null
  }

  function isPointInMap(x: number, y: number): boolean {
    const map = currentMap.value
    const maxX = map.origin.x + map.width * map.resolution
    const maxY = map.origin.y + map.height * map.resolution
    return x >= map.origin.x && x <= maxX && y >= map.origin.y && y <= maxY
  }

  function getMapBounds() {
    const map = currentMap.value
    const maxX = map.origin.x + map.width * map.resolution
    const maxY = map.origin.y + map.height * map.resolution
    return {
      minX: map.origin.x,
      maxX,
      minY: map.origin.y,
      maxY,
    }
  }

  function centerMap(canvasWidth: number, canvasHeight: number) {
    const map = currentMap.value
    if (!map.width || !map.height) return

    const cellSize = Math.min(canvasWidth / map.width, canvasHeight / map.height, 20)
    zoom.value = 1

    const mapPixelWidth = map.width * cellSize
    const mapPixelHeight = map.height * cellSize

    offset.value = {
      x: Math.max(0, (canvasWidth - mapPixelWidth) / 2),
      y: Math.max(0, (canvasHeight - mapPixelHeight) / 2),
    }
  }

  function resetData() {
    mapping.value = true
    mappingStateLoaded.value = false
    viewingSnapshot.value = false
    lastLivePayload = null
    localizationReady.value = false
    zoom.value = 1
    offset.value = { x: 0, y: 0 }
    mapBuffer.value = { data: new Int8Array(0), width: 0, height: 0, resolution: 0.05, originX: 0, originY: 0 }
    mapBufferDirty.value = false
    pointCloudData.value = []
    pointCloudDirty.value = false
    pointCloud3DData.value = null
    globalPlan.value = { poses: [] }
    localPlan.value = { poses: [] }
    planDirty.value = false
    tempWallPoints.value = []
    tempPathPoints.value = []
    editorMode.value = 'none'
    editorDirty.value = false
    clearAllDrawings()
    currentMap.value = {
      name: '未连接',
      width: 0,
      height: 0,
      resolution: 0.05,
      origin: { x: 0, y: 0, theta: 0 },
      occupied: [],
      data: [],
    }
  }

  return {
    currentMap,
    activeTool,
    currentMapTab,
    setMapTab,
    currentMappingTab,
    setMappingTab,
    mapping,
    mappingStateLoaded,
    viewingSnapshot,
    localizationReady,
    zoom,
    offset,
    savedMaps,
    mapSource,
    drawMode,
    drawPoints,
    drawLines,
    tempLinePoints,
    pointCloudData,
    pointCloudDirty,
    pointSize,
    pointOpacity,
    pointMaxPoints,
    pointCloud2DCount,
    rawPointCloudPoints,
    setPointCloudSettings,
    pointCloud3DData,
    globalPlan,
    localPlan,
    planDirty,
    editorMode,
    walls,
    customPaths,
    pois,
    tempWallPoints,
    tempPathPoints,
    editorDirty,
    setGlobalPlan,
    setLocalPlan,
    setEditorMode,
    addWall,
    addCustomPath,
    addPoi,
    clearEditor,
    exportEditorJson,
    publishMapEditor,
    loadEditorAnnotations,
    refreshMappingState,
    fetchSavedMaps,
    returnToLiveMap,
    mapBuffer,
    mapBufferDirty,
    mapEditTool,
    brushSize,
    mapEditActive,
    canUndoMap,
    isEditingMap,
    mapReloading,
    setMapEditTool,
    beginMapStroke,
    paintCell,
    endMapStroke,
    undoMapEdit,
    saveEditedMap,
    finishMapReload,
    startMapping,
    stopMapping,
    setDrawMode,
    addDrawPoint,
    deleteDrawPoint,
    clearDrawPoints,
    addLinePoint,
    finishDrawLine,
    cancelDrawLine,
    deleteDrawLine,
    clearDrawLines,
    clearAllDrawings,
    updateMapFromRos,
    updatePointCloudFromRos,
    updateLivoxPointCloud,
    updateScanFromRos,
    clearPointCloud,
    isPointInMap,
    getMapBounds,
    centerMap,
    resetData,
    saveMap,
    deleteMap,
    loadMap,
    localize,
  }
})
