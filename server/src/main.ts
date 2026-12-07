import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import express from 'express';
import helmet from 'helmet';
import { join } from 'node:path';
import { AppModule } from './app.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { requestContext } from './common/middleware/request-context.middleware';
import { initializeApplication } from './common/application-lifecycle';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  await initializeApplication(app, async () => {
    const configService = app.get(ConfigService);

    // 请求编号：错误响应与日志共用同一个 requestId，便于定位
    app.use(requestContext);

    // 安全
    app.use(helmet());
    const corsOrigin = configService.get<string>('CORS_ORIGIN', '*');
    app.enableCors({
      origin:
        corsOrigin === '*'
          ? true
          : corsOrigin
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
    });

    // 全局 API 前缀
    app.setGlobalPrefix('api');

    // 上传文件静态访问地址。上传接口返回完整 URL，业务表只保存可直接预览/下载的地址。
    // helmet 默认给静态资源加 `Cross-Origin-Resource-Policy: same-origin`，
    // 页面在 localhost、图走公网隧道域名时浏览器会直接拦掉（表现就是"图片加载失败"），
    // 这里对 /uploads 放开到 cross-origin——图片本来就是给外部平台抓的，不涉及用户数据。
    app.use(
      '/uploads',
      express.static(join(process.cwd(), 'uploads'), {
        setHeaders: (res) => {
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        },
      }),
    );

    // 全局校验管道
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );

    // 全局响应拦截器（统一成功结构）与异常过滤器（统一错误结构）
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new HttpExceptionFilter());

    // Swagger 配置
    const config = new DocumentBuilder()
      .setTitle('FullstackSeed API')
      .setDescription('FullstackSeed 后端接口文档')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document);

    const port = configService.get<number>('PORT', 4000);
    await app.listen(port);
    console.log(`Application is running on: ${await app.getUrl()}`);
    console.log(
      `Swagger documentation available at: ${await app.getUrl()}/docs`,
    );
  });
}
void bootstrap().catch((error: unknown) => {
  Logger.error(
    `应用启动失败：${error instanceof Error ? error.message : String(error)}`,
    error instanceof Error ? error.stack : undefined,
    'Bootstrap',
  );
  process.exitCode = 1;
});
