import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import type { RequestWithContext } from '../middleware/request-context.middleware';

/**
 * 统一错误响应结构：{ statusCode, message, success:false, path, requestId, timestamp }
 *
 * 日志策略：
 * - 5xx 记 error 级（带堆栈），非 HttpException 一律视为未预期错误；
 * - 429 记 warn（限流是运维信号，不是代码 bug）；
 * - 其余 4xx 记 debug，避免参数校验把日志刷满。
 *
 * 对外策略：非 HttpException 的 500 不返回原始错误文本（可能是 SQL / 上游细节），
 * 只给 requestId，让用户带着编号来找日志。
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithContext>();
    const isHttpException = exception instanceof HttpException;
    const status = isHttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    const raw = isHttpException
      ? exception.getResponse()
      : (exception?.message ?? 'Internal Server Error');
    const message = typeof raw === 'object' ? raw?.message : raw;
    const headerId = request?.headers?.['x-request-id'];
    const requestId =
      request?.requestId ??
      (typeof headerId === 'string' ? headerId : undefined);

    this.log(exception, status, request, requestId);

    response.status(status).json({
      statusCode: status,
      // 未预期错误不把内部信息透给调用方
      message: isHttpException
        ? message
        : '服务器内部错误，请凭 requestId 联系管理员',
      success: false,
      path: request?.url,
      requestId,
      timestamp: new Date().toISOString(),
    });
  }

  private log(
    exception: any,
    status: number,
    request: RequestWithContext,
    requestId?: string,
  ): void {
    const method = request?.method ?? '-';
    const url = request?.url ?? '-';
    const userId = (request as any)?.user?.userId ?? '-';
    const duration = request?.startedAt
      ? `${Date.now() - request.startedAt}ms`
      : '-';
    const text =
      exception instanceof HttpException
        ? this.messageOf(exception)
        : (exception?.message ?? String(exception ?? ''));
    const line = `${method} ${url} ${status} ${duration} user=${userId} requestId=${requestId ?? '-'} ${text}`;

    if (status >= 500) {
      this.logger.error(
        line,
        exception instanceof Error ? exception.stack : undefined,
      );
      return;
    }
    if (status === HttpStatus.TOO_MANY_REQUESTS) {
      this.logger.warn(line);
      return;
    }
    this.logger.debug(line);
  }

  private messageOf(exception: HttpException): string {
    const response = exception.getResponse();
    if (typeof response === 'string') return response;
    const message = (response as { message?: unknown })?.message;
    return Array.isArray(message) ? message.join('; ') : String(message ?? '');
  }
}
