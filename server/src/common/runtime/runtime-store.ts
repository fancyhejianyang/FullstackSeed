import { Logger } from '@nestjs/common';
import {
  createKeyValueStore,
  type KeyValueStore,
} from './key-value.store';

let store: KeyValueStore | null = null;

/**
 * 全局运行态存储。用单例而不是 Nest provider，是为了让工具函数（定时任务、纯函数模块）
 * 不必层层注入就能拿到同一个存储；测试里用 `setRuntimeStore` 换掉即可。
 */
export function getRuntimeStore(): KeyValueStore {
  if (!store) {
    store = createKeyValueStore({
      redisUrl: process.env.REDIS_URL,
      logger: new Logger('RuntimeStore'),
    });
  }
  return store;
}

/** 测试专用：传 null 表示下次访问重新按环境变量创建 */
export function setRuntimeStore(next: KeyValueStore | null): void {
  store = next;
}

export async function closeRuntimeStore(): Promise<void> {
  const current = store;
  store = null;
  if (current) await current.close().catch(() => undefined);
}

export type { KeyValueStore } from './key-value.store';
