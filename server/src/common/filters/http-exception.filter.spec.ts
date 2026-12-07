import {
  BadGatewayException,
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

function hostOf(request: Record<string, unknown>) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('HttpExceptionFilter', () => {
  let filter: HttpExceptionFilter;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
  });

  it('未预期错误返回 500，只给 requestId 不透内部信息', () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { host, status, json } = hostOf({
      method: 'POST',
      url: '/api/x',
      requestId: 'req-12345678',
      startedAt: Date.now(),
    });

    filter.catch(new Error('ER_NO_SUCH_TABLE: table users does not exist'), host);

    expect(status).toHaveBeenCalledWith(500);
    const body = json.mock.calls[0][0];
    expect(body).toMatchObject({
      statusCode: 500,
      success: false,
      path: '/api/x',
      requestId: 'req-12345678',
    });
    expect(body.message).toBe('服务器内部错误，请凭 requestId 联系管理员');
    expect(body.message).not.toContain('ER_NO_SUCH_TABLE');

    // 5xx 必须进日志，且带堆栈
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [line, stack] = errorSpy.mock.calls[0];
    expect(String(line)).toContain('requestId=req-12345678');
    expect(String(line)).toContain('ER_NO_SUCH_TABLE');
    expect(String(stack)).toContain('Error');
    errorSpy.mockRestore();
  });

  it('HttpException 保留原始提示语', () => {
    const { host, status, json } = hostOf({ method: 'POST', url: '/api/y' });
    filter.catch(new BadRequestException('缺少 siteCollectItemInfo'), host);

    expect(status).toHaveBeenCalledWith(400);
    expect(json.mock.calls[0][0].message).toBe('缺少 siteCollectItemInfo');
  });

  it('上游 5xx（502/503）按 error 记录，提示语保留', () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { host, status, json } = hostOf({ method: 'POST', url: '/api/z' });

    filter.catch(new BadGatewayException('妙手 API 暂时不可用'), host);
    expect(status).toHaveBeenCalledWith(502);
    expect(json.mock.calls[0][0].message).toBe('妙手 API 暂时不可用');
    expect(errorSpy).toHaveBeenCalledTimes(1);

    filter.catch(new ServiceUnavailableException('妙手 API 凭证未配置'), host);
    expect(errorSpy).toHaveBeenCalledTimes(2);
    errorSpy.mockRestore();
  });

  it('4xx 不按 error 记录，避免参数校验刷满日志', () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const debugSpy = jest.spyOn(Logger.prototype, 'debug').mockImplementation();
    const { host } = hostOf({ method: 'GET', url: '/api/w' });

    filter.catch(new BadRequestException('参数不对'), host);

    expect(errorSpy).not.toHaveBeenCalled();
    expect(debugSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
    debugSpy.mockRestore();
  });

  it('校验管道的 message 数组能被展平进日志', () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { host, json } = hostOf({ method: 'POST', url: '/api/v' });

    filter.catch(
      new BadRequestException({ message: ['shopIds 不能为空', 'detailIds 不能为空'] }),
      host,
    );

    expect(json.mock.calls[0][0].message).toEqual([
      'shopIds 不能为空',
      'detailIds 不能为空',
    ]);
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
