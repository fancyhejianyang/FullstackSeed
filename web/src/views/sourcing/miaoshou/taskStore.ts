import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import {
  deleteMiaoshouProductResult,
  fetchMiaoshouProductResults,
  saveMiaoshouProductResult,
} from '@/api/sourcing';

/**
 * 每条采集商品的处理状态。
 *
 * AI 转换一次要两三分钟，批量处理时用户需要看到"谁在跑、谁在排队、谁缺东西"，
 * 所以状态要能跨组件共享、也能在刷新后保留（至少保留到哪一步）。
 * 转换结果本身体积大，不放 localStorage（几 MB JSON 会直接顶爆配额），
 * 而是由服务端按商品 key 存快照，刷新后再批量拉回来。
 */
export type TaskPhase = 'idle' | 'queued' | 'running' | 'ready' | 'missing' | 'failed' | 'written';

export interface RowTask {
  phase: TaskPhase;
  /** 0-100，AI 转换没有真实进度，按阶段估算（取详情 20 / 模型生成 70 / 校验 100） */
  progress: number;
  message?: string;
  missing?: string[];
  /** 处理过但结果快照已不在（服务端过期/旧版本页面没存），提醒重新处理而不是当成"从未处理" */
  stale?: boolean;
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
      stale: item.stale === true,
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
  // 重新排队/跑成功/标待补齐都意味着"这条已经重新处理过"，过期标记要一起清掉
  const next = { ...current, ...patch, updatedAt: Date.now() };
  if (next.phase !== 'idle' && next.phase !== 'failed') next.stale = false;
  tasks.value = { ...tasks.value, [key]: next };
  persist();
}

export function clearTask(key: string) {
  const next = { ...tasks.value };
  delete next[key];
  tasks.value = next;
  dropResult(key);
  persist();
}

/**
 * 转换结果与生成图：内存镜像 + 服务端快照。
 *
 * 读取保持同步（模板与 computed 里大量同步调用），由 hydrateResults 预先灌进来；
 * 写入走 write-through：先改内存让界面立刻响应，再防抖落库，刷新后还能接着用。
 */
const results = ref<Record<string, Record<string, any>>>({});
const generated = ref<Record<string, string[]>>({});

/** 本地改过、还没确认落库的 key：回填时不能被旧快照盖掉 */
const dirty = new Set<string>();
/** 每个 key 的写入序号：异步返回时用它判断"期间是否又被改过" */
const versions = new Map<string, number>();
/** 已经回填过的 key，避免每次切页都重拉 */
const hydrated = new Set<string>();
/** 正在拉取的 key，避免同一批重复请求 */
const inflight = new Set<string>();
const flushTimers = new Map<string, number>();

/**
 * 服务端快照版本（乐观锁）与冲突标记。
 *
 * 版本来自最后一次读取或写入的返回值；保存时带回去，若期间别人改过，服务端返回 409。
 * 冲突后把 key 记下来并停止自动重写——继续重试只会反复报错，
 * 由用户刷新页面拿到最新版本后重新处理。
 */
const serverVersions = new Map<string, number>();
const conflicted = new Set<string>();

function conflictMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: string } } })?.response?.data;
  return data?.message || '该商品已被其他人修改，本次修改没有保存';
}

function isConflict(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 409;
}

/** 防抖窗口：生图是逐张写入，太短会打出十几个请求，太长又增加刷新丢数据的窗口 */
const FLUSH_DELAY = 500;

function bumpVersion(key: string): number {
  const next = (versions.get(key) ?? 0) + 1;
  versions.set(key, next);
  return next;
}

function scheduleFlush(key: string) {
  const timer = flushTimers.get(key);
  if (timer) window.clearTimeout(timer);
  flushTimers.set(key, window.setTimeout(() => {
    flushTimers.delete(key);
    void flushKey(key);
  }, FLUSH_DELAY));
}

async function flushKey(key: string) {
  if (!dirty.has(key) || conflicted.has(key)) return;
  const version = versions.get(key) ?? 0;
  const result = results.value[key] ?? null;
  const images = generated.value[key] ?? [];
  const expectedVersion = serverVersions.get(key);
  try {
    if (!result && !images.length) {
      await deleteMiaoshouProductResult(key);
      serverVersions.delete(key);
    } else {
      const saved = await saveMiaoshouProductResult({ key, result, images, expectedVersion });
      if (typeof saved?.version === 'number') serverVersions.set(key, saved.version);
    }
    // 期间又改过就保持 dirty，等下一轮再写，避免把新值误标成已保存
    if ((versions.get(key) ?? 0) === version && dirty.has(key)) dirty.delete(key);
  } catch (error) {
    if (isConflict(error)) {
      // 保留本地内容给用户看，但不再自动写回，避免覆盖别人的修改
      conflicted.add(key);
      dirty.delete(key);
      ElMessage.warning(conflictMessage(error));
      return;
    }
    // 落库失败不影响使用：内存里还在，下次写入会再试一次
  }
}

/** 关页面时把待写的推上去，尽量少丢最后几百毫秒的操作 */
function flushOnLeave() {
  for (const key of [...flushTimers.keys()]) {
    const timer = flushTimers.get(key);
    if (timer) window.clearTimeout(timer);
    flushTimers.delete(key);
    if (!dirty.has(key)) continue;
    const result = results.value[key] ?? null;
    const images = generated.value[key] ?? [];
    if (!result && !images.length) void deleteMiaoshouProductResult(key);
    else void saveMiaoshouProductResult({
      key,
      result,
      images,
      expectedVersion: serverVersions.get(key),
    });
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushOnLeave);

export function setResult(key: string, result: Record<string, any>) {
  results.value = { ...results.value, [key]: result };
  dirty.add(key);
  bumpVersion(key);
  scheduleFlush(key);
}

export function resultOf(key: string): Record<string, any> | null {
  return results.value[key] ?? null;
}

export function dropResult(key: string) {
  const nextResults = { ...results.value };
  delete nextResults[key];
  results.value = nextResults;
  const nextImages = { ...generated.value };
  delete nextImages[key];
  generated.value = nextImages;
  dirty.add(key);
  bumpVersion(key);
  scheduleFlush(key);
}

export function setGeneratedImages(key: string, urls: string[]) {
  const next = { ...generated.value };
  if (!urls.length) delete next[key];
  else next[key] = [...urls];
  generated.value = next;
  dirty.add(key);
  bumpVersion(key);
  scheduleFlush(key);
}

export function generatedImagesOf(key: string): string[] {
  return generated.value[key] ?? [];
}

export function addGeneratedImage(key: string, url: string) {
  const list = generated.value[key] ?? [];
  setGeneratedImages(key, [url, ...list.filter((item) => item !== url)]);
}

/**
 * 从服务端回填结果与生成图。
 *
 * 调用时机：列表加载完（按可见行）、编辑页切商品（按当前行）。
 * 拉不到的行保持"未处理"，用户重跑一次即可，不会卡住界面，也不会假装"可写入"。
 */
export async function hydrateResults(keys: string[]): Promise<void> {
  const todo = [...new Set(keys.map((key) => String(key ?? '')).filter(Boolean))]
    .filter((key) => !dirty.has(key) && !hydrated.has(key) && !inflight.has(key));
  if (!todo.length) return;
  for (const key of todo) inflight.add(key);
  let ok = false;
  try {
    const data = await fetchMiaoshouProductResults(todo.slice(0, 200));
    const nextResults = { ...results.value };
    const nextImages = { ...generated.value };
    let touched = false;
    for (const [key, snapshot] of Object.entries(data ?? {})) {
      // 请求期间本地刚跑完（dirty）→ 以本地为准，别被旧快照盖掉
      if (dirty.has(key) || !snapshot) continue;
      if (typeof snapshot.version === 'number') serverVersions.set(key, snapshot.version);
      if (snapshot.result && !(key in nextResults)) {
        nextResults[key] = snapshot.result as Record<string, any>;
        touched = true;
      }
      if (snapshot.images?.length && !(key in nextImages)) {
        nextImages[key] = [...snapshot.images];
        touched = true;
      }
    }
    if (touched) {
      results.value = nextResults;
      generated.value = nextImages;
    }
    // 状态里写着"已处理"，服务端却没有快照：多半是旧版页面处理的、或已过期清理。
    // 标成过期并说明原因，别让人以为是没跑过、也别让人以为能直接写入。
    for (const key of todo) {
      if (results.value[key]) continue;
      const phase = tasks.value[key]?.phase;
      if (phase !== 'ready' && phase !== 'missing') continue;
      setTask(key, {
        phase: 'idle',
        progress: 0,
        missing: undefined,
        stale: true,
        message: '处理结果没有保存下来（可能是旧版本页面处理的），需要重新处理一次',
      });
    }
    ok = true;
  } catch {
    // 拉不到就当未处理：最多重跑一次，不会误显示"可写入"
  } finally {
    for (const key of todo) {
      inflight.delete(key);
      if (ok) hydrated.add(key);
    }
  }
}

/** 批量操作按"能不能写"筛行：ready 才允许写，missing 需要先去补齐。 */
export function isWritable(task: RowTask): boolean {
  return task.phase === 'ready';
}
