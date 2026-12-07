# 服务器部署指南（正式环境）

把 FullstackSeed 部署到一台云服务器，得到一个 7×24 运行的固定地址，不再依赖本地电脑。

## 一、需要买什么

| 项目 | 推荐配置 | 参考价（2026-11） | 说明 |
| --- | --- | --- | --- |
| 云服务器 | 2核 4G / 60G SSD / 5M 带宽 | 约 188 元/年（腾讯云轻量个人专享） | MySQL 8 + NestJS + Nginx 的舒适线；2核2G 容易 OOM |
| 域名（可选） | .com / .cn | 约 30–80 元/年 | 不做域名也能用 IP 直接访问 |
| 备案 | — | 免费 | **仅国内节点 + 域名时需要**，约 15–20 工作日 |

> 想立刻上线、不想等备案：选**香港 / 境外节点**（免备案），2核4G 约 199 元/年，买完配好域名即可访问。
> 服务器系统镜像选 **Ubuntu 22.04 / 24.04**，并在云控制台安全组放行 **22、80、443** 端口。

## 二、服务器装 Docker

SSH 登录服务器后执行：

```bash
curl -fsSL https://get.docker.com | bash
systemctl enable --now docker
docker --version && docker compose version
```

2核4G 机器建议加 2G swap，避免构建时内存不足：

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 三、上传代码

在**本地 Windows** 项目根目录（`D:\FullstackSeed` 的上一级）执行：

```bash
tar --exclude=node_modules --exclude=dist --exclude=.git -czf seed.tar.gz FullstackSeed
scp seed.tar.gz root@<服务器IP>:/root/
```

在**服务器**上解压：

```bash
cd /root && tar -xzf seed.tar.gz && cd FullstackSeed/deploy
```

## 四、配置环境变量

```bash
cp .env.example .env
nano .env
```

必须改这四项：

```ini
DB_PASSWORD=<随机强密码>
JWT_SECRET=<openssl rand -base64 32 生成>
ADMIN_PASSWORD=<管理员密码>
SITE_ORIGIN=http://<服务器IP>        # 有域名则填 https://your-domain.com
NODE_ENV=development                 # 首次部署保持 development
```

## 五、启动

```bash
cd /root/FullstackSeed/deploy
docker compose up -d --build
```

首次构建约 5–10 分钟（要装依赖 + 编译前后端）。查看进度：

```bash
docker compose logs -f server
```

看到 `Nest application successfully started` 即后端就绪。此时浏览器访问 `http://<服务器IP>` 应能打开登录页，用 `root` + 你设置的 `ADMIN_PASSWORD` 登录。

## 六、表结构与迁移（重要）

`synchronize` 已全局关闭，表结构只来自迁移。容器启动命令会先执行 `migration:run` 再启动服务，**迁移失败时容器直接退出**，不会带着半套表结构对外服务。

**全新部署**：直接用 `NODE_ENV=production` 即可，首次启动会自动建表并初始化管理员（`ADMIN_PASSWORD` 必填）。

**既有库升级**（此前靠 `synchronize` 建表、从未跑过迁移）：只需执行一次基线登记，让历史迁移不再重放：

```bash
docker compose exec server node scripts/migration-baseline.cjs --dry-run
docker compose exec server node scripts/migration-baseline.cjs
docker compose restart server
```

**日常改表**：本地 `npm run migration:generate -- src/migrations/<Name>` 生成迁移文件并提交，重新构建镜像后启动时自动应用。不要手改基线 `1788000000000-InitialSchema.ts`。

## 七、绑定域名 + HTTPS（可选）

1. 域名 DNS 添加 A 记录指向服务器 IP；
2. **国内节点需先完成 ICP 备案**，否则 80/443 会被拦截；
3. 申请证书并启用 HTTPS：

```bash
apt install -y certbot
docker compose stop web
certbot certonly --standalone -d your-domain.com
```

拿到证书后，把 `deploy/nginx.conf` 改成监听 443 并挂载证书目录，同时把 `.env` 里的 `SITE_ORIGIN` 改为 `https://your-domain.com`，再 `docker compose up -d`。

## 八、日常运维

```bash
cd /root/FullstackSeed/deploy

docker compose ps                 # 查看状态
docker compose logs -f web        # 前端日志
docker compose logs -f server     # 后端日志
docker compose restart server     # 重启后端
docker compose down               # 停止全部（数据保留在卷里）
docker compose up -d --build      # 更新代码后重新构建
```

数据都在 Docker 卷里（`mysql_data` / `seed_uploads` / `seed_storage`），`down` 不会丢数据。
备份数据库：

```bash
docker compose exec mysql mysqldump -uroot -p"$DB_PASSWORD" fullstack_seed > backup_$(date +%F).sql
```

## 九、可选组件

- **Redis**（`REDIS_URL`，默认 `redis://redis:6379`）：只用来存定时任务的集群租约，
  保证多实例部署时同一个采集/出图/生成任务不会被两个进程同时执行。
  compose 里已经带了一个 `redis` 容器（无持久化，128MB，`noeviction`）。
  单实例部署可以留空 `REDIS_URL`，程序会退回进程内存储，行为与以前一致；
  Redis 挂掉时也会自动降级并打一条 warn，不会阻塞业务。
- **Chroma 向量库**（知识库检索用）：默认关闭。需要时单独起服务，并把 `CHROMA_URL` 指向它。
- **AI 供应商**：登录后台在「AI 供应商」里配置 API Key 后，AI 客服 / Agent 功能才可用。
- **客服 H5**：`customer-service-h5/` 是纯静态目录，需要时挂到 Nginx 另一个 location 即可。

## 十、把本地既有数据搬到服务器（首次迁移）

本地是 `fullstack_seed` 库 + `server/uploads` 图片，两者都要带过去，否则登录能进但商品、生成图、AI 配置都缺。

**1. 在本地 Windows 导出**（项目根目录执行）：

```bash
# 数据库：约 5MB，74 张表
"/d/mysql-local/mysql/mysql-8.0.29-winx64/bin/mysqldump.exe" \
  --default-character-set=utf8mb4 -uroot --single-transaction --routines \
  fullstack_seed > seed-data.sql

# 上传目录：约 124MB，商品图与生成图
tar -czf seed-uploads.tar.gz -C server uploads

scp seed-data.sql seed-uploads.tar.gz root@<服务器IP>:/root/
```

**2. 在服务器导入**（先在 `deploy/` 起容器）：

```bash
cd /root/FullstackSeed/deploy
docker compose up -d mysql
# 等 MySQL healthy 后再导入，避免连接被拒
docker compose ps mysql
docker compose exec -T mysql mysql -uroot -p"$DB_PASSWORD" fullstack_seed < /root/seed-data.sql

# 上传目录直接灌进卷：先解到临时目录，再拷入容器
mkdir -p /root/uploads && tar -xzf /root/seed-uploads.tar.gz -C /root
docker compose cp /root/uploads/. server:/app/uploads/
```

**3. 校验**：登录后台，确认商品列表、已生成的图片、AI 供应商配置都在。若 AI Key 存在数据库里（`knowledge_ai_providers`），这一步会随库一起带过去；`server/.env` 里的渠道凭据**不会**跟数据库走，必须在 `deploy/.env` 里单独填。

> 迁移期间先别在本地继续写入，否则两边数据会分叉。迁移完成后，本地库建议置为只读用途（或直接停掉本地服务）。

## 十一、交付给同事

同事拿到的是「一个地址 + 一份操作说明」，不需要 Node、MySQL 或任何本地环境。清单：

1. 发 `deploy/COLLEAGUE-GUIDE.md` 给同事，把其中的地址换成实际 `SITE_ORIGIN`。
2. 在后台给每位同事建独立账号（不要共用 root），按需分配角色权限。
3. 1688 采集插件从页面内「插件下载」获取；安装后到插件设置里把接口地址改成 `SITE_ORIGIN`（默认是 `http://localhost:4000`，不改必失败）。
4. 影刀应用按社区版流程交付：本地导出 `.flow` → 同事「应用管理 → 导入流程」→ 把流程里的接口地址改成 `SITE_ORIGIN`。
5. 共用同一个妙手账户时，写入会按 `MIAOSHOU_MIN_INTERVAL_MS` 全局排队（默认 1200ms/次）。多人同时跑批量写入会明显变慢，建议错峰或各自申请妙手子账号。

