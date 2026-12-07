import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MiaoshouClientService } from './miaoshou-client.service';

function responseOf(options: {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}) {
  const headers = new Map(
    Object.entries(options.headers ?? {}).map(([key, value]) => [
      key.toLowerCase(),
      value,
    ]),
  );
  return {
    ok: options.status >= 200 && options.status < 300,
    status: options.status,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    json: async () => {
      if (options.body === undefined) throw new Error('invalid json');
      return options.body;
    },
  } as unknown as Response;
}

function build(
  configured = true,
  overrides: Record<string, unknown> = {},
) {
  const values: Record<string, unknown> = configured
    ? { MIAOSHOU_APP_KEY: 'key', MIAOSHOU_APP_SECRET: 'secret', ...overrides }
    : {};
  const config = { get: (key: string) => values[key] };
  return new MiaoshouClientService(config as never);
}

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

describe('MiaoshouClientService', () => {
  it('成功时原样返回妙手响应体', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      responseOf({ status: 200, body: { code: 'success', data: { ok: 1 } } }),
    );
    await expect(build().post('/x', {})).resolves.toEqual({
      code: 'success',
      data: { ok: 1 },
    });
  });

  it('凭证未配置时直接 503，不打网络', async () => {
    global.fetch = jest.fn();
    await expect(build(false).post('/x', {})).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('429 折成限流异常，并带出 Retry-After', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        responseOf({ status: 429, body: { code: 429, message: 'too many request' }, headers: { 'retry-after': '2' } }),
      );

    const error = await build(true, { MIAOSHOU_MAX_RETRIES: 0 })
      .post('/x', {})
      .catch((e) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_RATE_LIMIT',
      retryAfterMs: 2000,
    });
  });

  it('HTTP 200 但文案是频率超限，同样按限流处理', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        responseOf({ status: 200, body: { code: 'fail', message: '请求频率超限，请稍后重试' } }),
      );

    const error = await build(true, { MIAOSHOU_MAX_RETRIES: 0 })
      .post('/x', {})
      .catch((e) => e);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_RATE_LIMIT',
      retryAfterMs: 1200,
    });
  });

  it('妙手授权失效返回 502 而非 401，避免前端误判登录过期', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        responseOf({ status: 401, body: { message: '签名无效' } }),
      );

    const error = await build().post('/x', {}).catch((e) => e);
    expect(error).toBeInstanceOf(BadGatewayException);
    expect((error as HttpException).getStatus()).toBe(502);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_AUTH',
    });
  });

  it('网络异常折成 502 UPSTREAM_NETWORK', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const error = await build().post('/x', {}).catch((e) => e);
    expect((error as HttpException).getStatus()).toBe(502);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_NETWORK',
    });
  });

  it('超时折成 504 UPSTREAM_TIMEOUT，而不是普通 502', async () => {
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    global.fetch = jest.fn().mockRejectedValue(timeout);

    const error = await build().post('/x', {}).catch((e) => e);
    expect(error).toBeInstanceOf(GatewayTimeoutException);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_TIMEOUT',
    });
  });

  it('429 后自动退避重试，第二次成功即返回', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        responseOf({
          status: 429,
          body: { code: 429, message: 'too many request' },
          headers: { 'retry-after': '1' },
        }),
      )
      .mockResolvedValueOnce(
        responseOf({ status: 200, body: { code: 'success', data: { ok: 1 } } }),
      );

    const pending = build(true, { MIAOSHOU_MAX_RETRIES: 2 }).post('/x', {});
    await jest.advanceTimersByTimeAsync(1300);
    await expect(pending).resolves.toEqual({ code: 'success', data: { ok: 1 } });
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('重试用尽后抛限流异常，不会无限重试', async () => {
    jest.useFakeTimers();
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        responseOf({
          status: 429,
          body: { code: 429, message: 'too many request' },
          headers: { 'retry-after': '1' },
        }),
      );

    const pending = build(true, { MIAOSHOU_MAX_RETRIES: 1 }).post('/x', {});
    const error = pending.catch((e) => e);
    await jest.advanceTimersByTimeAsync(3000);
    const resolved = await error;
    expect(resolved).toBeInstanceOf(HttpException);
    expect((resolved as HttpException).getStatus()).toBe(429);
    // 1 次首发 + 1 次重试
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('超时和网络错误不重试（POST 可能已执行，重试有重复建品风险）', async () => {
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    const fetchMock = jest.fn().mockRejectedValue(timeout);
    global.fetch = fetchMock;

    await build(true, { MIAOSHOU_MAX_RETRIES: 2 })
      .post('/x', {})
      .catch(() => undefined);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('非 JSON 响应不被当成成功', async () => {
    global.fetch = jest.fn().mockResolvedValue(responseOf({ status: 200 }));
    const error = await build().post('/x', {}).catch((e) => e);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: 'UPSTREAM_INVALID_RESPONSE',
    });
  });
});
