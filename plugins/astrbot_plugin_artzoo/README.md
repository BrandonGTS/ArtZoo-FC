# ArtZoo Astra 群桥

插件默认关闭。适配目标是 AstrBot 4.29.3、Python 3.12 和 qq-botpy 1.2.1。仓库内测试仅用标准库、临时 SQLite 和替身，要求 Python 3.11 以上。通过模拟测试不能证明真实 QQ 的权限、引用消息字段或发送回执可用。安装、真实配置和外发仍需另外授权。

## 本地验证

在仓库根目录运行以下命令。它只加载 Astra 用例，不需要启动网站、数据库服务、AstrBot 或 QQ。

```sh
python3 -B -m unittest discover -s tests/qq-plugin -p 'test_astra_*.py'
```

测试时 `Simulation` 同时注入内存传输、替身 QQ API、合成环境和毫秒时钟。仅切换配置里的 `simulation` 无法启用出站。模拟环境需要 `ASTRA_QQ_MODE=mock` 和 `ARTZOO_DEPLOYMENT_ENV=local`，应用、机器人、群和成员标识都使用 `mock_` 前缀。每次测试生成临时密钥和一次性绑定码，不打印原文。替身不得连接网络。

要与内存中的网站处理器联测，可直接导入 `plugins.astrbot_plugin_artzoo.astra_bridge`。将合成密钥、异步传输函数和毫秒时钟传给 `Bridge(key_hex, transport=transport, clock=clock)`。传输函数接收绝对路径、请求头字典、原始字节，返回 HTTP 状态整数和响应字节。保持原始请求体，不重新序列化。群范围使用 `Scope(app_id, bot_id, group_open_id)`，主要方法为 `command`、`claim`、`begin`、`ack`。

## 启用边界

- 默认 `enabled=false`、`simulation=true`，两个发送方向、真实发送许可均关闭。停用状态不创建定时任务、账本或网络客户端。
- 实际模式同时要求 `ASTRA_QQ_MODE=official`、非本地部署、`enabled=true`、`simulation=false`、`allow_real_send=true`。仅批准一个群，`allow_groups` 与 `approved_test_groups` 必须完全一致。还需由网站超管启用该群，主动通知另有网站开关。
- `platform_id` 必须指向既有的 `qq_official` 实例。每次核对实例、`appid` 和已登录客户端的 `robot.id`。接受字符串及正的 64 位无符号整数，拒绝布尔、浮点数和机器人占位名。若环境提供 `ASTRA_QQ_APP_ID`、`ASTRA_QQ_BOT_ID`，也必须和配置一致。插件不创建第二个 QQ 客户端。
- `bridge_origin` 仅接受 HTTPS 源。固定由 `ASTRA_QQ_BRIDGE_KEY` 提供 64 位小写十六进制密钥。若选择 `bridge_secret_from_data_file`，只读取插件数据目录下的 `astra/bridge.key`。文件必须由运行用户持有、仅一个硬链接、权限 0400 或 0600，内容无换行。不得把密钥、QQ AppSecret、访问令牌或个人绑定码放在插件配置、日志或仓库中。
- `allow_passive_replies` 仅控制回复。关闭后仍处理合规命令。关闭 `allow_proactive_send` 不再领取通知，允许继续核对既有回执。旧诊断、HTTP 回环、自动发现群和模板同步开关不能用于新桥。
- 实际模式使用 `test_batch` 时，主动和被动发送的累计尝试额度默认均为零，分别最多可设为 7 次和 11 次。只有获准后显式设为 `production` 才取消这两项累计上限。切换策略不会重置账本、额度记录或暂停状态。本地模拟保留各方向的速率限制，不启用真实测试批次的累计额度或两方向共用的分钟和日额度。
- 每群主动最多每分钟 3 次、滚动 24 小时 100 次。被动每成员每分钟 3 次、每群每分钟 10 次。可调低上限。实际模式还遵守每群两方向合计的分钟上限，实际模式下的测试批次同时共用主动分钟和日额度。每次出站前在 SQLite 写锁内复查。默认轮询间隔 30 秒，测试最短 30 秒，生产最短 10 秒。

## 命令和引用

只处理准入群内、指向自身的原生 `GroupMessage`。参与者仅取 `raw_data.author.member_openid`。绑定格式为“绑定 一次性码”。码由本人在网站生成，发到指定群前要确认目标群和机器人，群内可见的码可能被抢用。不要转发。

报名可用“报名 8位编号 A队 H1 白魔”，不需要队伍时省去队伍。线下只需编号。网站核验编号、资格、截止、席位和职业。命令在异步操作前停止模型传播。普通聊天、私聊和其他群不送入桥。

引用报名只有在原生 `message_reference.message_id` 精确对应本群成功发送回执的 `id` 时才能省编号。旧版的 `ref_msg_idx`、`msg_idx` 和 `ext_info.ref_idx` 不能当作该 ID。若实际平台不提供确切引用，请新发带编号的命令。上线前需用另行批准且脱敏的原生消息与回执核对这些字段。插件不猜最近活动，不发送原始 @ 标记，不调用模型、旧模板或旧按钮协议。

## 传输和恢复

仅向 `/api/astra-qq/commands` 和 `/api/astra-qq/deliveries/{claim,begin,ack}` 发送 UTF-8 JSON POST。禁用代理、重定向和传输层自动重试。签名材料依次是十位秒数、16 个随机字节的小写十六进制、POST、绝对路径、原始请求体的 SHA-256 小写十六进制。以单个 LF 分隔，末尾无换行。将密钥解码为 32 字节后执行 HMAC-SHA256。请求头为 `X-Astra-Time`、`X-Astra-Nonce`、`X-Astra-Signature`。网站核对正负 60 秒时间窗和随机数去重。同一事件的业务结果由网站确定，插件另行去重被动回复。

实际账本位于插件数据目录下的 `astra/journal.sqlite3`，模拟使用 `astra-mock/journal.sqlite3`。目录和文件分别要求 0700、0600，保留既有的旧版账本。不要删除、重置或用旧备份覆盖账本。账本只保留群、成员和原事件的摘要、时间、状态及核对投递所需的编号。成功上报或转人工后清除暂存的 QQ 回执 ID。

收到任务后先记账，网站确认开始且租约有效才允许单次 QQ 调用。明确的开始前拒绝允许更高版本重新领取。发送时断线、超时、缺失回执或崩溃均按 UNKNOWN 处理，不再重发。崩溃后的未完成记录等到租约过期才恢复，以免打断另一进程。实际发送结果不明或权限拒绝还会持久暂停该群相应方向，需人工核实。回执上报中断只重试回报。网站明确返回业务 404 或 409 时停止自动回报，交给超管核对。网关错误或无法确认来源时保留待回报记录。

## SDK 锁定与复核

`sdk.py` 仅复用经过验证的官方客户端会话。它严格核对发行版、精确的 BotHttp 类、绑定方法和请求实现的 AST 摘要。无法检查源码时拒绝发送。保留单次直接会话请求，禁用自动重定向，不调用 SDK 的递归重试方法。上游 SDK 的 DEBUG 日志可能含请求头，真实部署前需单独核对平台日志权限及脱敏。

当前 AST SHA-256 为 `cc8bdeea4f8d35c9af97b830da1a465afce806c231875fd8c9e53c08a52aa19e`。只有站长单独批准 SDK 升级后，才在已安装获准 SDK 的隔离环境中使用与部署一致的 Python 小版本，按以下步骤重新核对。

```sh
python3 - <<'PY'
import ast
import hashlib
import inspect
import textwrap
from importlib.metadata import version
from botpy.http import BotHttp

source = textwrap.dedent(inspect.getsource(BotHttp.request))
canonical = ast.dump(ast.parse(source), include_attributes=False)
print("qq-botpy", version("qq-botpy"))
print("request AST SHA256", hashlib.sha256(canonical.encode()).hexdigest())
PY
```

比对官方对应版本的实现，审查会话、认证头、Route、异常处理、重定向及重试行为。不得仅替换摘要来跳过不匹配。经批准调整时应同时维护版本检查与 `PINNED_REQUEST_AST_SHA256`，再复验不匹配拒绝、单次调用、未知结果和回执恢复场景。
