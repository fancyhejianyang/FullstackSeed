import { Controller, Get, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../common/decorators/public.decorator';

/**
 * 公开的运行时配置：不鉴权、不含敏感信息。
 *
 * 用途是让浏览器插件自己找到后端地址——插件在后台页面读 `<meta name="fullstackseed-api">`，
 * 再由前端把它写进页面。这样换了 IP 或域名，同事不用再手改插件里的地址。
 */
@ApiTags('PublicConfig')
@Controller('public-config')
export class PublicConfigController {
  constructor(private readonly configService: ConfigService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: '运行时配置（前端/插件自动发现后端地址）' })
  getConfig(@Req() req: Request) {
    return {
      product: 'FullstackSeed',
      apiBaseUrl: this.resolveApiBase(req),
      uploadPublicBaseUrl: this.trimUrl(
        this.configService.get<string>('UPLOAD_PUBLIC_BASE_URL', ''),
      ),
      webOrigin: this.trimUrl(
        this.configService.get<string>('SITE_ORIGIN', ''),
      ),
    };
  }

  /**
   * 优先用显式配置（部署到 nginx/域名后由 .env 指定）；
   * 否则按请求的 Host 拼——本机内网共享时就是 `http://192.168.1.230:4000`。
   * 前端经 vite 代理访问时 Host 带的是 5173，所以端口一律取后端自己的 PORT。
   */
  private resolveApiBase(req: Request): string {
    const configured = this.trimUrl(
      this.configService.get<string>('PUBLIC_API_BASE_URL', ''),
    );
    if (configured) return configured;

    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '')
      .split(',')[0]
      .trim();
    const protocol = forwardedProto || req.protocol || 'http';
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? '')
      .split(',')[0]
      .trim();
    const host = forwardedHost || String(req.headers.host ?? '');
    const hostname = host.replace(/:\d+$/, '') || 'localhost';
    const port = Number(this.configService.get<number>('PORT', 4000));
    const suffix = port === 80 || port === 443 ? '' : `:${port}`;
    return `${protocol}://${hostname}${suffix}`;
  }

  private trimUrl(value: string | undefined) {
    return (value ?? '').trim().replace(/\/+$/, '');
  }
}
