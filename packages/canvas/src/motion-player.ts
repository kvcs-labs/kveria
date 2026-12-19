/**
 * Headless, browser-safe Canvas motion playback controller.
 *
 * The player is completely deterministic and owns no timers, animation frames
 * or DOM state. Hosts drive it with `tick(deltaMs)` from their own scheduler
 * (for example `requestAnimationFrame` in `CanvasPanel`).
 */
import type { CanvasDocument } from "./types.ts";

/** Minimum playback speed supported by {@link CanvasMotionPlayer.setSpeed}. */
export const CANVAS_MOTION_PLAYER_MIN_SPEED = 0.1;

/** Maximum playback speed supported by {@link CanvasMotionPlayer.setSpeed}. */
export const CANVAS_MOTION_PLAYER_MAX_SPEED = 4;

/** Default playback speed used when none is supplied. */
export const CANVAS_MOTION_PLAYER_DEFAULT_SPEED = 1;

/** Immutable playback state snapshot exposed by {@link CanvasMotionPlayer}. */
export interface CanvasMotionPlayerState {
  /** Current playhead time in milliseconds. */
  readonly timeMs: number;
  /** Whether playback is currently advancing. */
  readonly playing: boolean;
  /** Playback speed multiplier within `[0.1, 4]`. */
  readonly speed: number;
  /** Whether playback wraps at the timeline duration. */
  readonly loop: boolean;
  /** Timeline duration in milliseconds. */
  readonly durationMs: number;
  /** Timeline frame rate in frames per second. */
  readonly fps: number;
  /** Deterministic frame index derived from `timeMs` and `fps`. */
  readonly frame: number;
}

/** Initial options accepted by the {@link CanvasMotionPlayer} constructor. */
export interface CanvasMotionPlayerOptions {
  /** Initial timeline duration in milliseconds. */
  readonly durationMs?: number;
  /** Initial timeline frame rate. */
  readonly fps?: number;
  /** Initial loop flag. */
  readonly loop?: boolean;
  /** Initial playback speed. */
  readonly speed?: number;
  /** Initial playhead time in milliseconds. */
  readonly timeMs?: number;
}

/** Listener notified whenever the player state changes. */
export type CanvasMotionPlayerListener = (
  state: CanvasMotionPlayerState,
) => void;

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampTime(value: number, durationMs: number): number {
  if (durationMs <= 0) {
    return 0;
  }
  if (value <= 0) {
    return 0;
  }
  if (value >= durationMs) {
    return durationMs;
  }
  return value;
}

function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) {
    return CANVAS_MOTION_PLAYER_DEFAULT_SPEED;
  }
  return Math.min(
    CANVAS_MOTION_PLAYER_MAX_SPEED,
    Math.max(CANVAS_MOTION_PLAYER_MIN_SPEED, speed),
  );
}

function computeFrame(timeMs: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.max(0, Math.floor((timeMs * safeFps) / 1000 + 1e-9));
}

/**
 * Deterministic playback controller for `.kvcanvas` motion timelines.
 *
 * Time complexity: `O(1)` per method call except `syncFromDocument`, which is
 * `O(1)` over the timeline header. Space complexity: `O(L)` for `L` listeners.
 */
export class CanvasMotionPlayer {
  private timeMs: number;
  private playing = false;
  private speed: number;
  private loop: boolean;
  private durationMs: number;
  private fps: number;
  private disposed = false;
  private readonly listeners = new Set<CanvasMotionPlayerListener>();

  /**
   * Creates a paused motion player.
   *
   * @param options Optional initial duration, fps, loop, speed and time values.
   */
  constructor(options: CanvasMotionPlayerOptions = {}) {
    this.durationMs = Math.max(0, finiteOr(options.durationMs, 0));
    this.fps = Math.max(0.001, finiteOr(options.fps, 30));
    this.loop = options.loop === true;
    this.speed = clampSpeed(
      finiteOr(options.speed, CANVAS_MOTION_PLAYER_DEFAULT_SPEED),
    );
    this.timeMs = clampTime(finiteOr(options.timeMs, 0), this.durationMs);
  }

  /**
   * Starts playback from the current time. Restarts from zero at the end when
   * looping is disabled. No-op while disposed or without a positive duration.
   */
  play(): void {
    if (this.disposed || this.durationMs <= 0) {
      return;
    }
    let changed = false;
    if (!this.loop && this.timeMs >= this.durationMs) {
      this.timeMs = 0;
      changed = true;
    }
    if (!this.playing) {
      this.playing = true;
      changed = true;
    }
    if (changed) {
      this.emit();
    }
  }

  /** Pauses playback at the current time. */
  pause(): void {
    if (this.disposed || !this.playing) {
      return;
    }
    this.playing = false;
    this.emit();
  }

  /** Toggles between playing and paused. */
  toggle(): void {
    if (this.disposed) {
      return;
    }
    if (this.playing) {
      this.pause();
    } else {
      this.play();
    }
  }

  /**
   * Clamps and moves the playhead to an exact time in milliseconds.
   *
   * @param timeMs Requested time in milliseconds.
   */
  seek(timeMs: number): void {
    if (
      this.disposed ||
      typeof timeMs !== "number" ||
      !Number.isFinite(timeMs)
    ) {
      return;
    }
    const next = clampTime(timeMs, this.durationMs);
    if (next === this.timeMs) {
      return;
    }
    this.timeMs = next;
    this.emit();
  }

  /**
   * Advances playback by a frame delta while playing. Wraps modulo duration
   * when looping; otherwise stops exactly at the timeline end.
   *
   * @param deltaMs Elapsed wall-clock time in milliseconds.
   */
  tick(deltaMs: number): void {
    if (
      this.disposed ||
      !this.playing ||
      typeof deltaMs !== "number" ||
      !Number.isFinite(deltaMs) ||
      deltaMs <= 0
    ) {
      return;
    }
    if (this.durationMs <= 0) {
      this.playing = false;
      this.timeMs = 0;
      this.emit();
      return;
    }
    const advance = deltaMs * this.speed;
    if (advance <= 0) {
      return;
    }
    let nextTime = this.timeMs + advance;
    let nextPlaying = true;
    if (nextTime >= this.durationMs) {
      if (this.loop) {
        nextTime =
          ((nextTime % this.durationMs) + this.durationMs) % this.durationMs;
      } else {
        nextTime = this.durationMs;
        nextPlaying = false;
      }
    }
    this.timeMs = clampTime(nextTime, this.durationMs);
    this.playing = nextPlaying;
    this.emit();
  }

  /**
   * Updates the playback speed clamped to `[0.1, 4]`.
   *
   * @param speed Requested speed multiplier.
   */
  setSpeed(speed: number): void {
    if (this.disposed || typeof speed !== "number" || !Number.isFinite(speed)) {
      return;
    }
    const next = clampSpeed(speed);
    if (next === this.speed) {
      return;
    }
    this.speed = next;
    this.emit();
  }

  /**
   * Enables or disables looping at the timeline end.
   *
   * @param loop Whether playback should wrap at duration.
   */
  setLoop(loop: boolean): void {
    if (this.disposed || this.loop === loop) {
      return;
    }
    this.loop = loop;
    this.emit();
  }

  /**
   * Synchronizes duration, fps and loop from a document timeline and clamps the
   * playhead. Pauses playback when the timeline is removed or the playhead is
   * left at the end of a non-looping timeline.
   *
   * @param document Canvas document whose optional timeline is adopted.
   */
  syncFromDocument(document: CanvasDocument): void {
    if (this.disposed) {
      return;
    }
    const timeline = document.timeline;
    const nextDuration =
      timeline !== undefined &&
      typeof timeline.durationMs === "number" &&
      Number.isFinite(timeline.durationMs)
        ? Math.max(0, timeline.durationMs)
        : 0;
    const nextFps =
      timeline !== undefined &&
      typeof timeline.fps === "number" &&
      Number.isFinite(timeline.fps) &&
      timeline.fps > 0
        ? timeline.fps
        : 30;
    const nextLoop = timeline?.loop === true;
    const nextTime = clampTime(this.timeMs, nextDuration);
    let nextPlaying = this.playing;
    if (nextDuration <= 0) {
      nextPlaying = false;
    } else if (!nextLoop && nextTime >= nextDuration) {
      nextPlaying = false;
    }
    if (
      nextDuration === this.durationMs &&
      nextFps === this.fps &&
      nextLoop === this.loop &&
      nextTime === this.timeMs &&
      nextPlaying === this.playing
    ) {
      return;
    }
    this.durationMs = nextDuration;
    this.fps = nextFps;
    this.loop = nextLoop;
    this.timeMs = nextTime;
    this.playing = nextPlaying;
    this.emit();
  }

  /**
   * Returns an immutable snapshot of the current playback state.
   *
   * @returns Current time, playing flag, speed, loop, duration, fps and frame.
   */
  getState(): CanvasMotionPlayerState {
    return {
      timeMs: this.timeMs,
      playing: this.playing,
      speed: this.speed,
      loop: this.loop,
      durationMs: this.durationMs,
      fps: this.fps,
      frame: computeFrame(this.timeMs, this.fps),
    };
  }

  /**
   * Subscribes to state changes.
   *
   * @param listener Callback invoked synchronously after each state change.
   * @returns Idempotent unsubscribe callback.
   */
  subscribe(listener: CanvasMotionPlayerListener): () => void {
    if (this.disposed) {
      return () => undefined;
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Stops playback, drops all listeners and disables future mutations. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.playing = false;
    this.listeners.clear();
  }

  private emit(): void {
    const state = this.getState();
    for (const listener of [...this.listeners]) {
      try {
        listener(state);
      } catch {
        // Listener failures must never break deterministic playback.
      }
    }
  }
}
