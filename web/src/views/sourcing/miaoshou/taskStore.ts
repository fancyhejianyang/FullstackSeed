import { ref } from 'vue';

/**
 * 每条采集商品的处理状态。
 *
 * AI 转换一次要两三分钟，批量处理时用户需要看到"谁在跑、谁在排队、谁缺东西"，
 * 所以状态要能跨组件共享、也能在刷新后保留（至少保留到哪一步）。
 * 转换结果本身体积大，只放内存：刷新后状态退回 idle，避免把几 MB JSON 灌进 localStorage。
 */
export type TaskPhase = 'idle' | 'queued' | 'running' | 'ready' | 'missing' | 'failed' | 'written';

export interface RowTask {
  phase: TaskPhase;
  /** 0-100，AI 转换没有真实进度，按阶段估算（取详情 20 / 模型生成 70 / 校验 100） */
  progress: number;
  message?: string;
  missing?: string[];
  updatedAt: number;
}

const KEY = 'miaoshou.temu.tasks.v1';
const MAX_AGE = 1000 * 60 * 60 * 24 * 3;

type TaskMap = Record<string, RowTask>;

function normalize(raw: unknown): TaskMap {
  if (!raw || typeof raw !== 'object') return {};
  const now = Date.now();
  const out: TaskMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const item = value as Partial<RowTask>;
    if (!item || typeof item !== 'object') continue;
    const phase = String(item.phase ?? 'idle') as TaskPhase;
    const at = Number(item.updatedAt) || 0;
    // 超过三天的状态没有参考价值；running/queued 是上次没跑完的残留，重启后应当可再排队。
    if (!at || now - at > MAX_AGE) continue;
    if (phase === 'running' || phase === 'queued') {
      out[key] = { phase: 'idle', progress: 0, updatedAt: at, message: '上次处理被中断，可重新生成' };
      continue;
    }
    out[key] = {
      phase,
      progress: Number(item.progress) || 0,
      message: item.message ? String(item.message) : undefined,
      missing: Array.isArray(item.missing) ? item.missing.map(String).slice(0, 60) : undefined,
      updatedAt: at,
    };
  }
  return out;
}

function load(): TaskMap {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? normalize(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

export const tasks = ref<TaskMap>(load());

/** 转换结果只在内存里，刷新即失效（状态会随之退回 idle）。 */
const results = new Map<string, Record<string, any>>();

let persistTimer: number | undefined;
function persist() {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(tasks.value)); } catch { /* 超配额就只留内存 */ }
  }, 300);
}

const IDLE: RowTask = { phase: 'idle', progress: 0, updatedAt: 0 };

export function taskOf(key: string): RowTask {
  return tasks.value[key] ?? IDLE;
}

export function setTask(key: string, patch: Partial<RowTask>) {
  const current = tasks.value[key] ?? IDLE;
  tasks.value = { ...tasks.value, [key]: { ...current, ...patch, updatedAt: Date.now() } };
  persist();
}

export function clearTask(key: string) {
  const next = { ...tasks.value };
  delete next[key];
  tasks.value = next;
  results.delete(key);
  persist();
}

export function setResult(key: string, result: Record<string, any>) {
  results.set(key, result);
}

export function resultOf(key: string): Record<string, any> | null {
  return results.get(key) ?? null;
}

export function dropResult(key: string) {
  results.delete(key);
}

/** 批量操作按"能不能写"筛行：ready 才允许写，missing 需要先去补齐。 */
export function isWritable(task: RowTask): boolean {
  return task.phase === 'ready';
}
