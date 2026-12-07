import { TemuClientService, type TemuCredentials } from './temu-client.service';

const CREDENTIALS: TemuCredentials = {
  appKey: 'key',
  appSecret: 'secret',
  accessToken: 'token',
  region: 'EU' as never,
};

function buildService(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    // 关掉排队让重试时序可控；排队逻辑在 upstream-throttle 里已有单测
    TEMU_MIN_INTERVAL_MS: 0,
    ...overrides,
  };
  const config = { get: (key: string) => values[key] };
  return new TemuClientService(config as never);
}

function responseOf(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

describe('TemuClientService.call', () => {
  it('成功时返回响应信封', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(responseOf(200, { success: true, result: { a: 1 } }));
    const response = await buildService().call(CREDENTIALS, 'bg.goods.search');
    expect(response.result).toEqual({ a: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('success=false 折成 TemuApiError，带原始 errorCode', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      responseOf(200, {
        success: false,
        errorCode: 10001,
        errorMsg: 'access token expired',
      }),
    );
    await expect(
      buildService().call(CREDENTIALS, 'bg.goods.search'),
    ).rejects.toMatchObject({ errorCode: 10001 });
  });

  it('429 自动退避重试，第二次成功即返回', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(responseOf(429, { error: 'rate limit' }))
      .mockResolvedValueOnce(responseOf(200, { success: true, result: 'ok' }));

    const pending = buildService().call(CREDENTIALS, 'bg.goods.search');
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toMatchObject({ success: true });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('5xx 同样可重试，次数用尽后抛出带原始状态的错误', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValue(responseOf(502, { error: 'bad gateway' }));

    const pending = buildService().call(CREDENTIALS, 'bg.goods.search');
    const result = pending.catch((error) => error);
    await jest.advanceTimersByTimeAsync(5000);
    const error = (await result) as Error;
    // 重试耗尽后走 !ok 分支，保留原始 HTTP 状态而不是笼统的网络失败
    expect(error.message).toContain('HTTP 502');
    // 1 次首发 + 2 次重试
    expect(global.fetch).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });

  it('4xx 参数错误不重试，直接抛出', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(responseOf(400, { error: 'bad param' }));
    global.fetch = fetchMock;

    await expect(
      buildService().call(CREDENTIALS, 'bg.goods.search'),
    ).rejects.toThrow('HTTP 400');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('响应不是 JSON 时报可读错误', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 200, text: async () => '<html>' } as never);
    await expect(
      buildService().call(CREDENTIALS, 'bg.goods.search'),
    ).rejects.toThrow('响应不是合法 JSON');
  });

  it('TEMU_MOCK=true 时返回本地假数据，不打网络', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const response = await buildService({ TEMU_MOCK: 'true' }).call(
      CREDENTIALS,
      'bg.order.list.v2.get',
      { pageSize: 2 },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect((response.result as { pageItems: unknown[] }).pageItems).toHaveLength(2);
  });
});
