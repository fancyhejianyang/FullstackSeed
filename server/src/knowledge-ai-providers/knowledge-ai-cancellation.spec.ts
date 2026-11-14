import { KnowledgeAiProvidersService } from './knowledge-ai-providers.service';

describe('问答取消信号隔离', () => {
  const service = new KnowledgeAiProvidersService(
    {} as never,
    {} as never,
    {} as never,
  );

  afterEach(() => jest.restoreAllMocks());

  it('将每个并发会话的取消信号传给上游，互不覆盖', async () => {
    const calls: Array<{
      url: string;
      signal: AbortSignal | null | undefined;
    }> = [];
    jest.spyOn(global, 'fetch').mockImplementation((url, init) => {
      const requestUrl =
        typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
      calls.push({ url: requestUrl, signal: init?.signal });
      return Promise.resolve(new Response('{}'));
    });
    const first = new AbortController();
    const second = new AbortController();
    await Promise.all([
      service.withExecutionSignal(first.signal, async () => {
        await Promise.resolve();
        return service['fetchWithExecution'](
          'https://example.invalid/first',
          {},
        );
      }),
      service.withExecutionSignal(second.signal, async () => {
        await Promise.resolve();
        return service['fetchWithExecution'](
          'https://example.invalid/second',
          {},
        );
      }),
    ]);
    // 现在每次调用都会再叠加一层超时信号，所以不再断言「同一个 signal 对象」，
    // 改为断言语义：两次会话拿到互不相同的信号，取消其中一个不影响另一个。
    const firstSignal = calls.find((item) => item.url.endsWith('/first'))?.signal;
    const secondSignal = calls.find((item) => item.url.endsWith('/second'))?.signal;
    expect(firstSignal).toBeInstanceOf(AbortSignal);
    expect(secondSignal).toBeInstanceOf(AbortSignal);
    expect(firstSignal).not.toBe(secondSignal);
    first.abort(new Error('停止第一轮'));
    expect(firstSignal?.aborted).toBe(true);
    expect(secondSignal?.aborted).toBe(false);
    await service['fetchWithExecution']('https://example.invalid/other', {});
    // 没有会话信号时也会带上超时信号，不能是永不过期的裸请求
    expect(calls.at(-1)?.signal).toBeInstanceOf(AbortSignal);
    expect(calls.at(-1)?.signal?.aborted).toBe(false);
  });

  it('已取消的任务不会再发起摘要或提词请求', async () => {
    const fetch = jest.spyOn(global, 'fetch');
    const controller = new AbortController();
    controller.abort(new Error('已转人工'));
    await expect(
      service.withExecutionSignal(controller.signal, async () =>
        service['fetchWithExecution']('https://example.invalid/cancelled', {}),
      ),
    ).rejects.toThrow('已转人工');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('组合整轮与单次调用信号，任一层停止都会中断上游请求', async () => {
    let receivedSignal: AbortSignal | null | undefined;
    jest.spyOn(global, 'fetch').mockImplementation((_url, init) => {
      receivedSignal = init?.signal;
      return Promise.resolve(new Response('{}'));
    });
    const execution = new AbortController();
    const attempt = new AbortController();
    await service.withExecutionSignal(execution.signal, () =>
      service.withExecutionSignal(attempt.signal, () =>
        service['fetchWithExecution']('https://example.invalid/nested', {}),
      ),
    );
    expect(receivedSignal?.aborted).toBe(false);
    execution.abort(new Error('用户停止'));
    expect(receivedSignal?.aborted).toBe(true);
  });
});
