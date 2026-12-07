# FullstackSeed

FullstackSeed 是一个面向中后台与 AI 业务的全栈项目开发框架 / 平台基座。它不仅提供登录鉴权、权限、菜单、日志、文件与标准 CRUD 等通用能力，也已经集成知识库检索、商品与 SKU、AI 客服、人工接待和内部 Agent 工作台，可用于快速搭建企业管理系统、知识服务和智能业务应用。

项目采用前后端分离架构，同时包含管理后台、NestJS API 服务和面向访客的客服 H5。业务模块可以沿用项目内 Demo 与公共组件继续扩展，无需重复搭建基础设施。

## 项目组成

| 子项目 | 技术与职责 | 默认地址 |
| --- | --- | --- |
| [`server/`](server/) | NestJS 11 API；鉴权、RBAC、业务服务、AI 调用、任务与数据持久化 | `http://localhost:4000` |
| [`web/`](web/) | Vue 3 管理后台；配置、运营、客服接待和 Agent 工作台 | `http://localhost:5173` |
| [`customer-service-h5/`](customer-service-h5/) | 原生 HTML / CSS / JavaScript 客服访客端；AI 排队、流式消息、转人工和会话恢复 | 本地静态服务地址 |
| [`chroma-server/`](chroma-server/) | 本地 Chroma 向量服务的安装与启动脚本 | `http://localhost:8000` |

```text
管理后台 web ───────────────┐
                            ├── server ── MySQL
客服 H5 customer-service-h5 ┘      ├── Chroma
                                   └── AI / OCR / 文件服务
```

## 已有能力

### 全栈后台基座

- JWT 登录鉴权、用户、角色、权限、动态菜单和操作日志。
- 标准列表、表单、弹窗、详情、导入、上传和存储配置等公共能力。
- NestJS 标准业务模块与 Vue 标准页面 Demo，可按统一字段和权限码复制扩展。
- Swagger 接口文档、TypeORM 实体检查、数据库迁移和开发环境表结构同步。

### 知识库与 AI 检索

- 知识库、分类、文档、分段、标准问答和口语词库管理。
- 文档解析、OCR / MinerU 配置、分段策略、向量化与 Chroma 检索。
- 检索配置、路由规则、混合检索与回答记录，支持知识库问答链路追踪。
- AI 供应商账号、模型能力与业务功能配置。

### 商品、AI 客服与人工接待

- 产品、SKU 与自定义参数管理，支持面向客服问答的业务查询。
- 按应用隔离的公开客服会话、AI 并发限制、满额排队和会话级 SSE。
- 访客主动转人工、后台客服接手、人工连续交流、返回 AI 与会话恢复。
- 独立客服 H5 与后台接待页，共用服务端权威会话和消息记录。

### 内部 Agent

- Agent 应用、模型账号与多模型调度策略配置。
- 业务工具注册、员工使用范围、写入确认与审批记录。
- 工作台自然语言交互、工具执行记录、图片理解和图片生成能力接入。
- 以现有业务模块为工具来源，逐步把“查询 + 回答”和“录入 + 反馈”纳入统一执行链路。

## 技术栈

- 后端：NestJS 11、TypeScript、TypeORM、MySQL、JWT、Swagger、Jest。
- 管理后台：Vue 3、Vite、TypeScript、Element Plus、Pinia、Vue Router。
- 知识与 AI：LangChain、OpenAI 兼容接口、Chroma、Tesseract.js、MinerU 接入。
- 客服访客端：原生 HTML、CSS、JavaScript，无前端框架与第三方运行时依赖。

## 目录结构

```text
FullstackSeed/
├─ server/                 # NestJS 后端
├─ web/                    # Vue 管理后台
├─ customer-service-h5/    # 客服访客 H5
├─ chroma-server/          # Chroma 本地运行脚本
├─ MD/                     # 业务专题与字段说明
├─ AGENTS*.md              # AI 协作与前后端开发规范
├─ MIGRATION.md            # 标准模块迁移说明
└─ CHANGELOG.md            # 变更快照
```

后端几个容易踩坑的目录：

| 目录 | 说明 |
| --- | --- |
| `server/src/common/runtime/` | 运行态存储（内存/Redis）+ 定时任务集群租约 + 上游调用排队；配 `REDIS_URL` 切 Redis，Redis 故障自动降级 |
| `server/src/common/idempotency/` | 写接口幂等（`@Idempotent` + `Idempotency-Key`），重试不会重复建品/重复发布 |
| `server/src/channels/miaoshou/temu/` | 妙手 Temu 全托链路：类目、产地、发布、货源归一化、属性规则、SKU 整形、提示词，各自独立可测 |
| `server/src/migrations/` | 表结构只由迁移管理（`synchronize` 已关闭），历史迁移归档在 `migrations/archive/` |

## 快速开始

### 1. 环境准备

- Node.js 与 npm（建议使用当前长期支持版本）。
- MySQL。
- Python（仅在本地运行 Chroma 时需要）。

### 2. 配置后端

在仓库根目录执行：

```powershell
Copy-Item server/.env.example server/.env
```

然后按本机环境修改 `server/.env` 中的数据库、JWT、跨域、上传和 Chroma 配置，并在 MySQL 中创建对应数据库。开发环境默认数据库名为 `fullstack_seed`。

### 3. 启动后端

```powershell
Set-Location server
npm install
npm run start:dev
```

- API 前缀：`http://localhost:4000/api`
- Swagger：`http://localhost:4000/docs`

开发环境首次启动会创建超级管理员 `root`，示例密码为 `root123`。生产环境必须通过 `ADMIN_PASSWORD` 设置强密码，同时更换 `JWT_SECRET` 并限制 `CORS_ORIGIN`。

### 4. 启动管理后台

另开终端：

```powershell
Set-Location web
npm install
npm run dev
```

访问 `http://localhost:5173`。开发服务器会将 `/api` 和 `/uploads` 代理到 `http://localhost:4000`。

### 5. 启动本地向量服务（可选）

使用知识向量检索时，另开终端执行：

```powershell
Set-Location server
npm run chroma:install
npm run chroma:start
```

Chroma 默认地址为 `http://localhost:8000`，可通过 `server/.env` 调整。

### 6. 启动客服 H5（可选）

先在 [`customer-service-h5/js/receptionApi.js`](customer-service-h5/js/receptionApi.js) 中配置服务端 `baseUrl` 和已启用客服应用的 `appid`，再从仓库根目录启动静态服务：

```powershell
python -m http.server 8080 --directory customer-service-h5
```

访问 `http://localhost:8080`。正式部署应使用 HTTPS，并在后端应用与跨域配置中登记真实来源。客服协议、凭证和会话隔离规则见 [`customer-service-h5/RECEPTION.md`](customer-service-h5/RECEPTION.md)。

### 7. 改完代码后发布给同事（内网共享）

共享场景下不要用 `npm run dev` 对外提供服务（开发模式按需编译，多人同时用会明显卡）。在仓库根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\publish.ps1
```

脚本会依次完成：对比上次发布判断哪些目录有改动 → 编译后端与前端 → 停掉占用 4000/5173 的旧进程 → 以生产模式启动（`server/dist` + `vite preview`）→ 等待健康检查 → 打印内网访问地址和「需要通知同事的动作」。

常用开关：

```powershell
.\publish.ps1 -SkipBuild      # 只重启，不重新编译
.\publish.ps1 -SkipRestart    # 只编译并输出通知清单，不动正在跑的服务
```

输出里的通知清单会明确指出本次改动是否需要同事配合：前端改动需 `Ctrl+Shift+R` 硬刷新；`browser-extension/` 改动需重新分发插件 zip（插件没有 `update_url`，不会自动更新）；`deploy/` 改动需重新部署服务器。运行日志在 `.tmp/logs`。

#### 每天开工：`daily-start.ps1`

妙手写入要求公网图片地址，而临时隧道每次启动都会换域名，且新域名必须重启后端才会生效。这两步已经合并：

```powershell
.\daily-start.ps1          # 起隧道 + 重启服务 + 校验（推荐每天开工执行一次）
.\daily-start.ps1 -Build   # 额外先编译前后端
```

它触发的是同一个 SYSTEM 任务（隧道与服务都由 SYSTEM 拉起），自己不起常驻进程。脚本会校验：后端 4000、前端 5173、隧道进程、公网 `/docs`、一张真实图片能否被公网读到。

几个必须知道的细节：

- **商品结果有乐观锁**：`miaoshou_product_results` 带 `version` + `updatedBy`，前端保存时回传版本号，不一致返回 **409**「该商品已被 XX 修改，请刷新后再保存」，不再静默覆盖。不带 `expectedVersion` 的调用（脚本、旧前端）仍是后写生效。
- **妙手排队可见**：妙手接口按账号串行（`MIAOSHOU_MIN_INTERVAL_MS`，默认 1200ms，由运行态存储跨实例排号）。`GET /api/channels/miaoshou/temu-full/queue` 返回 `queueAhead` / `waitMs`（只读，查询本身不占号），工作台状态栏每 5 秒刷新一次，显示「妙手排队 N 个 · 约 X 秒」，空闲时不显示排队字样。多人共用一套凭证时，看到排队就先别重复点提交。
- **每天自动备份**：计划任务 `FullstackSeed-Backup`（SYSTEM，每日 03:00）跑 `scripts/backup.ps1`，`mysqldump` 全量 + `robocopy /E` 增量到 `C:\FullstackSeedBackups`，数据库保留 7 份，日志 `.tmp/logs/backup.log`。手工跑加 `-Verify` 会额外做一次连库校验；同机备份只防误删，防不了整块盘坏。
- **公网前缀以 `.env` 为唯一来源**。2026-11 起 `storage-config.json` 不再覆盖 `UPLOAD_PUBLIC_BASE_URL`（该文件只保存 OSS 等字段），改完 `.env` 重启即生效，`start-image-tunnel.ps1` 也只改 `.env`。`/api/storage-config` 里的 `publicBaseUrlSource` 会显示当前值来自 `env` 还是 `file`，用来排障。
- **插件地址可自动识别**。前端会把后端地址写进页面 `<meta name="fullstackseed-api">`（来源 `GET /api/public-config`），插件打开时读取它。所以换 IP 或域名后，同事只要打开一次后台页面再点插件图标，地址就自动更新，不用手改选项。
- **隧道不会无谓重建**：`.env` 里的地址当前能返回 200 且 cloudflared 在跑时，`publish.ps1 -WithTunnel` 直接复用，不换域名。
- **隧道掉了会自动重建**：计划任务 `FullstackSeed-TunnelGuard`（SYSTEM 账户，开机后 2 分钟起、之后每 10 分钟）跑 `scripts/tunnel-guard.ps1`：探测 `.env` 里的公网地址，只有「本机出网正常 + 该地址非 200」时才重建隧道并重启后端，日志在 `.tmp/logs/tunnel-guard.log`。手动跑：`powershell -ExecutionPolicy Bypass -File .\scripts\tunnel-guard.ps1`，加 `-DryRun` 只探测不处理。
- **旧的 `TemuQuickTunnel` 看门狗已停用**（任务 Disabled，脚本改名为 `tunnel-watchdog.ps1.disabled-20261126`）。它读的是固定日志 `C:\Windows\Temp\miaoshou-image-tunnel.log`，会把 `.env` 反复改回旧域名，和上面的机制抢同一个配置项。
- **临时隧道有频率限制**：短时间内反复重建会返回 429（`quick tunnel provisioning failed with status 429`），等 5–10 分钟再试。正常开机一次只建一条，不受影响。
- 想彻底摆脱域名漂移，用自有域名建命名隧道（`cloudflared tunnel create`），地址固定、不限频，也不需要每次重启后端。

#### 本机作为服务端时的固定配置

当前本机已按「常开电脑当服务端」配置好，同事直接用下面的地址：

- 管理后台：`http://192.168.1.230:5173`
- 插件接口地址：`http://192.168.1.230:4000`

两项系统设置：

1. **固定内网地址**：网卡「以太网」使用静态 `192.168.1.230/24`，网关与 DNS 均为 `192.168.1.1`。
   注意：该网卡已不再走 DHCP（原先由 DHCP 分配的 `192.168.1.12` 已弃用）。**换到别的网络会没有 IPv4 连通性**，需改回自动获取：
   ```powershell
   Set-NetIPInterface -InterfaceAlias '以太网' -Dhcp Enabled   # 会移除静态地址
   ```
2. **开机自启**：计划任务 `FullstackSeed-Services`，以 SYSTEM 账户在开机 30 秒后执行
   `powershell -File D:\FullstackSeed\publish.ps1 -SkipBuild -NodePath "C:\Program Files\nodejs\node.exe"`。
   进程归属 SYSTEM，注销或关闭终端都不会停。常用操作：
   ```powershell
   Get-ScheduledTask -TaskName FullstackSeed-Services            # 查看状态
   Start-ScheduledTask -TaskName FullstackSeed-Services          # 手动拉起
   Stop-ScheduledTask  -TaskName FullstackSeed-Services          # 停止任务（已起的进程需按端口结束）
   ```

3. **电源不睡眠**：交流电源下睡眠、休眠、硬盘休眠均已设为「从不」（`powercfg /change standby-timeout-ac 0` 等），避免无人操作时服务随机器睡眠中断。显示器关闭时间不受影响，熄屏不影响服务。


## 开发约定

- 后端新增业务模块参考 [`server/src/demo/`](server/src/demo/)；前端页面参考 [`web/src/views/demo/`](web/src/views/demo/)。
- 前后端字段使用 camelCase 并保持一字不差；权限码使用 `Module.action`。
- 业务页优先复用项目公共 Table、Form、Dialog、Input、Select 等组件，组件契约见 [`AGENTS-COMPONENTS.md`](AGENTS-COMPONENTS.md)。
- 客服 H5 保持原生 HTML / CSS / JavaScript，不引入前端框架；其正式入口和文件说明见 [`customer-service-h5/AGENTS.md`](customer-service-h5/AGENTS.md)。
- 开发规则以 [`AGENTS.md`](AGENTS.md)、[`AGENTS-BACKEND.md`](AGENTS-BACKEND.md)、[`AGENTS-FRONTEND.md`](AGENTS-FRONTEND.md) 和 [`.design-spec.md`](.design-spec.md) 为准。

## 常用检查命令

```powershell
# 后端实体检查与测试
Set-Location server
npm run check:entities
npm run test

# 前端类型与组件使用检查
Set-Location ../web
npm run type-check
npm run check:components -- src/views

# 客服 H5 静态语法检查
Set-Location ../customer-service-h5
node --check js/receptionApi.js
node --check js/receptionStore.js
node --check js/reception.js
```

## 文档导航

- [`MIGRATION.md`](MIGRATION.md)：后端标准模块迁移与复刻。
- [`MD/Agent业务模块接入说明.md`](MD/Agent业务模块接入说明.md)：Agent 业务工具接入规则。
- [`MD/内部Agent应用改造计划.md`](MD/内部Agent应用改造计划.md)：内部 Agent 的业务与 UI 演进计划。
- [`知识库处理流程.md`](知识库处理流程.md)：知识库处理主链路。
- [`MD/知识库检索配置.md`](MD/知识库检索配置.md)：知识检索配置说明。
- [`customer-service-h5/RECEPTION.md`](customer-service-h5/RECEPTION.md)：客服 H5 正式接待协议。
- [`CHANGELOG.md`](CHANGELOG.md)：项目变更快照。

## 生产部署提示

- 生产环境关闭自动表结构同步，使用数据库迁移并先完成备份与回滚验证。
- 显式配置管理员密码、JWT 密钥、跨域白名单、上传访问域名和 AI 供应商密钥。
- MySQL、Chroma、上传文件和供应商调用均应配置监控、备份、超时与容量策略。
- 客服 H5 与 API 使用 HTTPS；会话令牌只通过请求头传递，不写入 URL 或日志。

当前仓库为内部项目，未声明对外开源许可证。
