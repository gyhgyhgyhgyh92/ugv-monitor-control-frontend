// Source: https://github.com/video-dev/hls.js (7d51214f06e4b129cd0a4be8d063d8ab5ce5c722) — demo/main.js（流媒体源接入契约改编） | License: Apache-2.0 | 说明: 基于上游源码迁移并适配

import request from '@/api/request'

export interface VideoSources {
  durationSec: number
  sources: {
    front: string
    rear: string
    left: string
    right: string
  }
}

export interface RtmpRelayInfo {
  relayId: string
  hlsUrl: string
}

interface ApiBody<T> {
  code: number
  msg?: string
  data: T
}

/** 获取四路 HLS 视频流地址与时长。 */
export async function getHlsInfo(): Promise<VideoSources> {
  const res = (await request({
    url: '/api/video/hls-info',
    method: 'get',
    silentError: true,
  } as any)) as ApiBody<VideoSources>
  if (res?.code !== 200 || !res.data) {
    throw new Error(res?.msg || '获取视频流信息失败')
  }
  return res.data
}

/** 启动 RTMP 拉流转 HLS 中继，失败抛出中文错误信息。 */
export async function startRtmpRelay(url: string): Promise<RtmpRelayInfo> {
  try {
    const res = (await request({
      url: '/api/video/rtmp-relay',
      method: 'post',
      data: { url },
      timeout: 20000,
      silentError: true,
    } as any)) as ApiBody<RtmpRelayInfo>
    if (res.code !== 200 || !res.data) {
      throw new Error(res.msg || 'RTMP 转流启动失败')
    }
    return res.data
  } catch (error: any) {
    throw new Error(error?.message || 'RTMP 转流启动失败')
  }
}

/** 停止并清理 RTMP 转流中继（清理动作容错，失败不抛错）。 */
export async function stopRtmpRelay(relayId: string): Promise<void> {
  try {
    await request({
      url: '/api/video/rtmp-relay/' + encodeURIComponent(relayId),
      method: 'delete',
      silentError: true,
    } as any)
  } catch {
    // 清理失败不阻断页面卸载或下次加载
  }
}
