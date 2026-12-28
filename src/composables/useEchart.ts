/**
 * Source: https://github.com/yezhoufan2005/NavFleet (755c2ec4719a16aedf5417812fb388c76ac7326a) — frontend/src/composables/useEchart.ts
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 yezhoufan (MIT)
 */

import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref, type ShallowRef } from "vue";
import * as echarts from "echarts";
import type { EChartsOption } from "echarts";

type EChartsInstance = ReturnType<typeof echarts.init>;

interface ChartEngine {
  init: (
    element: HTMLElement,
    theme?: string | object,
    options?: { renderer?: "canvas" | "svg" },
  ) => EChartsInstance;
}

export interface UseEchartOptions {
  /** 图表容器 ref，兼容 Ref<HTMLElement | null | undefined>。 */
  surface: Readonly<Ref<HTMLElement | null | undefined>>;
  /** 图表 option（深度监听变化）。 */
  option: Readonly<Ref<EChartsOption>>;
  /** 是否可见；不传时视为始终可见（为 false 时销毁实例与观察器）。 */
  visible?: Readonly<Ref<boolean>>;
  /** 可选自定义 init 引擎；默认使用 echarts 完整包的 init。 */
  engine?: ChartEngine;
}

export interface UseEchartReturn {
  chart: ShallowRef<EChartsInstance | null>;
  setOption: (next: EChartsOption) => void;
  resize: () => void;
  dispose: () => void;
}

/**
 * 管理 ECharts 5 实例生命周期：onMounted 自动初始化、ResizeObserver 监听容器尺寸自适应 resize、
 * option 深度 watch 更新、visible 变 false 或 onBeforeUnmount 时 dispose。
 * 支持供体对象参数形式 `useEchart({ surface, option, visible?, engine? })`，也兼容 `useEchart(surface, option)`。
 * @param optionsOrSurface 配置对象或容器 ref
 * @param optionRef 位置参数形式下的 option ref
 * @param visibleRef 位置参数形式下的可见性 ref
 * @returns chart 实例 shallowRef、setOption、resize 与 dispose 方法
 */
export function useEchart(options: UseEchartOptions): UseEchartReturn;
export function useEchart(
  surface: Readonly<Ref<HTMLElement | null | undefined>>,
  option: Readonly<Ref<EChartsOption>>,
  visible?: Readonly<Ref<boolean>>,
): UseEchartReturn;
export function useEchart(
  optionsOrSurface: UseEchartOptions | Readonly<Ref<HTMLElement | null | undefined>>,
  optionRef?: Readonly<Ref<EChartsOption>>,
  visibleRef?: Readonly<Ref<boolean>>,
): UseEchartReturn {
  const { surface, option, visible, engine } =
    "surface" in optionsOrSurface
      ? (optionsOrSurface as UseEchartOptions)
      : { surface: optionsOrSurface, option: optionRef!, visible: visibleRef, engine: undefined };

  const chartEngine: ChartEngine = engine ?? { init: echarts.init };
  const chart = shallowRef<EChartsInstance | null>(null);
  let observer: ResizeObserver | null = null;

  const disposeChart = (): void => {
    observer?.disconnect();
    observer = null;
    try {
      chart.value?.dispose();
    } catch {
      // ECharts may return a half-initialized instance when canvas is unavailable.
    }
    chart.value = null;
  };

  const mountChart = (): void => {
    const element = surface.value;
    if (!element || chart.value) return;
    try {
      chart.value = chartEngine.init(element, undefined, { renderer: "canvas" });
      chart.value.setOption(option.value);
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(() => chart.value?.resize());
        observer.observe(element);
      }
    } catch {
      // A canvas-less environment keeps the data-table fallback usable.
      disposeChart();
    }
  };

  const setOption = (next: EChartsOption): void => {
    chart.value?.setOption(next);
  };

  const resize = (): void => {
    chart.value?.resize();
  };

  onMounted(mountChart);
  watch(
    [() => visible?.value ?? true, surface],
    ([isVisible]) => {
      if (isVisible) mountChart();
      else disposeChart();
    },
    { flush: "post" },
  );
  watch(option, (next) => chart.value?.setOption(next), { deep: true, flush: "post" });
  onBeforeUnmount(disposeChart);

  return { chart, setOption, resize, dispose: disposeChart };
}

export default useEchart;
