import {
  Global,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { closeRuntimeStore } from './runtime-store';

/**
 * 退出时关掉 Redis 连接。
 *
 * 不关的话 `app.close()` 之后进程会挂着一个空闲连接，
 * Docker 里就变成「优雅退出卡住，最后被 SIGKILL」。
 */
@Injectable()
export class RuntimeStoreLifecycle implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await closeRuntimeStore();
  }
}

@Global()
@Module({
  providers: [RuntimeStoreLifecycle],
})
export class RuntimeModule {}
