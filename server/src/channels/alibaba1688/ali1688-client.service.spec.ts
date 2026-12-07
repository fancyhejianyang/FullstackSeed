import {
  Ali1688ClientService,
  Ali1688ApiError,
  type Ali1688Credentials,
} from './ali1688-client.service';

const CREDENTIALS: Ali1688Credentials = {
  appKey: 'key',
  appSecret: 'secret',
  accessToken: 'token',
};

function buildService(overrides: Record<string, unknown> = {}) {
  const values: Record<string, unknown> = {
    // 关掉排队让重试时序可控；排队逻辑在 upstream-throttle 里已有单测
    ALI1688_MIN_INTERVAL_MS: 0,
    ...overrides,
  };
  const config = { get: (key: string) => values[key] };
  return new Ali1688ClientService(config as never);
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

describe('Ali1688ClientService.call', () => {
  it('剥掉搜索接口的双层 result 返回业务数据', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      responseOf(200, {
        result: { success: true, code: '200', result: [{ offerId: 1 }] },
      }),
    );
    const data = await buildService().call(CREDENTIALS, 'alibaba.icbu.product.search' as never);
    expect(data).toEqual([{ offerId: 1 }]);
  });

  it('网关级错误优先报出（签名/权限），不被空 result 掩盖', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      responseOf(200, {
        error_code: 'ISP_SIGNATURE_INVALID',
        error_message: 'signature mismatch',
      }),
    );
    const error = await buildService()
      .call(CREDENTIALS, 'alibaba.icbu.product.search' as never)
      .catch((e) => e);
    expect(error).toBeInstanceOf(Ali1688ApiError);
    expect((error as Ali1688ApiError).isPermissionError).toBe(true);
  });

  it('业务级 success=false 折成 Ali1688ApiError', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      responseOf(200, {
        result: { success: false, code: 'SYSTEM_ERROR', message: '系统繁忙' },
      }),
    );
    await expect(
      buildService().call(CREDENTIALS, 'alibaba.icbu.product.search' as never),
    ).rejects.toMatchObject({ code: 'SYSTEM_ERROR' });
  });

  it('429 自动退避重试，第二次成功即返回', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(responseOf(429, { error: 'rate limit' }))
      .mockResolvedValueOnce(
        responseOf(200, {
          result: { success: true, code: '200', result: { ok: 1 } },
        }),
      );

    const pending = buildService().call(
      CREDENTIALS,
      'alibaba.icbu.product.search' as never,
    );
    await jest.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ ok: 1 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('5xx 可重试，次数用尽后抛网络失败', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValue(responseOf(503, { error: 'unavailable' }));

    const pending = buildService().call(
      CREDENTIALS,
      'alibaba.icbu.product.search' as never,
    );
    const result = pending.catch((error) => error);
    await jest.advanceTimersByTimeAsync(5000);
    const error = (await result) as Error;
    // 重试耗尽后走 !ok 分支，保留原始 HTTP 状态而不是笼统的网络失败
    expect(error.message).toContain('HTTP 503');
    expect(global.fetch).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });

  it('4xx 参数错误不重试', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue(responseOf(403, { error: 'forbidden param' }));
    global.fetch = fetchMock;
    await expect(
      buildService().call(CREDENTIALS, 'alibaba.icbu.product.search' as never),
    ).rejects.toThrow('HTTP 403');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ALI1688_MOCK=true 时返回本地假数据，不打网络', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    const data = await buildService({ ALI1688_MOCK: 'true' }).call(
      CREDENTIALS,
      'alibaba.icbu.product.search' as never,
      { pageSize: 5 },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(Array.isArray(data)).toBe(true);
  });
});
