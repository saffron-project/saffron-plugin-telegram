# saffron-plugin-telegram

Saffron 的 Telegram 频道发布插件。它是 saffron-project 下的独立第一方插件，不随 Saffron 桌面应用内置；插件 id 为 `saffron.telegram`。

插件通过 Telegram Bot API 发布 Markdown 文章：绑定一个机器人、把机器人邀请为频道管理员、添加一个或多个频道，然后在便捷发布中把文章发送到频道。行为契约见 `docs/spec.md`。

## 使用

1. 在 Telegram 中联系 `@BotFather` 创建机器人并复制令牌。
2. 在 Saffron 的插件设置页打开 Telegram，点击「绑定机器人」并粘贴令牌。令牌只保存在系统钥匙串中。
3. 把机器人邀请进目标频道，设为管理员，并允许「发布消息」。
4. 在 Telegram 插件设置页点击「添加频道」，填写：
   - 公开频道：`@channelname`、`channelname` 或 `https://t.me/channelname`；
   - 私有频道：`-100…` 数字 ID，或直接粘贴私有消息链接 `https://t.me/c/<数字>/<消息号>`，插件会换算为频道 ID。
5. 在「便捷发布」中添加 Telegram 频道卡片并发布。

Telegram 邀请链接（`t.me/+…` 或 `t.me/joinchat/…`）不能用于 Bot API 查询频道，插件不支持用邀请链接添加频道。重复发布会创建新的频道消息，不会编辑旧消息。

## 安装

当前 Saffron 支持从本地文件夹安装插件，尚无插件市场：

```sh
git clone https://github.com/saffron-project/saffron-plugin-telegram.git
cd saffron-plugin-telegram
pnpm install --frozen-lockfile
pnpm build
```

然后在 Saffron 的「设置 → 插件管理 → 安装插件」中选择本仓库目录。安装时会复制 `saffron-plugin.json` 与 `dist/main.js`；之后升级插件时重新执行 `pnpm install --frozen-lockfile && pnpm build`，再从同一目录安装一次。

## 开发

```sh
pnpm install --frozen-lockfile
pnpm check          # TypeScript
pnpm test           # 单元测试
pnpm build          # 输出 dist/main.js
pnpm package:plugin # 输出 release/saffron-plugin-telegram/
```

`@saffron/plugin-api` 与 `@saffron/markdown` 通过 pnpm 的 Git 子目录依赖固定到 Saffron 仓库的提交，而不是浮动分支。升级这两个依赖时必须一起固定到同一提交，并按该提交中的插件 API Spec 核对兼容性。
