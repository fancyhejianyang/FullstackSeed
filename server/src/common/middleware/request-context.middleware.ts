import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

/** 请求上下文上挂的字段，供日志与错误响应使用 */
export interface RequestWithContext extends Request {
  requestId?: string;
  startedAt?: number;
}

/** 客户端可沿用上游网关传入的编号，方便和 nginx / 前端日志对齐 */
export const REQUEST_ID_HEADER = 'x-request-id';

function readIncomingId(req: Request): string {
  const header = req.headers[REQUEST_ID_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  const text = typeof value === 'string' ? value.trim() : '';
  // 只接受可控字符集，避免把任意输入回显到响应头或日志
  return /^[A-Za-z0-9._:-]{8,64}$/.test(text) ? text : '';
}

/**
 * 给每个请求分配 requestId，并回写到响应头。
 *
 * 目的：5xx 时前端拿到的错误体里带编号，服务端日志也用同一个编号，
 * 排障时不用再靠时间戳猜是哪一条请求。
 */
export function requestContext(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  const requestId = readIncomingId(req) || randomUUID();
  req.requestId = requestId;
  req.startedAt = Date.now();
  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
}
