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

  it('helper 只透传，不再叠加第二层重试（重试已下沉到客户端）', async () => {
    const run = jest.fn(async () => {
      throw rateLimitError(1);
    });
    await expect(postWithRateLimitRetry(run, 3)).rejects.toBeInstanceOf(
      HttpException,
    );
    // 若在这里也重试，客户端 2 次 × helper 3 次 = 6 次，会把已限流的账号打得更死
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('非限流错误同样只调用一次', async () => {
    const run = jest.fn(async () => {
      throw new Error('参数不合法');
    });
    await expect(postWithRateLimitRetry(run)).rejects.toThrow('参数不合法');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('errorTextOf 能从对象型 message 里取到可读文本', () => {
    const error = new HttpException(
      { message: '缺少 siteCollectItemInfo', code: 'UPSTREAM_ERROR' },
      HttpStatus.BAD_GATEWAY,
    );
    expect(errorTextOf(error)).toBe('缺少 siteCollectItemInfo');
  });
});
