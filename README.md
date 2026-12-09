# saffron-plugin-telegram

Saffron 的 Telegram 频道发布插件。它是 saffron-project 下的独立第一方插件，不随 Saffron 桌面应用内置；插件 id 为 `saffron.telegram`。

插件通过 Telegram Bot API 发布 Markdown 文章：绑定一个机器人、把机器人邀请为频道管理员、添加一个或多个频道，然后在便捷发布中把文章发送到频道。行为契约见 `docs/spec.md`。

## 使用

1. 在 Saffron 的插件设置页打开 Telegram，点击「绑定机器人」；在绑定对话框中点击「打开 @BotFather」，创建机器人并复制令牌。机器人只能在插件设置页绑定、更换或解绑。
2. 把令牌粘贴到同一个绑定对话框并校验保存。令牌只保存在系统钥匙串中。
3. 把机器人邀请进目标频道，设为管理员，并允许「发布消息」。
4. 在 Telegram 插件设置页点击「添加频道」，填写：
   - 公开频道：`@channelname`、`channelname` 或 `https://t.me/channelname`；
   - 私有频道：`-100…` 数字 ID，或直接粘贴私有消息链接 `https://t.me/c/<数字>/<消息号>`，插件会换算为频道 ID。
5. 在「便捷发布」中添加 Telegram 频道卡片并发布。

Telegram 邀请链接（`t.me/+…` 或 `t.me/joinchat/…`）不能用于 Bot API 查询频道，插件不支持用邀请链接添加频道。重复发布会创建新的频道消息，不会编辑旧消息。

## 代理

Telegram 插件设置页顶部可单独设置代理：

- 「跟随全局」：使用 Saffron 全局代理设置与环境变量；
- 「不使用代理」：Telegram 请求直连；
- 「自定义代理」：Telegram 请求使用下方「代理地址」，支持 `http`、`https`、`socks5`、`socks5h`；「绕过代理」使用逗号分隔规则，例如 `localhost, 127.0.0.1, .example.com`。

代理只作用于 Telegram 插件的机器人校验、频道校验与发布请求，不影响其他插件或 Saffron 本体。

## 安装

在 Saffron 中打开「设置 → 插件市场」，找到 Telegram 并安装。安装后立即可用；之后可在「设置 → 已安装插件」中检查更新。

## 开发

```sh
pnpm install --frozen-lockfile
pnpm check          # TypeScript
pnpm test           # 单元测试
pnpm build          # 输出 dist/main.js
pnpm package:plugin # 输出 release/saffron-plugin-telegram/
```

`@saffron/plugin-api` 与 `@saffron/markdown` 通过 pnpm 的 Git 子目录依赖固定到 Saffron 仓库的提交，而不是浮动分支。升级这两个依赖时必须一起固定到同一提交，并按该提交中的插件 API Spec 核对兼容性。
