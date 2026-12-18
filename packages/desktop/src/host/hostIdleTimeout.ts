/**
 * Host 空闲超时。
 *
 * 每个 workspace Host 是带完整 Node 运行时的独立进程（150~250MB）。会话关闭后 Main 不主动回收，
 * 长时间运行会累积成几十个进程。开启后，Host 在「无 IPC 消息」且「无运行中任务」超过阈值时
 * 由调用方优雅退出。
 *
 * 抽成独立模块是为了可测：host/index.ts 是集中编排入口，定时器行为不适合在其中单测。
 */

export interface HostIdleTimeoutLogger {
  info(message: string): void;
}

export interface HostIdleTimeoutTimerHandle {
  unref?(): void;
}

export interface HostIdleTimeoutTimer {
  setInterval(callback: () => void, intervalMs: number): HostIdleTimeoutTimerHandle;
  clearInterval(handle: HostIdleTimeoutTimerHandle): void;
}

export interface HostIdleTimeoutOptions {
  /** 空闲阈值（毫秒）。<= 0 或非有限值时不启动，行为与未配置一致。 */
  timeoutMs: number;
  /** 是否有运行中的任务；有任务时一律不算空闲（长任务可能长时间没有 IPC 消息）。 */
  hasRunningTasks: () => boolean;
  /** 判定空闲后执行一次；调用方负责优雅退出。 */
  onIdle: () => void;
  now?: () => number;
  timer?: HostIdleTimeoutTimer;
  logger?: HostIdleTimeoutLogger;
}

export interface HostIdleTimeoutHandle {
  /** 收到 IPC 消息时调用，重置空闲计时。 */
  touch(): void;
  /** 停止检查；不会触发 onIdle。 */
  stop(): void;
}

const DEFAULT_CHECK_INTERVAL_MS = 60_000;

export function startHostIdleTimeout(options: HostIdleTimeoutOptions): HostIdleTimeoutHandle {
  const now = options.now ?? (() => Date.now());
  const timer = options.timer ?? {
    setInterval: (callback: () => void, intervalMs: number) => setInterval(callback, intervalMs),
    clearInterval: (handle: HostIdleTimeoutTimerHandle) => clearInterval(handle as NodeJS.Timeout),
  };
  const timeoutMs = options.timeoutMs;

  let lastActivityAt = now();
  let stopped = false;
  let fired = false;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return { touch() {}, stop() {} };
  }

  const checkIntervalMs = Math.min(DEFAULT_CHECK_INTERVAL_MS, timeoutMs);
  let handle: HostIdleTimeoutTimerHandle;
  handle = timer.setInterval(() => {
    if (stopped || fired) return;
    if (options.hasRunningTasks()) {
      lastActivityAt = now();
      return;
    }
    if (now() - lastActivityAt < timeoutMs) return;
    fired = true;
    timer.clearInterval(handle);
    options.logger?.info(`host idle for ${timeoutMs}ms, shutting down`);
    options.onIdle();
  }, checkIntervalMs);
  try {
    handle.unref?.();
  } catch {
    // unref 不可用时仍保留 handle 供 stop 回收。
  }

  return {
    touch() {
      lastActivityAt = now();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      timer.clearInterval(handle);
    },
  };
}
