# 测试指南

以下命令由站长在开发机的 Linux 或开发 WSL 中，从仓库根目录执行。用独立的测试环境，别加载运行端配置、业务库、真实图库或外部服务凭据。常规测试无需启动网站、常驻 worker、AstrBot 或 QQ 客户端。

## 准备与运行

Node.js 版本见 [`.node-version`](../.node-version)，pnpm 版本见 [`package.json`](../package.json) 的 `packageManager`。插件和跨语言联测还需要 Python 3.11 或以上版本及标准库 SQLite。部署脚本测试会调用 Bash。

首次安装或锁文件变化后，用 `pnpm install --frozen-lockfile` 按锁文件安装依赖。安装可能下载依赖。如果版本或锁文件不匹配，先检查工具版本与当前分支，保留锁文件。

运行 `pnpm prepare:code` 准备静态资源、生成两套 Prisma 客户端、编译共享包并生成页面类型。依赖、结构或共享包有变化时重新运行。部分图片测试直接导入编译产物。准备过程失败时先修复报错，再重新生成。

### 本地单元测试

- `pnpm test` 运行 [Node 测试入口](../scripts/run-tests.mjs) 找到的所有 `*.test.mjs`，排除 `*.pg.test.mjs`。每个测试文件所在的 Node 进程都禁止建立真实网络或数据库连接。
- `node scripts/run-tests.mjs tests/astra` 只运行 Astra 目录的单元测试。也可指定单个文件，例如 `node scripts/run-tests.mjs tests/astra/request-origin.test.mjs`。
- `pnpm test:plugin` 单独运行 `tests/qq-plugin/test_*.py`。它等同于 `python3 -B -m unittest discover -s tests/qq-plugin`，使用临时 SQLite 和模拟接口。测试边界见 [QQ 插件说明](../plugins/astrbot_plugin_artzoo/README.md)。

Node 汇总应显示失败用例和失败文件都为零，Python 应显示 `OK`，命令均应正常退出。失败时先看文件名、`not ok` 和对应错误。找不到失败项时，入口会显示输出末尾。缩小到失败文件重跑，修复后再运行相关整组。测试日志先脱敏。

### PostgreSQL 集成测试

先准备本机专用、用完可丢弃的 PostgreSQL 实例。版本可参考 [CI 配置](../.github/workflows/ci.yml)。测试用户需能连接管理库、创建和删除临时库，并在临时库中建表、索引、函数和触发器。

在测试进程的环境中提供 `ARTZOO_TEST_DATABASE_URL`。Astra 接受 `postgresql://` 或 `postgres://`，主机限 `127.0.0.1`、`localhost` 或 `[::1]`，路径须为 `/postgres`，不得带查询参数或片段。`localhost` 会固定为 IPv4 回环地址。不要把完整连接串写进文档、命令历史或日志。即使地址是本机，也要先确认端口没有转发到运行端。

**【危险】运行全仓数据库测试。** 以下命令会在上述实例中建临时库、执行迁移并删除临时库。它同时运行 Astra 和保留的旧部署相关测试。

```bash
pnpm test:pg
```

**【危险】只复查一个数据库测试文件。** 同样会建库、执行迁移并删库。把文件名换成 `tests/astra` 可运行整个 Astra 数据库测试目录。

```bash
node scripts/run-tests.mjs --pg tests/astra/permission-grid.pg.test.mjs
```

正常完成时检查汇总和退出状态。缺少测试库变量、找不到匹配文件或文件里没有测试用例都会失败。若中断或清理报错，先核对一次性实例和本轮残留，再换全新测试实例重跑。不要按库名前缀批量删除，也不要在运行端尝试清理。

### 结构快照

**【危险】核对 Astra 结构。** 使用同一个测试库变量，新建空库、从头执行迁移、生成结构描述并删库。约束、索引、触发器、函数及迁移写入的初始数据都在比对范围内。成功时显示“Astra 结构快照一致”。

```bash
node scripts/astra-schema-snapshot.mjs
```

**【危险】更新 Astra 快照。** 只有新增迁移且确认差异符合预期时才执行。命令会重复临时库操作，并覆盖 `packages/db/astra/schema-snapshot.txt`。逐项审查差异，和新增迁移一起提交。若变化意外，保留原快照并核查新迁移，不修改已有迁移。

```bash
node scripts/astra-schema-snapshot.mjs --write
```

## 按功能找测试

Astra 的单元测试和数据库测试都在 [`tests/astra/`](astra/)。下列名称省略 `.test.mjs`。带 `.pg` 的文件需要测试库。

- **请求与账号**。从 `request-origin`、`request-body`、`request-quota.pg`、`foundation.pg` 和 `health.pg` 检查来源、请求体、额度、重复提交和数据库探测。`owner.pg`、`active-viewer.pg`、`identity.pg`、`invitations.pg`、`registration.pg`、`passwords.pg`、`auth-atomic.pg`、`pnvs-delivery.pg` 覆盖初始化、会话、邀请、验证码、改密和临界时刻。
- **身份与管理**。`permission-grid.pg` 用游客和六种登录身份检查公开读取、私有图片、提交和治理权限。`management.pg`、`management-desk.pg`、`lifecycle*.pg` 继续检查管理列表、审计、停用和恢复。网页的实际布局、跳转和键盘操作另用浏览器验证。
- **成员与消息**。`profile.pg`、`mention-picker.pg`、`greetings.pg`、`inbox.pg`、`inbox-load.pg` 检查资料、提及、打招呼、消息隔离和批量撤销。`announcements.pg`、`contacts.pg` 检查公告和访客留言。
- **图片和社区**。`media-files`、`media-processor`、`media*.pg` 检查媒体身份、权限、配额、失败重试和恢复后重新登记。`daily.pg`、`wishes.pg`、`albums.pg`、`community-races.pg` 和 `*-load.pg` 检查内容归属、讨论、删除、并发和分页。
- **活动与记点**。`activities.pg`、`registrations.pg`、`activity-*.pg`、`series*.pg`、`wish-activity.pg`、`large-roster.pg` 覆盖发布、抢位、长期活动和关联内容。`attendance*.pg`、`score-*.pg`、`appeals.pg` 检查结算、限制和申诉。
- **签到与抽奖**。`checkins.pg`、`lottery-*.pg`、`draw-*.pg`、`reveal-*.pg`、`keepsake-*.pg` 检查参与资格、按计划时刻开奖、重启恢复、揭晓与纪念券展示。
- **QQ**。`qq-*.pg` 检查网站的群管理、签名、绑定、报名、投递和恢复。其中 `qq-python.pg` 通过进程间管道联测 Python 桥与网站处理器。插件命令解析、发送账本和 SDK 替身另见 [Python 用例](qq-plugin/)。

其他目录也由统一入口发现。`tests/worker/` 覆盖任务、连接池和事务重试，`tests/media/` 覆盖图片容器、元数据和处理流程，`tests/write-guards/` 检查错误日志。`tests/activities/`、`tests/auth/`、`tests/content/`、`tests/lottery/` 和 `tests/members/` 保留组件状态、数据转换、导航和客户端请求等测试。

## 编写与排错

- 按产品模块命名文件，不在名称里写工单、日期或发布号。用 `node:test` 调用真实代码，断言可观察的结果。禁止读取源码文本匹配实现。测试数据和可复用的场景放在 [`fixtures/`](fixtures/)，专用替身放在对应目录的 `support/`。
- 每项功能至少覆盖成功和拒绝。核对返回码、实际写入和读回结果。拒绝时确认没有越权修改、成功回执、额外通知或泄露的私密信息。涉及多人写入时还要覆盖过期、版本冲突、重复请求、失败回滚和恢复。
- [加载器](_shared/loader.mjs) 将 TypeScript 和工作区包解析到源码。单元测试随后加载 [网络限制](_shared/no-network.mjs)。入口再从 `tests/` 到文件所在目录依次加载已有的 `setup.mjs`，最后加载同名 `<名称>.setup.mjs`。例如 `bitmap-lifecycle.test.mjs` 对应 `bitmap-lifecycle.setup.mjs`。替身不能访问真实服务，子进程也要自行隔离。
- 每个 Node 测试文件使用独立进程。单元测试最多并行四个文件，数据库测试按文件串行。默认单个用例超时为 60 秒，整个文件超过 150 秒会被强制终止。测试并发时用独立事务和实际锁等待确认顺序。用可控时钟推进到截止前、恰好截止和截止后，避免靠固定延时判断谁先完成。
- Astra 数据库测试用 [`createAstraDatabase()`](_shared/astra-database.mjs)。它创建随机命名的 `astra_test_` 临时库，按目录顺序执行 `packages/db/astra/migrations/`，在当前进程内设置 `ASTRA_DATABASE_URL`。同一进程一次只打开一个库。用 `after` 或 `finally` 等待返回对象的 `close()`，断开客户端、恢复环境并删除本次创建的库。
- [接口辅助函数](_shared/astra-api.mjs) 中，`makeAccount` 只建账号，`member` 还会登录。`request` 直接调用站内处理器，传入 `body` 默认使用 POST，自动附带请求编号。测重试时显式复用同一 `requestId`，用 `dataOf` 核对状态和业务结果。
- 短信用 [`installTestSender`](fixtures/astra-sms.mjs) 注入内存接收器，结束时调用返回的恢复函数。QQ 用 [`mockBridge`](fixtures/astra-qq.mjs) 和 `clearBridge` 成对设置及清理。图片用 [`imageSample`](fixtures/astra-images.mjs) 与独立临时目录。不要发送真实消息，也不要在断言输出中暴露手机号、密码、验证码、邀请、会话或密钥。
- 本地日志和截图留在 `.local/` 或放入脱敏的 PR 说明。报告当前代码实际执行、跳过、失败和未验证的项目，不提交验收记录。

## 保留的部署测试和条件跳过

`tests/db/` 和 `tests/deployment/` 仍检查旧部署脚本、结构快照和存储工具。其中的数据库用例使用 [`createTestDatabase()`](_shared/database.mjs)、`artzoo_test_` 临时库和 `packages/db/prisma/migrations/`。`pnpm db:snapshot` 也对应旧目录 `packages/db/prisma/`。这些检查不能证明 Astra 已完成发布或恢复演练。

统一入口按“通过数/发现的用例数”显示每个文件。跳过项计入总数，失败为零时仍要核对两者的差额。当前部署测试有以下运行条件。

- `https.test.mjs` 在没有 `ARTZOO_CADDY_TEST_BIN` 时跳过真实 Caddy 模板验证。
- `maintenance.test.mjs` 在没有 `ARTZOO_MAINTENANCE_TEST_BUNDLE` 时跳过完整维护包演练。该用例依赖完整发布包、Docker、Compose 及 UID 和 GID 均为 1000 的测试用户。
- `resident.test.mjs` 在当前用户 UID 不为 1000 或无法读取 UID 时跳过驻留进程验证。

Caddy 和完整维护包演练需要监听本机端口，常规单元测试入口会阻止监听。维护包演练还可能超过整文件时限。单独记录这些演练的实际执行情况，不要为它们关闭常规测试的网络保护，也不要指向运行端。
