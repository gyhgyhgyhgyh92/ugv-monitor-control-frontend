// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import HlsVideoPlayer from '@/components/video/HlsVideoPlayer.vue'

beforeAll(() => {
  window.HTMLMediaElement.prototype.pause = vi.fn()
  window.HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined)
})

vi.mock('@/api/video', () => ({
  startRtmpRelay: vi.fn(),
  stopRtmpRelay: vi.fn(),
}))

vi.mock('hls.js', () => {
  class FakeHls {
    static Events = { MANIFEST_PARSED: 'manifestParsed', LEVEL_SWITCHED: 'levelSwitched', ERROR: 'error' }
    static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' }
    static isSupported() { return true }
    levels: any[] = []
    on() {}
    loadSource() {}
    attachMedia() {}
    startLoad() {}
    recoverMediaError() {}
    destroy() {}
  }
  return { default: FakeHls }
})

const globalStubs = {
  'el-button': { inheritAttrs: false, props: ['disabled'], emits: ['click'], template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>' },
  'el-select': { inheritAttrs: false, props: ['modelValue'], template: '<select :value="modelValue"><slot /></select>' },
  'el-option': { inheritAttrs: false, template: '<span />' },
  'el-input': { inheritAttrs: false, props: ['modelValue'], template: '<input :value="modelValue" />' },
}

describe('HlsVideoPlayer MJPEG 与离线分支', () => {
  it('MJPEG URL 使用 <img> 实时流分支而非 HLS 加载', async () => {
    const w = mount(HlsVideoPlayer, {
      props: { src: 'http://192.168.88.100:8080/stream?topic=/camera/image_raw', title: '前视' },
      global: { stubs: globalStubs },
    })
    await nextTick()
    const img = w.find('[data-role="camera-mjpeg"]')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toContain('quality=85')
    expect(img.attributes('src')).toContain('topic=/camera/image_raw')
    expect(img.attributes('src')).not.toContain('%2F')
    expect(w.attributes('data-playing')).toBe('true')
    w.unmount()
  })

  it('MJPEG 暂停断开流并显示已暂停，恢复播放重新拉流', async () => {
    const w = mount(HlsVideoPlayer, {
      props: { src: 'http://192.168.88.100:8080/stream?topic=/camera/image_raw' },
      global: { stubs: globalStubs },
    })
    await nextTick()
    const buttons = w.findAll('button')
    const pauseBtn = buttons.find((b) => b.text() === '暂停')!
    await pauseBtn.trigger('click')
    await nextTick()
    expect(w.attributes('data-playing')).toBe('false')
    expect(w.text()).toContain('已暂停')
    expect(w.find('[data-role="camera-mjpeg"]').exists()).toBe(false)

    const playBtn = w.findAll('button').find((b) => b.text() === '播放')!
    await playBtn.trigger('click')
    await nextTick()
    expect(w.attributes('data-playing')).toBe('true')
    expect(w.find('[data-role="camera-mjpeg"]').exists()).toBe(true)
    w.unmount()
  })

  it('MJPEG 画质参数真实改变 quality 查询值', async () => {
    const w = mount(HlsVideoPlayer, {
      props: { src: 'http://192.168.88.100:8080/stream?topic=/camera/image_raw' },
      global: { stubs: globalStubs },
    })
    ;(w.vm as any).setQuality(60)
    await nextTick()
    expect(w.find('[data-role="camera-mjpeg"]').attributes('src')).toContain('quality=60')
    w.unmount()
  })

  it('未接入相机显示明确离线提示而非伪造画面', () => {
    const w = mount(HlsVideoPlayer, {
      props: { src: '', title: '后视', emptyHint: '后视物理相机未接入' },
      global: { stubs: globalStubs },
    })
    expect(w.find('[data-testid="camera-offline-hint"]').text()).toBe('后视物理相机未接入')
    expect(w.find('[data-role="camera-mjpeg"]').exists()).toBe(false)
    w.unmount()
  })

  it('原 HLS 地址仍走 video 分支', () => {
    const w = mount(HlsVideoPlayer, {
      props: { src: '/hls/front/index.m3u8' },
      global: { stubs: globalStubs },
    })
    expect(w.find('[data-role="camera-video"]').exists()).toBe(true)
    expect(w.find('[data-role="camera-mjpeg"]').exists()).toBe(false)
    w.unmount()
  })
})
