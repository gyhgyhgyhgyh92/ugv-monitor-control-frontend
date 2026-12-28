import type { EChartsOption } from 'echarts'

export interface LineSeriesInput {
  name: string
  color?: string
  values: number[]
}

/**
 * 构建传感器折线图 ECharts 5 配置（含阈值 markLine 标注与超阈值异常高亮点）。
 * @param title 图表标题
 * @param labels X 轴时间标签
 * @param seriesList 折线序列数据
 * @param threshold 阈值配置（direction 'above' 表示高于阈值异常，'below' 表示低于阈值异常）
 * @returns ECharts option 对象
 */
export function buildSensorLineOption(
  title: string,
  labels: string[],
  seriesList: LineSeriesInput[],
  threshold?: { value: number; direction: 'above' | 'below'; label?: string },
): EChartsOption {
  return {
    title: { text: title, textStyle: { fontSize: 13, fontWeight: 500 } },
    tooltip: { trigger: 'axis' },
    legend: { top: 2, right: 8, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
    grid: { left: 46, right: 18, top: 34, bottom: 28 },
    xAxis: { type: 'category', data: labels, boundaryGap: false },
    yAxis: { type: 'value', scale: true },
    series: seriesList.map((s, idx) => {
      const data = s.values.map((v) => {
        const isAbnormal = threshold
          ? threshold.direction === 'above' ? v > threshold.value : v < threshold.value
          : false
        return isAbnormal
          ? { value: v, itemStyle: { color: '#ef4444', borderColor: '#ef4444' }, symbolSize: 7 }
          : v
      })
      return {
        name: s.name,
        type: 'line',
        smooth: false,
        showSymbol: !!threshold,
        symbolSize: 4,
        itemStyle: { color: s.color || ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6'][idx % 4] },
        lineStyle: { width: 1.8 },
        data,
        markLine: threshold
          ? {
              symbol: 'none',
              silent: true,
              lineStyle: { color: '#ef4444', type: 'dashed', width: 1.5 },
              label: { formatter: threshold.label || `阈值 ${threshold.value}`, position: 'insideEndTop' },
              data: [{ yAxis: threshold.value }],
            }
          : undefined,
      } as any
    }),
  }
}

/**
 * 构建环境仪表盘 ECharts 5 配置（分段色带阈值与超限高亮）。
 * @param name 仪表名称
 * @param value 当前值
 * @param min 量程下限
 * @param max 量程上限
 * @param dangerFrom 告警阈值起点（超过该值进入红区）
 * @param unit 单位
 * @returns ECharts gauge option
 */
export function buildGaugeOption(
  name: string,
  value: number,
  min: number,
  max: number,
  dangerFrom: number,
  unit: string,
): EChartsOption {
  const ratio = Math.max(0, Math.min(1, (dangerFrom - min) / (max - min || 1)))
  const isDanger = value >= dangerFrom
  return {
    series: [
      {
        type: 'gauge',
        min,
        max,
        startAngle: 210,
        endAngle: -30,
        progress: { show: true, width: 12 },
        axisLine: {
          lineStyle: {
            width: 12,
            color: [[ratio, '#10b981'], [1, '#ef4444']],
          },
        },
        axisTick: { show: false },
        splitLine: { length: 6, lineStyle: { width: 1, color: '#94a3b8' } },
        axisLabel: { distance: 14, fontSize: 10 },
        pointer: { width: 3 },
        detail: {
          valueAnimation: true,
          fontSize: 18,
          offsetCenter: [0, '70%'],
          color: isDanger ? '#ef4444' : '#1e293b',
          formatter: (v: number) => `${Math.round(v * 10) / 10}${unit}`,
        },
        title: { offsetCenter: [0, '95%'], fontSize: 12, color: isDanger ? '#ef4444' : '#64748b' },
        data: [{ value: Math.round(value * 10) / 10, name }],
      },
    ],
  }
}
