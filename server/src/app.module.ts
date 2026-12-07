import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD } from '@nestjs/core';
import * as Joi from 'joi';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { DemoModule } from './demo/demo.module';
import { ContentArticlesModule } from './content-articles/content-articles.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { RolesModule } from './roles/roles.module';
import { PermissionsModule } from './permissions/permissions.module';
import { MenusModule } from './menus/menus.module';
import { ModuleModelsModule } from './module-models/module-models.module';
import { ChannelsModule } from './channels/channels.module';
import { LogRecordsModule } from './log-records/log-records.module';
import { DataImportModule } from './data-import/data-import.module';
import { UploadsModule } from './uploads/uploads.module';
import { StorageConfigModule } from './storage-config/storage-config.module';
import { PublicConfigModule } from './public-config/public-config.module';
import { KnowledgeAiProvidersModule } from './knowledge-ai-providers/knowledge-ai-providers.module';
import { KnowledgeAiChatModule } from './knowledge-ai-chat/knowledge-ai-chat.module';
import { CustomerServiceModule } from './customer-service/customer-service.module';
import { KnowledgeBasesModule } from './knowledge-bases/knowledge-bases.module';
import { MineruConfigsModule } from './mineru-configs/mineru-configs.module';
import { ExternalAppsModule } from './external-apps/external-apps.module';
import { AiFeatureConfigsModule } from './ai-feature-configs/ai-feature-configs.module';
import { KnowledgeRetrievalConfigsModule } from './knowledge-retrieval-configs/knowledge-retrieval-configs.module';
import { KnowledgeRoutingRulesModule } from './knowledge-routing-rules/knowledge-routing-rules.module';
import { KnowledgeChunkConfigsModule } from './knowledge-chunk-configs/knowledge-chunk-configs.module';
import { VectorConfigsModule } from './vector-configs/vector-configs.module';
import { DocumentParseRulesModule } from './document-parse-rules/document-parse-rules.module';
import { KnowledgeStandardQasModule } from './knowledge-standard-qas/knowledge-standard-qas.module';
import { KnowledgeColloquialTermsModule } from './knowledge-colloquial-terms/knowledge-colloquial-terms.module';
import { AiCommandDefinitionsModule } from './ai-command-definitions/ai-command-definitions.module';
import { ProductCatalogModule } from './product-catalog/product-catalog.module';
import { AiWorkflowsModule } from './ai-workflows/ai-workflows.module';
import { AgentAppsModule } from './agent-apps/agent-apps.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ThirdPartyConfigModule } from './third-party-config/third-party-config.module';
import { ManagedFilesModule } from './managed-files/managed-files.module';
import { AiMaterialsModule } from './ai-materials/ai-materials.module';
import { ComfyUiModule } from './comfyui/comfyui.module';
import { VisualPromptTemplatesModule } from './visual-prompt-templates/visual-prompt-templates.module';
import { HotTopicsModule } from './hot-topics/hot-topics.module';
import { ModelEndpointsModule } from './model-endpoints/model-endpoints.module';
import { IdempotencyModule } from './common/idempotency/idempotency.module';
import { RuntimeModule } from './common/runtime/runtime.module';

@Module({
  imports: [
    ModelEndpointsModule,
    // 写接口幂等（全局可用，@Idempotent + IdempotencyInterceptor）
    IdempotencyModule,
    // 运行态存储（租约/短缓存）：配了 REDIS_URL 自动走 Redis，否则进程内
    RuntimeModule,
    // 配置模块（全局），含 env 校验
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validationSchema: Joi.object({
        PORT: Joi.number().default(3000),
        DB_HOST: Joi.string().required(),
        DB_PORT: Joi.number().default(3306),
        DB_USER: Joi.string().required(),
        DB_PASS: Joi.string().allow('').required(),
        DB_NAME: Joi.string().required(),
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),
        CORS_ORIGIN: Joi.string().default('*'),
        JWT_SECRET: Joi.when('NODE_ENV', {
          is: 'production',
          then: Joi.string().min(32).required(),
          otherwise: Joi.string().default('fullstack_seed_secret'),
        }),
        JWT_EXPIRES_IN: Joi.string().default('7d'),
        BCRYPT_SALT_ROUNDS: Joi.number().integer().min(4).max(15).default(10),
        CONTENT_GENERATION_TIMEOUT_SECONDS: Joi.number()
          .integer()
          .min(60)
          .max(900)
          .default(300),
        UPLOAD_PUBLIC_BASE_URL: Joi.string().allow('').default(''),
        CHROMA_URL: Joi.string().allow('').default('http://localhost:8000'),
        CHROMA_COLLECTION: Joi.string().allow('').default('knowledge_chunks'),
        CHROMA_TENANT: Joi.string().allow('').default('default_tenant'),
        CHROMA_DATABASE: Joi.string().allow('').default('default_database'),
        CHROMA_TOKEN: Joi.string().allow('').default(''),
        REDIS_URL: Joi.string().allow('').default(''),
        MIAOSHOU_APP_KEY: Joi.string().allow('').default(''),
        // 妙手账号约 1 次/秒：小于该间隔的调用会在运行态存储里排队（多实例共享）；0 关闭
        MIAOSHOU_MIN_INTERVAL_MS: Joi.number().integer().min(0).max(60000).default(1200),
        // 撞 429 后客户端自动重试的次数（只重试限流；超时/网络错误不重试，避免重复建品）
        MIAOSHOU_MAX_RETRIES: Joi.number().integer().min(0).max(5).default(2),
        MIAOSHOU_APP_SECRET: Joi.string().allow('').default(''),
        ADMIN_PASSWORD: Joi.when('NODE_ENV', {
          is: 'production',
          then: Joi.string().min(8).required(),
          otherwise: Joi.string().default('root123'),
        }),
      }),
    }),
    // TypeORM 数据库模块
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => {
        const host = configService.get<string>('DB_HOST', '127.0.0.1');
        const port = configService.get<number>('DB_PORT', 3306);
        const username = configService.get<string>('DB_USER', 'root');
        const password = configService.get<string>('DB_PASS', '');
        const database = configService.get<string>('DB_NAME', 'fullstack_seed');
        const isProduction =
          configService.get<string>('NODE_ENV', 'development') === 'production';

        // 首次启动自动建库（TypeORM 不会自动创建数据库实例）
        const mysql = require('mysql2/promise');
        const connection = await mysql.createConnection({
          host,
          port,
          user: username,
          password,
        });
        await connection.query(
          `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
        );
        await connection.end();

        return {
          type: 'mysql',
          host,
          port,
          username,
          password,
          database,
          entities: [__dirname + '/**/*.entity{.ts,.js}'],
          // 表结构只由迁移管理：显式关闭自动同步，避免「改实体就悄悄 ALTER 表」
          // 导致开发库/生产库结构漂移、迁移基线失效。
          synchronize: false,
          migrations: [__dirname + '/migrations/!(*.spec){.ts,.js}'],
          // 开发环境自动应用未执行迁移，改完实体生成迁移后重启即可生效；
          // 生产由部署步骤显式执行（见 deploy/Dockerfile.server 的启动命令）。
          migrationsRun: !isProduction,
          driver: require('mysql2'),
          connectorPackage: 'mysql2',
        };
      },
    }),
    UsersModule,
    AuthModule,
    RolesModule,
    PermissionsModule,
    MenusModule,
    ModuleModelsModule,
    LogRecordsModule,
    DataImportModule,
    StorageConfigModule,
    PublicConfigModule,
    UploadsModule,
    KnowledgeAiProvidersModule,
    AiFeatureConfigsModule,
    AiWorkflowsModule,
    AgentAppsModule,
    DashboardModule,
    ThirdPartyConfigModule,
    ManagedFilesModule,
    AiMaterialsModule,
    ComfyUiModule,
    VisualPromptTemplatesModule,
    HotTopicsModule,
    KnowledgeRetrievalConfigsModule,
    KnowledgeRoutingRulesModule,
    KnowledgeStandardQasModule,
    KnowledgeColloquialTermsModule,
    ProductCatalogModule,
    AiCommandDefinitionsModule,
    KnowledgeChunkConfigsModule,
    VectorConfigsModule,
    DocumentParseRulesModule,
    KnowledgeAiChatModule,
    CustomerServiceModule,
    ExternalAppsModule,
    MineruConfigsModule,
    KnowledgeBasesModule,
    DemoModule,
    ContentArticlesModule,
    ChannelsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      // 全局 JWT 守卫（@Public() 接口跳过）—— 先鉴权（是否登录）
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      // 全局权限守卫 —— 后鉴权（是否有权限），@RequirePermissions 标注
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
