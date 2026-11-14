import { HttpException, HttpStatus } from '@nestjs/common';
import { errorTextOf, isRateLimited, postWithRateLimitRetry, retryAfterMs } from './miaoshou-request';

function rateLimitError(retryAfter = 5) {
  return new HttpException(
    { message: '妙手接口调用频率超限，请稍后重试', code: 'UPSTREAM_RATE_LIMIT', retryAfterMs: retryAfter },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

describe('miaoshou-request', () => {
  it('按结构化 code 识别限流，并读出走退避时长', () => {
    const error = rateLimitError(3000);
    expect(isRateLimited(error)).toBe(true);
    expect(retryAfterMs(error)).toBe(3000);
  });

  it('存量中文文案仍能被识别为限流（过渡期兜底）', () => {
    expect(isRateLimited(new Error('请求频率超限'))).toBe(true);
    expect(isRateLimited(new Error('too many request'))).toBe(true);
    expect(isRateLimited(new Error('参数错误'))).toBe(false);
  });

  it('限流时退避后重试，第二次成功即返回', async () => {
    let calls = 0;
    const run = jest.fn(async () => {
      calls += 1;
      if (calls === 1) throw rateLimitError(5);
      return 'ok';
    });

    await expect(postWithRateLimitRetry(run, 3)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('非限流错误不重试，直接抛出', async () => {
    const run = jest.fn(async () => {
      throw new Error('参数不合法');
    });
    await expect(postWithRateLimitRetry(run, 3)).rejects.toThrow('参数不合法');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('达到重试上限后抛出最后一次错误', async () => {
    const run = jest.fn(async () => {
      throw rateLimitError(1);
    });
    await expect(postWithRateLimitRetry(run, 2)).rejects.toBeInstanceOf(HttpException);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('errorTextOf 能从对象型 message 里取到可读文本', () => {
    const error = new HttpException(
      { message: '缺少 siteCollectItemInfo', code: 'UPSTREAM_ERROR' },
      HttpStatus.BAD_GATEWAY,
    );
    expect(errorTextOf(error)).toBe('缺少 siteCollectItemInfo');
  });
});
