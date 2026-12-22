# ArtZoo

ArtZoo 是《最终幻想 XIV》公会网站。本仓库由旧仓库 `artzoo-next` 整理而来。Astra 提供成员名册、日常、心愿、相册、活动、抽奖、站内消息和管理功能。首页在 `/`，浏览器接口在 `/api/astra/`，后台任务由独立的 worker 执行。

**本文只适用于开发机上的 Astra 本地环境。** 页面读写真实的本地数据库。新站从空库开始，禁止连接旧站、家庭运行端或正式环境，也不要导入它们的数据、媒体、凭据或备份。部署脚本是否切换到 Astra 尚待站长决定。现有部署手册和维护命令不能直接用作 Astra 发布步骤。

## 先准备独立环境

在开发机的 Linux 或开发 WSL 中操作。媒体存储需要 Linux 文件系统和 `/proc/self/fd`。使用 [.node-version](.node-version) 指定的 Node.js 24.21.0、pnpm 12.9.1、本机 PostgreSQL 17 和 Python 3.11 或更高版本。以下命令都由站长在仓库根目录执行。先核对当前目录、终端环境和目标库，端口冲突时停止，不要关停其他站点。

先为本站创建一个专用的本机 PostgreSQL 空库和一个空媒体目录。把下列配置注入需要它们的本地进程，Web、worker 和命令行工具要指向同一套数据。不要依赖某个终端或 Web 自动替其他进程加载配置。

- 设置 `ARTZOO_DEPLOYMENT_ENV=local` 和 `ARTZOO_PUBLIC_ORIGIN=http://127.0.0.1:3100`。地址末尾不加斜杠。浏览器也用同一个地址，直连本机时不设 `ARTZOO_TRUSTED_PROXY`。
- `ASTRA_DATABASE_URL` 使用含用户名的 PostgreSQL 连接地址。主机限 `127.0.0.1`、`localhost` 或 `[::1]`，库名须匹配 `^astra_[a-z][a-z0-9_]{0,50}$`，本地可用 `astra_local`。只允许 `sslmode` 查询参数，不带片段。Astra 不回退到 `DATABASE_URL`。可选 `ASTRA_POOL_MAX` 设为 1–50，Web 默认 10，worker 默认 3。
- `ASTRA_MEDIA_ROOT` 填预先创建、可写、专用的规范绝对路径。建议在本机设为仅该用户可读写和进入。Web 和 worker 使用相同的系统用户。目录及各级父目录须由该用户或 root 拥有，禁止符号链接、组写和其他用户写入。不要放在公开静态目录下。首次上传仅在目录和媒体记录都为空时建立基线。
- 分别安全生成并保存 `ASTRA_SIGNING_KEY`、`ASTRA_PHONE_KEY`、`ASTRA_INVITATION_KEY`。每项使用独立的 32 字节随机值，编码为 64 位十六进制字符串。它们分别用于身份索引与请求校验、手机号与访客联系方式加密、邀请链接加密。不要把密钥放入客户端、命令参数、日志或仓库。与数据配套保管，重启后仍须使用原密钥。
- 默认不外发短信或 QQ 消息。保持 `ASTRA_SMS_PROVIDER` 未设置，`ASTRA_QQ_MODE` 未设置或为 `off`。本地普通站点无法收取注册、找回和改密验证码，相关流程用隔离测试验证。见[账号说明](apps/web/server/auth/README.md)和 [QQ 插件说明](plugins/astrbot_plugin_artzoo/README.md)。
- 仅在隔离模拟时使用 `ASTRA_QQ_MODE=mock`、以 `mock_` 开头的合成 `ASTRA_QQ_APP_ID` 和 `ASTRA_QQ_BOT_ID`，以及独立的 `ASTRA_QQ_BRIDGE_KEY`（64 位小写十六进制）。模拟采用内存传输和替身，不接真实群或账号。

## 首次运行

### 1. 安装并编译

安装会按锁文件下载依赖。准备步骤生成静态资源和 Prisma 客户端、编译共享包并生成页面类型。worker 还需要单独编译。各步成功退出后再继续，失败时先核实工具版本、依赖和磁盘空间，保留锁文件。

```sh
pnpm install --frozen-lockfile
pnpm prepare:code
pnpm --filter @artzoo/worker build
```

### 2. 【危险】在独立本地空库应用 Astra 迁移

确认 Web 和 worker 均未运行，目标是刚准备的空库。以下命令只应使用 [Astra 配置](packages/db/astra.config.ts)，迁移目录为 `packages/db/astra/migrations`。它会写入数据库。成功时所有迁移已应用。失败时保持停站，保留失败库供排查，核对连接目标和迁移状态。不要改写已有迁移、使用 `db push` 或改连旧库。

```sh
pnpm --filter @artzoo/db exec prisma migrate deploy --config ./astra.config.ts
```

### 3. 创建首位超级管理员

在本机交互终端无参数执行。按提示确认本人操作，输入本人资料和两次密码。手机号和密码不回显。提交前可按 Ctrl+C 取消。账号和审计记录一同写入，已有任一记录就拒绝初始化。看到创建成功提示后再登录。若结果不确定，先核实登录状态，禁止清空记录或强行提权。

```sh
pnpm account:initialize-owner
```

### 4. 启动 Web

```sh
pnpm dev:web
```

打开[首页](http://127.0.0.1:3100/)和[健康检查](http://127.0.0.1:3100/api/health)。健康检查返回 HTTP 200 且 `ok` 为 `true`，表示连接和 Astra 数据库标记可用。再用首位超管登录，确认账号与权限。若返回 503，核对本机地址、数据库连接和迁移。按 Ctrl+C 停止当前开发进程。

### 5. 【危险】在另一个本地终端启动 worker

再次核对同一仓库、数据库和媒体目录。worker 会实际执行活动结算、开奖、通知、凭据清理和到期媒体回收。每轮结束后等待 30 秒。心跳应显示 `database` 为 `ok`，`failedSteps` 为空。失败时按 Ctrl+C 停止，按步骤名检查配置和数据。停止进程不会撤销已提交的操作。

```sh
pnpm dev:worker
```

只执行一轮可用 `pnpm worker:smoke`。仍然会写入当前数据库。执行前同样需要核对环境，看到健康心跳和成功退出才算通过。

## 检查与恢复

在同一开发机仓库根目录执行下面的检查。累计试行分支可能包含多个实施任务。合并前逐项检查每个分支相对其实际基线的差异，保留累计比较结果。构建会重新生成本机产物，单元测试禁用真实网络，插件使用替身。每项都应成功退出。失败时修复对应问题并重跑，不改检查或锁文件来绕过失败。

```sh
node scripts/check-rules.mjs
node scripts/check-rules.mjs --base origin/main
git diff --check
pnpm format:check && pnpm lint && pnpm typecheck && pnpm build
pnpm test && pnpm test:plugin
```

**【危险】仅在独立测试用 PostgreSQL 上运行数据库测试。** 在单独的测试终端将 `ARTZOO_TEST_DATABASE_URL` 指向本机测试实例的 `postgres` 管理库，不带查询参数和片段。测试用户需要建库权限。测试会新建并删除本次随机命名的 `astra_test_` 库。全部文件通过且清理成功才算完成。全套 `pnpm test:pg` 还会运行旧工具的隔离测试。详见[测试指南](tests/README.md)。若进程中断，先核对残留库归属，不要按前缀批量删除。

```sh
node scripts/run-tests.mjs --pg tests/astra
```

媒体只存本地磁盘。站点总量 `ASTRA_MEDIA_TOTAL_BYTES` 默认及上限为 10,000,000,000 字节，按实际存储的三个版本合计。每个账号按北京时间每日累计上传原始字节，`ASTRA_MEDIA_DAY_BYTES` 默认 2,000,000,000。恢复上限还包括 10,000 个在用文件部件。

按日配套备份数据库和媒体，单独保护对应密钥。恢复本地备份后保持停站，在本机 Linux 终端执行只读核对。新站可显示尚无基线，已恢复站点应报告目录与文件身份一致。异常时保留原备份，不要清零配额、重建空基线或手工删文件。

```sh
node scripts/astra-media-identity.mjs
```

**【危险】仅在确认恢复导致物理身份变化时重新登记。** 遵循[媒体身份规则](docs/adr/0004-media-file-identity.md)。先核实来源与内容，另做登记前备份，保持 Web 和 worker 停止，将媒体只读挂载到原位置。仅由站长在本机终端明确确认，登记会更新数据库中的物理身份。独立只读复核通过后才可恢复写入和启动。失败或结果不明时继续停站，从只读核对开始排查。

```sh
node scripts/astra-media-identity.mjs --register-offline
```

## 代码位置

页面和接口在 `apps/web`，Astra 业务在 `apps/web/server/astra`。后台任务在 `apps/worker`。共享规则、数据库和媒体处理分别在 `packages/domain`、`packages/db`、`packages/media`。提交前阅读[协作规则](AGENTS.md)与[站长决定](docs/DECISIONS.md)。
