import { describe, expect, it } from 'vitest'
import { buildSensorLineOption, buildGaugeOption } from '@/utils/chartOptions'

describe('ECharts 配置构造函数：阈值标注与超限高亮', () => {
  it('buildSensorLineOption above 方向：超阈值点标红 #ef4444，正常值为原始数字，markLine 指向阈值', () => {
    const opt: any = buildSensorLineOption(
      '温度曲线',
      ['10:00', '10:01', '10:02', '10:03'],
      [{ name: '温度', values: [24, 41.5, 40, 18] }],
      { value: 40, direction: 'above' },
    )
    const series = opt.series[0]
    expect(series.type).toBe('line')
    expect(series.data[0]).toBe(24)
    expect(series.data[1]).toMatchObject({ value: 41.5, itemStyle: { color: '#ef4444' } })
    // 边界值等于阈值不属于高于阈值，保持普通数值
    expect(series.data[2]).toBe(40)
    expect(series.data[3]).toBe(18)
    expect(series.markLine.data[0].yAxis).toBe(40)
    expect(opt.xAxis.data).toEqual(['10:00', '10:01', '10:02', '10:03'])
  })

  it('buildSensorLineOption below 方向：低于阈值高亮；不传阈值时无 markLine 且全为原始数值', () => {
    const opt: any = buildSensorLineOption(
      '雷达距离',
      ['t1', 't2', 't3'],
      [{ name: 'radar', values: [0.3, 0.5, 1.2] }],
      { value: 0.5, direction: 'below' },
    )
    const data = opt.series[0].data
    expect(data[0]).toMatchObject({ value: 0.3, itemStyle: { color: '#ef4444' } })
    expect(data[1]).toBe(0.5)
    expect(data[2]).toBe(1.2)

    const plain: any = buildSensorLineOption('无阈值', ['t1'], [{ name: 's', values: [99] }])
    expect(plain.series[0].data).toEqual([99])
    expect(plain.series[0].markLine).toBeUndefined()
  })

  it('buildGaugeOption 正常值 detail.color 为 #1e293b，达到/超过 dangerFrom 变为 #ef4444', () => {
    const normal: any = buildGaugeOption('电池温度', 30, 0, 100, 50, '℃')
    expect(normal.series[0].type).toBe('gauge')
    expect(normal.series[0].detail.color).toBe('#1e293b')
    expect(normal.series[0].min).toBe(0)
    expect(normal.series[0].max).toBe(100)

    const danger: any = buildGaugeOption('电池温度', 55, 0, 100, 50, '℃')
    expect(danger.series[0].detail.color).toBe('#ef4444')

    const boundary: any = buildGaugeOption('电池温度', 50, 0, 100, 50, '℃')
    expect(boundary.series[0].detail.color).toBe('#ef4444')
  })
})
