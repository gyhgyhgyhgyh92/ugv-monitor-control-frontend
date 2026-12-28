/**
 * Source: https://github.com/yezhoufan2005/NavFleet (755c2ec4719a16aedf5417812fb388c76ac7326a) — frontend/src/composables/useHistoryPlayback.ts
 * License: MIT
 * Notice: 保留原作者版权与许可声明；本文件基于上游源码修改适配。
 * Copyright (c) 2026 yezhoufan (MIT)
 */

import { computed, onBeforeUnmount, readonly, ref, watch, type ComputedRef } from "vue";

/**
 * Timeline playback for the history tab: the sample cursor, play/pause, the speed
 * multiplier, and the trail that grows behind the cursor.
 *
 * Poses are extracted once when a track is set, not repeatedly from its growing prefix.
 * Advancing by one adds one point; scrubbing rebuilds from the pre-extracted poses.
 */

/** One history sample. The caller knows the payload shape; this module does not. */
export type HistorySample = Record<string, unknown>;

export interface TrailPoint {
  x: number;
  y: number;
}

export interface UseHistoryPlaybackOptions {
  /**
   * Extracts the drawable pose from one sample, or `null` when it has none.
   */
  poseOf: (sample: HistorySample) => TrailPoint | null;
}

/** Interval between cursor steps: 600ms at 1x, never faster than 80ms. */
export const delayFor = (speed: number): number => Math.max(80, 600 / speed);

export const PLAYBACK_SPEEDS: readonly number[] = [0.5, 1, 2, 4];

/**
 * 历史轨迹回放 composable：维护样本游标、播放/暂停、倍速与轨迹线，并提供按时间戳 seek 的能力。
 * @param options 位姿提取函数配置 poseOf
 * @returns 游标、播放状态、倍速、当前样本、轨迹及控制方法（含 currentTime 与 seekToTime）
 */
export const useHistoryPlayback = (options: UseHistoryPlaybackOptions) => {
  const samples = ref<HistorySample[]>([]);
  const cursor = ref(0);
  const playing = ref(false);
  const speed = ref(1);
  const trail = ref<TrailPoint[]>([]);

  /**
   * Poses, index-aligned with `samples`, computed once per track. Deliberately a
   * plain array rather than a ref: nothing reads it directly.
   */
  let poses: (TrailPoint | null)[] = [];
  let lastCursor = -1;
  let playTimer: ReturnType<typeof setInterval> | null = null;

  const currentSample = computed<HistorySample | null>(() => samples.value[cursor.value] ?? null);

  // Added for timestamp-synchronized multi-sensor/video playback
  const currentTime: ComputedRef<number> = computed(() => {
    const ts = currentSample.value?.ts;
    return typeof ts === "number" && Number.isFinite(ts) ? ts : 0;
  });

  const progressLabel = computed(() =>
    samples.value.length ? `${cursor.value + 1} / ${samples.value.length}` : "0 / 0",
  );

  const stopPlayback = (): void => {
    playing.value = false;
    if (playTimer !== null) {
      clearInterval(playTimer);
      playTimer = null;
    }
  };

  const rebuildTrail = (upTo: number): void => {
    const next: TrailPoint[] = [];
    for (let index = 0; index <= upTo && index < poses.length; index += 1) {
      const pose = poses[index];
      if (pose) next.push(pose);
    }
    trail.value = next;
  };

  // The only place the trail changes. Playback is the +1 case; everything else is a scrub and rebuilds.
  watch(cursor, (next) => {
    if (next === lastCursor + 1) {
      const pose = poses[next];
      if (pose) trail.value.push(pose);
    } else {
      rebuildTrail(next);
    }
    lastCursor = next;
  });

  const tick = (): void => {
    if (cursor.value >= samples.value.length - 1) {
      stopPlayback();
      return;
    }
    cursor.value += 1;
    // Stop on arrival so the play control cannot remain active after the track ends.
    if (cursor.value >= samples.value.length - 1) stopPlayback();
  };

  const togglePlay = (): void => {
    if (!samples.value.length) return;
    if (playing.value) {
      stopPlayback();
      return;
    }
    // Parked on the last sample: play means replay, not "do nothing".
    if (cursor.value >= samples.value.length - 1) cursor.value = 0;
    playing.value = true;
    playTimer = setInterval(tick, delayFor(speed.value));
  };

  const restart = (): void => {
    stopPlayback();
    cursor.value = 0;
  };

  /** Replaces the track and rewinds. Extracting the poses happens here, once. */
  const setSamples = (items: HistorySample[]): void => {
    stopPlayback();
    samples.value = items;
    poses = items.map((sample) => options.poseOf(sample));
    lastCursor = -1;
    cursor.value = 0;
    rebuildTrail(0);
    lastCursor = 0;
  };

  const seek = (index: number): void => {
    if (!samples.value.length) return;
    cursor.value = Math.min(Math.max(0, Math.floor(index)), samples.value.length - 1);
  };

  // Added for timestamp-synchronized multi-sensor/video playback
  /** 跳转到与目标时间戳 ts 最接近的样本（线性查找），不改动当前播放/暂停状态。 */
  const seekToTime = (ts: number): void => {
    if (!samples.value.length || !Number.isFinite(ts)) return;
    let bestIndex = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let index = 0; index < samples.value.length; index += 1) {
      const sampleTs = samples.value[index]?.ts;
      if (typeof sampleTs !== "number" || !Number.isFinite(sampleTs)) continue;
      const diff = Math.abs(sampleTs - ts);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) seek(bestIndex);
  };

  watch(speed, () => {
    // Re-time a running interval rather than waiting for the next tick at the old rate.
    if (!playing.value) return;
    stopPlayback();
    togglePlay();
  });

  onBeforeUnmount(stopPlayback);

  return {
    samples: computed(() => samples.value),
    cursor: cursor,
    playing: computed(() => playing.value),
    speed,
    currentSample,
    currentTime,
    seekToTime,
    progressLabel,
    trail: readonly(trail),
    setSamples,
    seek,
    stopPlayback,
    togglePlay,
    restart,
  };
};
