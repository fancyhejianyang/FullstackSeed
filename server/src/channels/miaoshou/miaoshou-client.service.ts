import { createHmac } from 'node:crypto';
import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MIAOSHOU_BASE_URL } from './miaoshou-endpoints';

@Injectable()
export class MiaoshouClientService {
  private readonly logger = new Logger(MiaoshouClientService.name);
  constructor(private readonly config: ConfigService) {}
  isConfigured() { return Boolean(this.config.get('MIAOSHOU_APP_KEY') && this.config.get('MIAOSHOU_APP_SECRET')); }

  async post<T = unknown>(path: string, payload: Record<string, unknown> = {}): Promise<T> {
    const key = this.config.get<string>('MIAOSHOU_APP_KEY');
    const secret = this.config.get<string>('MIAOSHOU_APP_SECRET');
    if (!key || !secret) throw new ServiceUnavailableException('妙手 API 凭证未配置');
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = createHmac('sha256', secret).update(`${secret}${path}${timestamp}${key}${body}${secret}`).digest('hex');
    let response: Response;
    try {
      response = await fetch(`${MIAOSHOU_BASE_URL}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-app-key': key, 'x-timestamp': timestamp, 'x-sign': sign }, body, signal: AbortSignal.timeout(20000) });
    } catch (error) {
      this.logger.warn(`妙手接口网络失败 path=${path}: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new BadGatewayException('妙手 API 暂时不可用');
    }
    let data: Record<string, unknown>;
    try { data = await response.json() as Record<string, unknown>; }
    catch { throw new BadGatewayException(`妙手 API 返回无效 JSON（HTTP ${response.status}）`); }
    if (!response.ok || data.result === 'fail' || (data.code && data.code !== 'success')) {
      this.logger.warn(`妙手接口返回错误 path=${path} code=${String(data.code ?? response.status)}`);
      throw new BadGatewayException({ message: data.message || `妙手 API 调用失败（HTTP ${response.status}）`, code: data.code ?? response.status });
    }
    return data as T;
  }
}
