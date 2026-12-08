import {
  type Account,
  definePlugin,
  type ErrorCode,
  type PluginContext,
  type PublishRecord,
  type PublishRequest,
  SaffronError,
  type ViewNode,
} from '@saffron/plugin-api';
import { buildPostItems, type MediaPostItem, type TextPostItem } from './format.js';
import { messages } from './messages.js';
import { callTelegram, isHtmlEntityError, uploadTelegram } from './telegram.js';

const BOTFATHER_URL = 'https://telegram.me/BotFather';

export interface TelegramBot {
  id: number;
  username?: string;
  firstName: string;
  boundAt: string;
}

export interface TelegramChannelAccount {
  id: string;
  chatId: string;
  title: string;
  username?: string;
}

const failure = (
  code: ErrorCode,
  message: string,
  detail?: string,
  params?: Record<string, string | number | boolean>,
) => new SaffronError(code, message, detail, params);

export function parseChannelInput(input: string): string {
  const original = input.trim();
  if (!original) throw failure('invalid', messages.invalidChannelInput);
  let value = original.split(/[?#]/, 1)[0].replace(/\/+$/, '');
  const link = value.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/(.+)$/i);
  if (link) value = link[1];
  const privateLink = value.match(/^c\/(\d+)(?:\/\d+)?$/i);
  if (privateLink) return '-100' + privateLink[1];
  if (/^-?\d+$/.test(value)) return value;
  const username = value.startsWith('@') ? value.slice(1) : value;
  if (/^[a-z0-9_]{5,32}$/i.test(username)) return '@' + username;
  throw failure('invalid', messages.invalidChannelInput);
}

export function channelMessageUrl(
  account: Pick<TelegramChannelAccount, 'chatId' | 'username'>,
  messageId: number,
): string {
  if (account.username) return `https://t.me/${account.username}/${messageId}`;
  const internal = account.chatId.startsWith('-100')
    ? account.chatId.slice(4)
    : account.chatId.replace(/^-/, '');
  return `https://t.me/c/${internal}/${messageId}`;
}

function display(account: TelegramChannelAccount): Account {
  const suffix = account.username ? '@' + account.username : account.chatId;
  return { id: account.id, label: `${account.title} · ${suffix}` };
}

function botLabel(bot: TelegramBot): string {
  return bot.username ? '@' + bot.username : bot.firstName;
}

function fileName(path: string): string {
  return path.split('/').pop() || 'image';
}

function contentType(name: string): string {
  const ext = name.toLowerCase().split('.').pop();
  return (
    {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      svg: 'image/svg+xml',
    }[ext ?? ''] ?? 'application/octet-stream'
  );
}

function asPhoto(name: string, size: number): boolean {
  return (
    /\.(?:png|jpe?g|webp)$/i.test(name) && size <= 10 * 1024 * 1024
  );
}

async function sha256(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export function createTelegram(ctx: PluginContext) {
  const accounts = async () =>
    (await ctx.storage.get<TelegramChannelAccount[]>('accounts')) ?? [];
  const storedBot = async () => await ctx.storage.get<TelegramBot>('bot');
  const storedToken = async () => await ctx.secrets.get('bot-token');
  const bound = async () => {
    const [bot, token] = await Promise.all([storedBot(), storedToken()]);
    return bot && token ? { bot, token } : null;
  };

  async function verifyBot(tokenInput: string): Promise<TelegramBot> {
    const token = tokenInput.trim();
    if (!token) throw failure('invalid', messages.enterBotToken);
    const me = await callTelegram(ctx, token, 'getMe');
    if (!me?.is_bot || typeof me.id !== 'number')
      throw failure('invalid', messages.invalidBotToken);
    return {
      id: me.id,
      username: typeof me.username === 'string' ? me.username : undefined,
      firstName: typeof me.first_name === 'string' ? me.first_name : botLabelFallback(me),
      boundAt: new Date().toISOString(),
    };
  }

  function botLabelFallback(me: any): string {
    return typeof me?.username === 'string' ? '@' + me.username : 'Telegram Bot';
  }

  async function settings() {
    const [bot, list] = await Promise.all([storedBot(), accounts()]);
    ctx.ui.setView('settings', {
      type: 'stack',
      gap: 15,
      children: [
        {
          type: 'section',
          title: messages.botSection,
          children: [
            bot
              ? {
                  type: 'status',
                  state: 'success',
                  text: messages.botBound(botLabel(bot)),
                }
              : {
                  type: 'status',
                  state: 'attention',
                  text: messages.botNotBound,
                },
            {
              type: 'row',
              gap: 10,
              children: [
                {
                  type: 'button',
                  id: bot ? 'rebind' : 'bind',
                  label: bot ? messages.rebind : messages.bind,
                },
                ...(bot
                  ? [
                      {
                        type: 'button',
                        id: 'unbind',
                        label: messages.unbind,
                        variant: 'text',
                      } as ViewNode,
                    ]
                  : []),
              ],
            },
          ],
        },
        {
          type: 'section',
          title: messages.channelSection,
          children: [
            list.length
              ? {
                  type: 'list',
                  items: list.map((account) => ({
                    key: account.id,
                    node: {
                      type: 'row',
                      justify: 'between',
                      children: [
                        { type: 'text', text: display(account).label },
                        {
                          type: 'button',
                          id: 'delete:' + account.id,
                          label: messages.delete,
                          variant: 'text',
                        },
                      ],
                    },
                  })),
                }
              : { type: 'empty', text: messages.noChannels },
            { type: 'button', id: 'add', label: messages.addAccount },
          ],
        },
      ],
    });
  }

  async function bindBot(opts?: {
    windowId?: string;
  }): Promise<TelegramBot | null> {
    let alive = true;
    let saved: TelegramBot | null = null;
    let busy = false;
    const view = (
      values: Record<string, unknown> = {},
      error?: string,
    ): ViewNode => ({
      type: 'stack',
      gap: 15,
      children: [
        { type: 'text', text: messages.bindHelp, tone: 'muted' },
        { type: 'link', id: 'botfather', label: messages.openBotFather },
        {
          type: 'input',
          id: 'token',
          label: messages.botToken,
          placeholder: messages.botTokenPlaceholder,
          secret: true,
          value: String(values.token ?? ''),
        },
        ...(error ? [{ type: 'error', text: error } as ViewNode] : []),
      ],
    });
    try {
      await ctx.ui.showDialog(
        {
          title: messages.bindTelegramBot,
          view: view(),
          buttons: [
            { id: 'cancel', label: messages.cancel },
            { id: 'save', label: messages.verifyAndBind, variant: 'primary' },
          ],
          busyButton: 'save',
          onBusyClick: async (values) => {
            if (busy) return;
            busy = true;
            try {
              const bot = await verifyBot(String(values.token ?? ''));
              if (!alive) return;
              try {
                await ctx.secrets.set('bot-token', String(values.token).trim());
              } catch (error) {
                if ((error as SaffronError).code === 'unsupported')
                  throw failure('unsupported', messages.keyringUnavailable);
                throw error;
              }
              if (!alive) return;
              await ctx.storage.set('bot', bot);
              saved = bot;
              ctx.publish.notifyAccountsChanged('telegram');
              await settings();
              if (alive) ctx.ui.closeDialog({ button: 'save', values: {} });
            } catch (error) {
              if (alive)
                ctx.ui.updateDialog(view(values, (error as Error).message));
            } finally {
              busy = false;
            }
          },
        },
        opts,
      );
      return saved;
    } finally {
      alive = false;
    }
  }

  async function unbindBot(opts?: { windowId?: string }): Promise<void> {
    const result = await ctx.ui.showDialog(
      {
        title: messages.unbindTitle,
        view: { type: 'text', text: messages.unbindBody },
        buttons: [
          { id: 'cancel', label: messages.cancel },
          { id: 'unbind', label: messages.unbind, variant: 'primary' },
        ],
        defaultButton: 'cancel',
      },
      opts,
    );
    if (result.button !== 'unbind') return;
    await ctx.secrets.delete('bot-token');
    await ctx.storage.delete('bot');
    ctx.publish.notifyAccountsChanged('telegram');
    await settings();
  }

  async function verifyChannel(input: string): Promise<TelegramChannelAccount> {
    const chatInput = parseChannelInput(input);
    const current = await bound();
    if (!current) throw failure('invalid', messages.botMissing);
    let chat: any;
    try {
      chat = await callTelegram(ctx, current.token, 'getChat', {
        chat_id: chatInput,
      });
    } catch (error) {
      const status = (error as SaffronError).params?.status;
      if (status === 400 || status === 403 || status === 404)
        throw failure('not_found', messages.channelNotFound, (error as Error).message);
      throw error;
    }
    if (chat?.type !== 'channel') throw failure('invalid', messages.notChannel);
    let member: any;
    try {
      member = await callTelegram(ctx, current.token, 'getChatMember', {
        chat_id: chatInput,
        user_id: current.bot.id,
      });
    } catch (error) {
      const status = (error as SaffronError).params?.status;
      if (status === 400 || status === 403 || status === 404)
        throw failure('invalid', messages.inviteBotAdmin, (error as Error).message);
      throw error;
    }
    if (
      !['administrator', 'creator'].includes(String(member?.status)) ||
      member?.can_post_messages === false
    )
      throw failure('invalid', messages.inviteBotAdmin);
    const chatId = String(chat.id);
    return {
      id: chatId,
      chatId,
      title:
        typeof chat.title === 'string' && chat.title.trim()
          ? chat.title
          : chat.username
            ? '@' + chat.username
            : chatId,
      username: typeof chat.username === 'string' ? chat.username : undefined,
    };
  }

  async function addAccount(opts?: {
    windowId?: string;
  }): Promise<Account | null> {
    if (!(await bound())) {
      const prompt = await ctx.ui.showDialog(
        {
          title: messages.bindRequiredTitle,
          view: { type: 'text', text: messages.bindRequiredBody },
          buttons: [
            { id: 'cancel', label: messages.cancel },
            { id: 'settings', label: messages.openSettings, variant: 'primary' },
          ],
          defaultButton: 'settings',
        },
        opts,
      );
      if (prompt.button === 'settings') await ctx.ui.openSettings();
      return null;
    }

    let alive = true;
    let saved: Account | null = null;
    let busy = false;
    const view = (
      values: Record<string, unknown> = {},
      error?: string,
    ): ViewNode => ({
      type: 'stack',
      gap: 15,
      children: [
        { type: 'text', text: messages.channelHelp, tone: 'muted' },
        {
          type: 'input',
          id: 'channel',
          label: messages.channelInput,
          placeholder: messages.channelInputPlaceholder,
          value: String(values.channel ?? ''),
        },
        ...(error ? [{ type: 'error', text: error } as ViewNode] : []),
      ],
    });
    try {
      await ctx.ui.showDialog(
        {
          title: messages.addTelegramChannel,
          view: view(),
          buttons: [
            { id: 'cancel', label: messages.cancel },
            { id: 'save', label: messages.verifyAndSave, variant: 'primary' },
          ],
          busyButton: 'save',
          onBusyClick: async (values) => {
            if (busy) return;
            busy = true;
            try {
              const account = await verifyChannel(String(values.channel ?? ''));
              if (!alive) return;
              await ctx.storage.set('accounts', [
                ...(await accounts()).filter((item) => item.id !== account.id),
                account,
              ]);
              saved = display(account);
              ctx.publish.notifyAccountsChanged('telegram');
              await settings();
              if (alive) ctx.ui.closeDialog({ button: 'save', values: {} });
            } catch (error) {
              if (alive)
                ctx.ui.updateDialog(view(values, (error as Error).message));
            } finally {
              busy = false;
            }
          },
        },
        opts,
      );
      return saved;
    } finally {
      alive = false;
    }
  }

  async function sendText(
    token: string,
    account: TelegramChannelAccount,
    item: TextPostItem,
  ) {
    try {
      return await callTelegram(ctx, token, 'sendMessage', {
        chat_id: account.chatId,
        text: item.html,
        parse_mode: 'HTML',
      });
    } catch (error) {
      if (!isHtmlEntityError(error)) throw error;
      return await callTelegram(ctx, token, 'sendMessage', {
        chat_id: account.chatId,
        text: item.plain,
      });
    }
  }

  async function sendMedia(
    token: string,
    botId: number,
    account: TelegramChannelAccount,
    item: MediaPostItem,
  ) {
    const caption = item.caption;
    if (item.source.type === 'url')
      return await callTelegram(ctx, token, 'sendPhoto', {
        chat_id: account.chatId,
        photo: item.source.url,
        ...(caption ? { caption } : {}),
      });

    const data = await ctx.workspace.readFile(item.source.path);
    const name = fileName(item.source.path);
    const photo = asPhoto(name, data.byteLength);
    const method = photo ? 'sendPhoto' : 'sendDocument';
    const field = photo ? 'photo' : 'document';
    const hash = await sha256(data);
    const key = `media:${botId}:${account.id}:${method}:${hash}`;
    const cached = await ctx.storage.get<{ fileId: string }>(key);
    if (cached?.fileId)
      return await callTelegram(ctx, token, method, {
        chat_id: account.chatId,
        [field]: cached.fileId,
        ...(caption ? { caption } : {}),
      });

    const result = await uploadTelegram(ctx, token, method, [
      { name: 'chat_id', data: account.chatId },
      ...(caption ? [{ name: 'caption', data: caption }] : []),
      {
        name: field,
        fileName: name,
        contentType: contentType(name),
        data,
      },
    ]);
    const fileId = photo
      ? Array.isArray((result as any)?.photo)
        ? (result as any).photo.at(-1)?.file_id
        : undefined
      : (result as any)?.document?.file_id;
    if (typeof fileId === 'string') {
      try {
        await ctx.storage.set(key, {
          fileId,
          uploadedAt: new Date().toISOString(),
        });
      } catch {
        /* Media cache persistence must not fail a publish. */
      }
    }
    return result;
  }

  async function publish(
    { article, account }: PublishRequest,
    progress: (text: string) => void,
  ) {
    const target = (await accounts()).find((item) => item.id === account?.id);
    if (!target) throw failure('not_found', messages.accountMissing);
    const bot = await storedBot();
    if (!bot) throw failure('invalid', messages.botMissing);
    const token = await storedToken();
    if (!token) {
      ctx.publish.notifyAccountsChanged('telegram');
      throw failure('not_found', messages.botTokenMissing);
    }

    const pendingKey = `pending:${article.path}:${target.id}`;
    const pending = await ctx.storage.get<PublishRecord>(pendingKey);
    if (pending) {
      const history = await ctx.publishHistory.list(article.path);
      if (
        !history.some(
          (item) =>
            item.platform === pending.platform &&
            item.account === pending.account &&
            item.id === pending.id,
        )
      )
        await ctx.publishHistory.add(article.path, pending);
      await ctx.storage.delete(pendingKey);
    }

    const items = buildPostItems(article, (path, ref) =>
      ctx.workspace.resolve(path, ref),
    ).filter((item) => item.kind !== 'message' || item.plain.trim());
    if (!items.length) throw failure('invalid', messages.emptyArticle);
    const textTotal = items.filter((item) => item.kind === 'message').length;
    const mediaTotal = items.filter((item) => item.kind === 'media').length;
    let textIndex = 0;
    let mediaIndex = 0;
    const messageIds: number[] = [];
    for (const item of items) {
      const result =
        item.kind === 'message'
          ? (progress(messages.textProgress(++textIndex, textTotal)),
            await sendText(token, target, item))
          : (progress(messages.imageProgress(++mediaIndex, mediaTotal)),
            await sendMedia(token, bot.id, target, item));
      if (typeof (result as any)?.message_id !== 'number')
        throw failure('invalid', messages.invalidTelegramResponse);
      messageIds.push((result as any).message_id);
    }
    const firstId = messageIds[0];
    const record: PublishRecord = {
      platform: 'telegram',
      account: target.id,
      id: messageIds.join(','),
      url: channelMessageUrl(target, firstId),
      status: messages.published,
      at: new Date().toISOString(),
    };
    try {
      await ctx.storage.set(pendingKey, record);
      await ctx.publishHistory.add(article.path, record);
      await ctx.storage.delete(pendingKey);
    } catch (error) {
      throw failure('io', messages.historyWriteFailed, (error as Error).message);
    }
    return { kind: 'published', url: record.url } as const;
  }

  return {
    verifyBot,
    bindBot,
    unbindBot,
    verifyChannel,
    addAccount,
    publish,
    settings,
    listAccounts: async () => (await accounts()).map(display),
    async removeAccount(id: string) {
      await ctx.storage.set(
        'accounts',
        (await accounts()).filter((account) => account.id !== id),
      );
      ctx.publish.notifyAccountsChanged('telegram');
      await settings();
    },
  };
}

export default definePlugin({
  async activate(ctx) {
    const telegram = createTelegram(ctx);
    ctx.publish.registerTarget('telegram', telegram);
    ctx.commands.register('saffron.telegram.addAccount', {
      run: () => telegram.addAccount(),
    });
    ctx.ui.onAction('dialog', async (action) => {
      if (action.nodeId === 'botfather')
        await ctx.shell.openExternal(BOTFATHER_URL);
    });
    ctx.ui.onAction('settings', async (action) => {
      if (action.nodeId === 'bind' || action.nodeId === 'rebind')
        await telegram.bindBot({ windowId: action.windowId });
      if (action.nodeId === 'unbind')
        await telegram.unbindBot({ windowId: action.windowId });
      if (action.nodeId === 'add')
        await telegram.addAccount({ windowId: action.windowId });
      if (action.nodeId.startsWith('delete:'))
        await telegram.removeAccount(action.nodeId.slice(7));
    });
    await telegram.settings();
  },
});
