# Telegram Spec

插件：`saffron-project/saffron-plugin-telegram`（入口 `src/main.ts`），id `saffron.telegram`，类型 `publish` · 需求：用户要求的 Telegram 频道发布插件 · 插件契约：Saffron 仓库 `docs/specs/packages/plugin-api.md`

## 职责

通过 Telegram Bot API 把 Markdown 文章发布到 Telegram 频道：绑定机器人、校验机器人在频道中的发布权限、管理多个频道账号、把文本与图片按顺序发送到频道、写入发布记录。所有网络请求经 `ctx.net.fetch`；机器人令牌只经 `ctx.secrets` 保存。

## 清单

```json
{ "id": "saffron.telegram", "name": "Telegram", "version": "0.1.0", "apiVersion": 1, "type": "publish",
  "author": "saffron-project", "description": "发布文章到 Telegram 频道，支持多频道、图片与长文拆分。",
  "repository": "https://github.com/saffron-project/saffron-plugin-telegram",
  "main": "dist/main.js",
  "contributes": {
    "publishTargets": [{ "id": "telegram", "name": "Telegram 频道", "mode": "api", "needsAccount": true }],
    "settings": [
      { "key": "proxyMode", "title": "代理", "type": "enum", "default": "inherit",
        "options": [
          { "value": "inherit", "label": "跟随全局" },
          { "value": "direct", "label": "不使用代理" },
          { "value": "custom", "label": "自定义代理" } ] },
      { "key": "proxyUrl", "title": "代理地址", "type": "string", "default": "", "placeholder": "http://127.0.0.1:7890" },
      { "key": "proxyNoProxy", "title": "绕过代理", "type": "string", "default": "",
        "placeholder": "localhost, 127.0.0.1, .example.com" } ],
    "settingsPage": { "view": "settings", "keywords": ["账号", "机器人", "频道", "代理", "Telegram"] },
    "commands": [
      { "id": "saffron.telegram.addAccount", "title": "添加 Telegram 频道" }
    ] } }
```

## 依赖与打包

- 运行期能力边界始终是 `ctx`；`@saffron/plugin-api` 与 `@saffron/markdown` 只是编译期依赖，版本由 `package.json` 中的 Saffron 仓库提交固定。
- 构建产物必须是可以直接安装的单文件 `dist/main.js`；资源路径与打包约束见 Saffron 仓库 `docs/specs/packages/plugin-api.md` §打包约束。

## 数据

- `ctx.storage` 的 `bot`：`{ id: number; username?: string; firstName: string; boundAt: string }`，表示当前绑定的唯一机器人。
- `ctx.secrets` 的 `bot-token`：机器人令牌。令牌不得写入 `storage`、界面日志、错误 `message` 或错误 `detail`；包装网络错误时必须用 `<redacted>` 替换令牌。
- `ctx.storage` 的 `accounts`：`{ id: string; chatId: string; title: string; username?: string }[]`。
  - `id` 与 `chatId` 都是 Telegram 返回的数字频道 ID 字符串（通常以 `-100` 开头），写入发布记录的 `account`；
  - `label` 为 `<频道名> · @<用户名>`，私有频道没有用户名时为 `<频道名> · <频道 ID>`。
- 本地上传媒体缓存按每项一个键保存：`media:<bot.id>:<account.id>:<sendPhoto|sendDocument>:<文件内容 SHA-256>` → `{ fileId, uploadedAt }`。缓存失败不影响发布。
- 写发布记录的补偿键：`pending:<article.path>:<account.id>`，规则见 §发布 第 4 步。

## 代理设置

- 插件声明三个核心管理设置：`proxyMode`、`proxyUrl` 与 `proxyNoProxy`；它们显示在 Telegram 插件设置页顶部，值由 `ctx.settings` 快照读取。
- `proxyMode`：`inherit` 表示不传请求级代理，继续跟随 Saffron 全局代理与环境变量；`direct` 表示 Telegram 请求不使用代理；`custom` 表示 Telegram 请求使用 `proxyUrl`。
- `proxyUrl` 必须是绝对 URL，scheme 只支持 `http`、`https`、`socks5`、`socks5h`；必须有主机，不得带路径（`/` 除外）、query 或 fragment。选择 `custom` 时地址为空或非法，请求在发送前以「自定义代理地址无效」失败。
- `proxyNoProxy` 是逗号分隔绕过规则，语义遵循 Saffron 仓库 `docs/specs/core/proxyconfig.md`；只有 `custom` 模式使用它。
- 代理设置作用于本插件所有 Telegram Bot API 请求，包括机器人校验、频道校验、消息发送、远程图片发送与本地媒体上传；不作用于其他插件或 Saffron 本体。

## 机器人绑定

- 设置页的「机器人」分组显示绑定状态，提供「绑定机器人 / 更换机器人」与已绑定时的「解绑机器人」。这是配置机器人绑定的唯一入口；命令面板与添加账号流程都不得打开绑定表单。
- 绑定对话框输入机器人令牌，并提供可点击的「打开 @BotFather」链接（`https://telegram.me/BotFather`）；按钮「校验并绑定」为 `busyButton`。插件调用 `getMe` 校验，要求 `is_bot` 为 true。通过后先写 `bot-token` 秘密，再写 `bot`；钥匙串不可用时提示并不保存绑定。
- 解绑需要确认。解绑只删除令牌与绑定信息，不删除已添加频道；重新绑定前发布会失败。
- 添加账号前没有完整绑定（`bot` 或 `bot-token` 缺失）时，先显示「需要先绑定机器人」对话框；用户只能取消或点击「打开设置」前往插件设置页绑定。该流程不得直接打开绑定表单，点击后本次添加账号返回 `null`，用户绑定完成后需重新添加频道。

## 频道账号

添加账号界面填写要发布的频道，并接受以下输入：

- `@channelname` 或不带 `@` 的公开频道用户名；
- `https://t.me/channelname`（也接受不带协议或带 `www.` 的形式，忽略 query / fragment）；
- `-100…` 数字频道 ID；
- 私有消息链接 `https://t.me/c/<数字>/<消息号>`，换算为 `-100<数字>`。

`t.me/+…` / `t.me/joinchat/…` 邀请链接不能用于 Bot API `getChat`，不支持。校验步骤：

1. `getChat`；找不到或机器人不可访问时提示「找不到频道，或机器人还没有加入该频道」。
2. 结果 `type` 必须是 `channel`，否则拒绝。
3. `getChatMember` 查询当前机器人；机器人必须是 `administrator`（兼容旧 `creator`），且 `can_post_messages` 不得为 `false`。不满足时提示「请将机器人邀请为频道管理员，并允许发布消息」。
4. 通过后保存账号并调用 `ctx.publish.notifyAccountsChanged('telegram')`；删除账号后同样通知。

## 发布

`publish({ article, account }, progress)` 开始时按 `account.id` 重新读取完整频道记录，并读取当前机器人与令牌；缺失时发布失败。随后按以下顺序执行：

1. **补偿**：存在 `pending:<article.path>:<account.id>` 时先补写发布记录，成功后删除；补偿失败立即中止，不发送任何远端请求。
2. **内容转换**：文章标题作为第一行加粗文本。正文 Markdown 转为 Telegram HTML 子集：粗体、斜体、删除线、行内代码、代码块、链接、引用；列表转为文本符号，表格与 raw HTML 转为等宽文本。连续文本块合并为不超过 4000 字符的频道消息；超长单块退化为纯文本并按更保守的长度切分，避免 HTML 实体转义后超限。
3. **图片**：独立成段的图片按在文章中的顺序发送；混入段落的图片在文本中保留 `[图片：说明]` 占位，并紧随该段发送。远程图片用 URL 调 `sendPhoto`；本地图片从文章库读取，PNG / JPEG / WebP 且不超过 10 MB 时上传为 `sendPhoto`，其他图片作为 `sendDocument` 上传。上传成功后缓存 Telegram `file_id`，下次复用。图片说明来自 Markdown alt 文本，最长 1000 字符。
4. **发送**：逐条调用 `sendMessage` / `sendPhoto` / `sendDocument`，进度显示「文本 i/n」或「图片 i/n」。HTML 解析失败时用同一段纯文本重试该条消息。
5. **发布记录**：全部消息成功后记录 `{ platform: 'telegram', account, id: '<逗号分隔的消息 id>', url, status: '已发布', at }`。公开频道 URL 为 `https://t.me/<用户名>/<第一条消息 id>`；私有频道按 `-100<数字>` 换算为 `https://t.me/c/<数字>/<第一条消息 id>`。先写 `pending` 再 `ctx.publishHistory.add`，成功后删除 `pending`；写失败时发布以「已发布成功，但写入发布记录失败，下次发布时会自动补写」结束。
6. 返回 `{ kind: 'published', url }`。

Telegram 没有发布去重键；如果请求超时、Worker 终止或发送多条消息中途失败，本次已发出的消息无法撤回或可靠续发。MVP 接受该限制：重复发布会创建新的频道消息，不编辑旧消息，也不自动并发重试。

## 错误

- `network` / `timeout` 转为中文「无法连接网络」/「请求超时」，原始诊断只能放在 `detail` 且必须脱敏令牌。
- Telegram HTTP 401 显示「机器人令牌无效」；429 显示请求过于频繁；其他非 2xx 显示 `Telegram 返回 <状态码>：<description>`。
- 错误作为异常抛出，由便捷发布显示。

## 设置页（E3）

`settings` 视图上方由宿主显示声明式代理设置，下方自定义视图分「机器人」与「频道」两组：机器人状态与绑定操作、频道列表（每行 `[删除]`）与「添加频道」。不显示机器人令牌。

## 测试

单元测试必须覆盖：

- 频道输入解析：用户名、t.me 公开链接、私有 `t.me/c` 链接、数字 ID 与非法输入；
- 公开 / 私有频道消息 URL；
- `getChat` 与 `getChatMember` 校验，含机器人无发布权限；
- 添加账号前未绑定机器人时只提示并跳转设置，不在添加账号流程中打开绑定表单；
- 绑定对话框包含 @BotFather 链接，点击后打开 `https://telegram.me/BotFather`；
- 绑定成功后令牌只写入 secrets，不写入 storage；
- Markdown 格式、图片顺序、引用图片、超长文本切分；
- 文本与图片顺序发送、发布记录、媒体 `file_id` 缓存复用；
- 写发布记录失败后的补偿，补偿失败不得产生远端请求；
- `inherit` / `direct` / `custom` 代理配置生成与非法代理地址；自定义代理必须传入 Telegram API 请求；
- 网络错误中的令牌脱敏。

真实 Telegram 验证需要用户自己的机器人与频道，不纳入自动化测试；发布插件前手工核对：绑定、无权限提示、公开频道、私有频道、长文拆分、本地与远程图片。
