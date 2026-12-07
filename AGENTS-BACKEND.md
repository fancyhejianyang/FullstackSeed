# AGENTS-BACKEND.md

> 后端（`server/`）专属规则与约定。**核心原则：新模块以 `server/src/demo/` 为 demo 复制生成，本文档只写"生成规则"和"必改点"**；跨端契约见 `AGENTS.md`。

## 参考 Demo：`server/src/demo/`

**新增后端模块 = 复制 `server/src/demo/` 的目录结构 → 按业务字段/权限码替换**。

demo 覆盖的能力：

| 文件 | 承担的功能 |
| --- | --- |
| `demo/entities/demo.entity.ts` | 实体（继承 `BaseEntity`，含 id/createdAt/updatedAt/deletedAt） |
| `demo/dto/demo.dto.ts` | Create/Update/Query DTO + class-validator 校验 |
| `demo/demo.service.ts` | 分页 `findAndCount + Like` / 创建 / 更新 / 软删除 / 批量删除 |
| `demo/demo.controller.ts` | RESTful 路由 + `@RequirePermissions('Demo.*')` + `@ApiOperation` |
| `demo/demo.module.ts` | `TypeOrmModule.forFeature([Demo])` + 挂载 controller/service |

**页面/接口不用重复实现**：全局响应包装（`TransformInterceptor`）、异常包装（`HttpExceptionFilter`）、鉴权 `JwtAuthGuard`、权限校验 `PermissionsGuard`、字段校验 `ValidationPipe` —— 这些在 `common/` + `main.ts` 全局生效。

## 目录导航

- `src/main.ts` — 应用入口（helmet/CORS/全局前缀 `api`/ValidationPipe/拦截器/过滤器/Swagger）
- `src/app.module.ts` — 根模块（ConfigModule + Joi/TypeORM 自动建库/挂载全部模块）
- `src/common/` — 公共件（`BaseEntity` / `@Public()` / `@RequirePermissions()` / `@CurrentUser()` / 全局守卫/拦截器/过滤器）
- `src/auth/` — 登录鉴权（JWT strategy + login/profile）
- `src/users/` — 用户模块（`isAdmin` 超管、`SEED_PERMISSIONS`、`SEED_MENUS`归属逻辑、启动创建默认 root）
- `src/roles/` / `src/permissions/` — RBAC 三件套
- `src/menus/` — 菜单模块（`/menus/mine` 按权限返回菜单树 + `SEED_MENUS`）
- `src/demo/` — **CRUD demo**（新模块参考它）
- `src/<module>/` — 业务模块（约定：`*.module.ts` / `*.controller.ts` / `*.service.ts` / `dto/` / `entities/`）
- `src/common/idempotency/` — 写接口幂等（`@Idempotent(scope)` + `IdempotencyInterceptor`，靠 `Idempotency-Key` 头生效）
- `src/common/runtime/` — 运行态存储与集群协作：`KeyValueStore`（内存/Redis 双实现、Redis 故障自动降级）、
  `runScheduledTick`（定时任务集群租约）、`waitForUpstreamSlot`（上游调用排队），配置 `REDIS_URL` 即切 Redis
- `src/migrations/` — TypeORM 迁移（`InitialSchema` 基线 + 增量；历史迁移归档在 `migrations/archive/`）
- `src/channels/miaoshou/temu/` — 妙手 Temu 全托链路的子模块（见下）
- `.env` / `.env.example` — 环境变量

### 妙手 Temu 全托：`channels/miaoshou/temu/`

| 文件 | 职责 |
| --- | --- |
| `miaoshou-category.service.ts` | 类目树缓存/检索、AI 选类目、类目属性规则缓存 |
| `miaoshou-origin.service.ts` | 产地字典与「中文省名 → 妙手地区 ID」换算 |
| `miaoshou-publish.service.ts` | 发布与发布记录轮询 |
| `miaoshou-source-normalizer.ts` | 1688/采集箱资料归一化（属性表、详情、规格、图片） |
| `miaoshou-item-normalizer.ts` | 模型输出 → 妙手 `siteCollectItemInfo`（产地/属性/SKU/平台默认值） |
| `temu-attribute-rules.ts` | 属性规则的**纯函数**：可见性、适用性、缺项整理 |
| `temu-sku-normalizer.ts` | SKU 契约、单位换算、包装默认值 |
| `temu-transform-prompt.ts` | AI 转换的指令正文与目标结构 |
| `miaoshou-request.ts` | 限流退避、错误文本提取 |

`MiaoshouTemuFullService` 只做编排（约 400 行）；新增逻辑请放进上面对应的文件，不要再往主服务堆。

## 多实例与定时任务约定

- 新增 `setInterval` 轮询一律用 `runScheduledTick(name, ttlMs, fn)`（`common/runtime/distributed-lease`）：
  它用集群租约保证同一时刻只有一个实例在跑，单实例下行为不变。
  `ttlMs` 必须大于单次执行的最长耗时，否则慢任务超时后会被另一个实例重复执行。
- 已有 `SELECT ... FOR UPDATE` + `workerId` 抢占的 worker（AI 素材/内容生成/热点/提示词总结）不需要再加租约；
  客服调度用的是 MySQL `GET_LOCK`，同理。
- 多实例部署必须配置 `REDIS_URL`（compose 已内置 redis 容器），否则租约只在进程内有效。
- 调用外部有配额限制的接口（如妙手约 1 次/秒）用 `waitForUpstreamSlot(name, intervalMs)` 排队，
  不要只在自己进程里 sleep。
- 新增写接口（创建/发布/提交类）时评估是否加 `@Idempotent('scope')`：前端超时重试和用户连点都会造成重复写入。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | NestJS 11 |
| 语言 | TypeScript（严格模式） |
| ORM | TypeORM（`synchronize` 已全局关闭，表结构只由迁移管理） |
| 数据库 | MySQL（mysql2） |
| 配置 | @nestjs/config + Joi 校验 |
| 鉴权 | JWT（`JWT_SECRET` / `JWT_EXPIRES_IN`） |
| 加密 | bcrypt（`BCRYPT_SALT_ROUNDS`） |
| 文档 | @nestjs/swagger（`/docs`） |
| 安全 | helmet + CORS |
| 全局 | ValidationPipe / 全局前缀 `api` |

## 开发与构建命令

- 安装：`npm install`
- 开发：`npm run start:dev`（watch）
- 构建：`npm run build`
- TypeORM 实体列校验：`npm run check:entities`（build、test、start 前会自动执行）
- 生产：`npm run start:prod`
- Lint：`npm run lint`
- 测试：`npm run test`
- 生成迁移：`npm run migration:generate -- src/migrations/<Name>`
- 执行迁移：`npm run migration:run`
- 回滚迁移：`npm run migration:revert`
- 既有库登记基线：`npm run migration:baseline`（先 `-- --dry-run` 看计划）
- Swagger：`/docs`

## 编码/改动后检查项

- **JWT `signOptions.expiresIn` 类型**：`configService.get<string>(...)` 会触发 `TS2322`；须 `as JwtModuleOptions['signOptions']`。
- **PowerShell 执行策略**：`npm`/`nest` 直调报 `UnauthorizedAccess`；用 `npm.cmd`。
- **TypeORM `@Column` 类型**：联合类型、对象、数组、接口/类型别名字段必须显式填写 `type`；`npm run check:entities` 会在构建、测试和启动前阻止 `Object` 类型进入 MySQL。

## 黑名单目录（禁止改动）

- `node_modules/` / `dist/` / `coverage/`
- `.env` — 敏感信息不入库（仅维护 `.env.example`）
- `*.tsbuildinfo` / `*.log`

## 白名单目录（AI 可读写）

- `src/**` — 全部源码
- `src/<module>/` — 新模块位置
- `.env.example` — 新增变量时同步
- 工程配置：`package.json` / `tsconfig*.json` / `nest-cli.json` / `eslint.config.mjs` / `.prettierrc`

## 新增业务模块（后端 6 步）

> 目标：新增模块 `Foo`（路由 `/foos`，权限码前缀 `Foo`）。**CRUD 使用 `read/create/update/delete/batchDelete`；AI 等业务动作单独登记与校验**，模块名首字母大写。

1. **复制 demo**：把 `server/src/demo/` 整个目录复制为 `server/src/foos/`，文件重命名为 `foo.*`；类名 `Demo`→`Foo`、`DemoService`→`FoosService` 等。
2. **改字段**：`foos/entities/foo.entity.ts` 与 `foos/dto/foo.dto.ts` 按业务改列/属性；实体名 `@Entity('foos')`。
3. **改权限码**：`foos/foos.controller.ts` 中 `@RequirePermissions('Demo.*')` → `@RequirePermissions('Foo.*')`。
4. **挂载根模块**：`server/src/app.module.ts` imports 加 `FoosModule`。
5. **权限目录**：在 `server/src/permissions/permission-catalog.ts` 登记模块名称与实际支持的动作；新增动作同时补 `PERMISSION_ACTIONS`。`UsersService` 自动补齐动作定义及 admin 权限，普通角色不自动授权。
6. **SEED 菜单**：`server/src/menus/menus.service.ts` `SEED_MENUS` 补 `{ name:'Foo 管理', path:'/foos', icon, sort, permissionCode:'Foo.read' }`。

> **不用重复处理**：全局响应/异常包装、鉴权/权限校验、字段校验、软删除 timestamps、Swagger 装饰器（已被 `@ApiTags`/`@ApiBearerAuth` 覆盖）。

## 模块规格清单（用于向 AI 描述新模块的最小规格）

新模块只需描述以下几点，其余按 `demo/` demo 复用：

- **模块信息**：模块名 `Foo`（帕斯卡）、表名 `foos`、路由 `/foos`、权限码前缀 `Foo`
- **实体字段列表**：字段名 + 类型 + 是否必填 + 是否唯一 + 默认值
- **查询规格**：搜索 keyword 匹配哪些字段 / 是否需要按其他字段筛选（`isActive`/时间范围等）
- **业务规则例外**：如唯一性检查、软删除策略、批量删除限制条件等，如无则默认走 demo
- **权限例外**：默认 5 个权限码；如某接口需要公开（`@Public()`）或额外权限，另说

只要给出上述规格，AI 就能对照 `demo/` demo 生成整套模块。

## 后端 CRUD 通用约定

- **RESTful**：`@Controller('xxx')` + 全局前缀 `api`（如 `POST /api/foos`）
- **分层**：controller 仅路由与入参，业务在 service，数据在 entity
- **入参校验**：DTO + class-validator，全局 `ValidationPipe({ whitelist:true })`
- **响应结构**：`TransformInterceptor` 包 `{ statusCode, data, success, message, timestamp }`；`HttpExceptionFilter` 包错误
- **鉴权**：默认全局 `JwtAuthGuard`；公开加 `@Public()`；权限用 `@RequirePermissions('Module.action')`
- **权限码**：`Module.action` 首字母大写点号，基础动作使用 `read/create/update/delete/batchDelete`；`aiGenerate/aiRefine` 等业务动作须登记目录并在实际执行入口校验
- **业务资源状态**：默认使用 `isActive:boolean`（数据库 `tinyint`，默认 `true`）表达启用/关闭，DTO 查询参数需显式转换布尔值。禁止为普通配置或内容资源增加 `draft/published`、`isDraft/isPublished`、草稿副本、发布版本或发布/回退接口；确有异步任务、人工确认或审批流程时，使用 `pending/running/failed`、`PendingAction` 等真实过程语义，并在需求中明确例外。
- **默认超管**：开发默认 `root/root123`，生产环境必须通过 `ADMIN_PASSWORD` 显式配置；用户表空时启动 seed 自动创建；`isAdmin` 放行一切
- **权限目录兜底**：共用 `permission-catalog.ts` 中的实际模块动作，不生成无实现的组合；启动补齐/恢复内置动作定义，清理旧格式前保留角色完整权限码
- **账号模块**：`users` + `roles` + `permissions` 为必迁基建，详见 `MIGRATION.md`

## 后端易踩坑

- **seed 幂等只补不更新**：已有权限/菜单记录不会被 seed 覆盖；如需修正字段，改 DB 或走管理页
- **表结构只走迁移（硬规则）**：`synchronize` 已关闭（含开发环境）。**改实体字段后必须生成迁移**：`npm run migration:generate -- src/migrations/<Name>`，并与实体改动一起提交。开发环境启动会自动应用未执行迁移（`migrationsRun`），生产由容器启动命令应用
- **数据库迁移**：`src/migrations/1788000000000-InitialSchema.ts` 是唯一基线，`archive/` 里是已被基线取代、无法在空库重放的历史迁移（glob 不递归，不会被执行）。新库直接 `migration:run`；既有的 synchronize 库先 `migration:baseline` 再 `migration:run`。改动表结构一律新增迁移，不要改基线
- **权限动作命名**：严禁用 `view/edit`（旧值），一律 `read/update`
- **菜单权限归属**：业务菜单 seed 必须显式配置 `permissionCode:'Module.read'`，避免权限点与菜单归属不清晰
- **不要在 controller 里写业务**：所有查询组装/事务/领域校验放到 service
- **软删除**：走 `softDelete`（`BaseEntity` 已提供 `deletedAt`），不要 `remove` 硬删
- **不要复制草稿发布模型**：新增模块从 demo 复制后保留 `isActive` 即可；历史迁移可读取旧字段完成一次性转换，但新实体、DTO、接口、菜单和测试不得继续暴露“草稿/发布”生命周期。

## 提交前检查（与 CI 一致）

`.github/workflows/ci.yml` 在 `main` 与 PR 上执行，本地提交前至少跑一遍同样的命令：

```bash
cd server && npm run build && npm test   # build 内含实体列校验
cd web && npm run type-check && npm run build
```

前端 `npm run build` 比 `type-check` 更严格（`vue-tsc -b` 走项目引用），只跑 type-check 可能漏掉模板里的类型错误，两个都要过。

## 写接口幂等

会产生外部副作用的写接口（建品、发布、扣费类调用）应接入幂等：

```ts
@Post('xxx')
@UseInterceptors(IdempotencyInterceptor)
@Idempotent('业务域.动作', 600)   // 第二个参数是结果保留秒数
handler() {}
```

前端用 `@/utils/idempotency` 的 `idempotencyKeyFor(scope, targetId)` 取键，
请求成功后 `releaseIdempotencyKey`，这样「失败重试」不会重复执行、「成功后再点」是新的操作。
不带 `Idempotency-Key` 的调用不启用幂等，存量脚本不受影响。
