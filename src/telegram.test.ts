import { type PluginContext, SaffronError } from '@saffron/plugin-api';
import { expect, it, vi } from 'vitest';
import plugin, {
  channelMessageUrl,
  createTelegram,
  parseChannelInput,
} from './main.js';
import { requestProxy } from './telegram.js';

const bot = {
  id: 42,
  username: 'publishbot',
  firstName: 'Publish Bot',
  boundAt: '2026-01-01T00:00:00.000Z',
};
const channel = {
  id: '-1001234567890',
  chatId: '-1001234567890',
  title: 'Release Notes',
  username: 'release_notes',
};
const token = '123456:secret-token';

function fixture() {
  const store = new Map<string, any>([
    ['accounts', [channel]],
    ['bot', bot],
  ]);
  const secrets = new Map<string, string>([['bot-token', token]]);
  const settings = new Map<string, unknown>([
    ['proxyMode', 'inherit'],
    ['proxyUrl', ''],
    ['proxyNoProxy', ''],
  ]);
  const history: any[] = [];
  let messageId = 0;
  const fetch = vi.fn(async (url: string, init: any): Promise<any> => {
    const method = url.slice(url.lastIndexOf('/') + 1);
    if (method === 'sendMessage')
      return { status: 200, headers: {}, body: { ok: true, result: { message_id: ++messageId } } };
    if (method === 'sendPhoto')
      return {
        status: 200,
        headers: {},
        body: {
          ok: true,
          result: {
            message_id: ++messageId,
            photo: [{ file_id: 'small' }, { file_id: 'large' }],
          },
        },
      };
    return { status: 200, headers: {}, body: { ok: true, result: { message_id: ++messageId } } };
  });
  const add = vi.fn(async (_path: string, record: any) => {
    history.unshift(record);
  });
  const dialogs: any[] = [];
  const releases: Function[] = [];
  const actionHandlers: Record<string, Function> = {};
  const ctx = {
    storage: {
      get: async (key: string) => store.get(key),
      set: async (key: string, value: any) => {
        store.set(key, value);
      },
      delete: async (key: string) => {
        store.delete(key);
      },
    },
    secrets: {
      get: async (key: string) => secrets.get(key),
      set: async (key: string, value: string) => {
        secrets.set(key, value);
      },
      delete: async (key: string) => {
        secrets.delete(key);
      },
    },
    net: { fetch },
    settings: {
      get: (key: string) => settings.get(key),
      onDidChange: () => ({ dispose() {} }),
    },
    publishHistory: { list: async () => history, add },
    workspace: {
      resolve: (_path: string, ref: string) =>
        ref.startsWith('https:') ? null : 'posts/' + ref,
      readFile: async () => new Uint8Array([1, 2, 3]),
    },
    publish: {
      notifyAccountsChanged: vi.fn(),
      registerTarget: vi.fn(),
    },
    commands: {
      register: vi.fn(() => ({ setEnabled() {}, dispose() {} })),
    },
    ui: {
      setView: vi.fn(),
      updateDialog: vi.fn(),
      closeDialog: vi.fn(),
      showDialog: (spec: any) => {
        dialogs.push(spec);
        return new Promise((resolve) => releases.push(resolve));
      },
      openSettings: vi.fn(async () => {}),
      onAction: vi.fn((viewId: string, cb: Function) => {
        actionHandlers[viewId] = cb;
        return { dispose() {} };
      }),
    },
    shell: { openExternal: vi.fn(async () => {}) },
  } as unknown as PluginContext;
  return {
    telegram: createTelegram(ctx),
    ctx,
    store,
    secrets,
    settings,
    history,
    fetch,
    add,
    dialogs,
    releases,
    actionHandlers,
  };
}

const publishRequest = {
  article: {
    path: 'posts/a.md',
    title: 'Post',
    body: 'Hello **world**\n\n![cover](cover.png)',
    meta: {},
  },
  account: { id: channel.id, label: channel.title },
  options: {},
};

it('parses public, private, numeric, and link channel inputs', () => {
  expect(parseChannelInput('@release_notes')).toBe('@release_notes');
  expect(parseChannelInput('release_notes')).toBe('@release_notes');
  expect(parseChannelInput('https://t.me/release_notes')).toBe('@release_notes');
  expect(parseChannelInput('https://t.me/c/1234567890/7')).toBe('-1001234567890');
  expect(parseChannelInput('-1001234567890')).toBe('-1001234567890');
  expect(() => parseChannelInput('https://example.com/x')).toThrow('无效');
});

it('builds public and private channel post links', () => {
  expect(channelMessageUrl(channel, 9)).toBe('https://t.me/release_notes/9');
  expect(channelMessageUrl({ chatId: channel.chatId }, 9)).toBe(
    'https://t.me/c/1234567890/9',
  );
});

it('builds request proxy configuration from plugin settings', () => {
  const f = fixture();
  expect(requestProxy(f.ctx)).toBeUndefined();
  f.settings.set('proxyMode', 'direct');
  expect(requestProxy(f.ctx)).toEqual({ mode: 'direct' });
  f.settings.set('proxyMode', 'custom');
  f.settings.set('proxyUrl', ' socks5h://127.0.0.1:1080 ');
  f.settings.set('proxyNoProxy', 'localhost, .example.com');
  expect(requestProxy(f.ctx)).toEqual({
    mode: 'custom',
    url: 'socks5h://127.0.0.1:1080',
    noProxy: 'localhost, .example.com',
  });
  f.settings.set('proxyUrl', 'https://proxy.example.com/path');
  expect(() => requestProxy(f.ctx)).toThrow('自定义代理地址无效');
});

it('passes the configured proxy to Telegram API requests', async () => {
  const f = fixture();
  f.settings.set('proxyMode', 'custom');
  f.settings.set('proxyUrl', 'http://127.0.0.1:7890');
  f.fetch.mockImplementation(async () => ({
    status: 200,
    headers: {},
    body: {
      ok: true,
      result: { id: 42, is_bot: true, username: 'publishbot', first_name: 'Publish Bot' },
    },
  }));
  await f.telegram.verifyBot(token);
  expect(f.fetch.mock.calls[0][1].proxy).toEqual({
    mode: 'custom',
    url: 'http://127.0.0.1:7890',
  });
});

it('validates that the bot can post to the selected channel', async () => {
  const f = fixture();
  f.fetch.mockImplementation(async (url: string, init: any) => {
    const method = url.slice(url.lastIndexOf('/') + 1);
    if (method === 'getChat') {
      expect(JSON.parse(init.body).chat_id).toBe('@release_notes');
      return {
        status: 200,
        headers: {},
        body: {
          ok: true,
          result: {
            id: -1001234567890,
            type: 'channel',
            title: 'Release Notes',
            username: 'release_notes',
          },
        },
      };
    }
    return {
      status: 200,
      headers: {},
      body: {
        ok: true,
        result: { status: 'administrator', can_post_messages: true },
      },
    };
  });
  await expect(f.telegram.verifyChannel('@release_notes')).resolves.toMatchObject(channel);
});

it('rejects channels where the bot cannot post', async () => {
  const f = fixture();
  f.fetch.mockImplementation(async (url: string) => {
    const method = url.slice(url.lastIndexOf('/') + 1);
    return {
      status: 200,
      headers: {},
      body: {
        ok: true,
        result:
          method === 'getChat'
            ? { id: -1001234567890, type: 'channel', title: 'Release Notes' }
            : { status: 'administrator', can_post_messages: false },
      },
    };
  });
  await expect(f.telegram.verifyChannel('@release_notes')).rejects.toThrow(
    '邀请为频道管理员',
  );
});

it('directs unbound users to settings instead of binding in the account flow', async () => {
  const f = fixture();
  f.store.delete('bot');
  f.secrets.delete('bot-token');
  const promise = f.telegram.addAccount();
  await vi.waitFor(() => expect(f.dialogs[0]?.title).toBe('需要先绑定机器人'));
  expect(f.dialogs[0].buttons.map((button: any) => button.id)).toEqual([
    'cancel',
    'settings',
  ]);
  f.releases[0]({ button: 'settings', values: {} });
  await expect(promise).resolves.toBeNull();
  expect(f.ctx.ui.openSettings).toHaveBeenCalledTimes(1);
  expect(f.dialogs).toHaveLength(1);
});

it('binds a validated bot and stores the token only in secrets', async () => {
  const f = fixture();
  f.store.delete('bot');
  f.secrets.delete('bot-token');
  f.fetch.mockImplementation(async () => ({
    status: 200,
    headers: {},
    body: {
      ok: true,
      result: { id: 42, is_bot: true, username: 'publishbot', first_name: 'Publish Bot' },
    },
  }));
  const promise = f.telegram.bindBot();
  expect(f.dialogs[0].view.children).toContainEqual({
    type: 'link',
    id: 'botfather',
    label: '打开 @BotFather',
  });
  await f.dialogs[0].onBusyClick({ token });
  expect(f.secrets.get('bot-token')).toBe(token);
  expect(f.store.get('bot')).toMatchObject({ id: 42, username: 'publishbot' });
  expect(JSON.stringify(f.store.get('bot'))).not.toContain(token);
  expect(f.ctx.ui.closeDialog).toHaveBeenCalled();
  f.releases[0]({ button: 'save', values: {} });
  await expect(promise).resolves.toMatchObject({ id: 42 });
});


it('opens BotFather from the binding dialog link', async () => {
  const f = fixture();
  await plugin.activate(f.ctx);
  await f.actionHandlers.dialog({
    nodeId: 'botfather',
    action: 'click',
    windowId: 'main',
  });
  expect(f.ctx.shell.openExternal).toHaveBeenCalledWith(
    'https://telegram.me/BotFather',
  );
});

it('publishes ordered text and image posts, records history, and reuses uploaded media', async () => {
  const f = fixture();
  const result = await f.telegram.publish(publishRequest, () => {});
  expect(result.url).toBe('https://t.me/release_notes/1');
  const firstText = f.fetch.mock.calls.find(([url]) => url.endsWith('/sendMessage'))!;
  expect(JSON.parse(firstText[1].body).text).toContain('<strong>Post</strong>');
  const firstPhoto = f.fetch.mock.calls.find(([url]) => url.endsWith('/sendPhoto'))!;
  expect(firstPhoto[1].body.multipart.some((part: any) => part.fileName === 'cover.png')).toBe(true);
  expect(f.history[0]).toMatchObject({
    platform: 'telegram',
    account: channel.id,
    id: '1,2',
    status: '已发布',
  });

  await f.telegram.publish(publishRequest, () => {});
  const photoCalls = f.fetch.mock.calls.filter(([url]) => url.endsWith('/sendPhoto'));
  expect(photoCalls).toHaveLength(2);
  expect(typeof photoCalls[1][1].body).toBe('string');
  expect(JSON.parse(photoCalls[1][1].body).photo).toBe('large');
});

it('compensates failed history writes before any further remote operation', async () => {
  const f = fixture();
  f.store.set('pending:posts/a.md:' + channel.id, {
    platform: 'telegram',
    account: channel.id,
    id: '7',
    url: 'https://t.me/release_notes/7',
    at: '2026-01-01T00:00:00Z',
  });
  f.add.mockRejectedValue(new Error('disk'));
  await expect(f.telegram.publish(publishRequest, () => {})).rejects.toThrow('disk');
  expect(f.fetch).not.toHaveBeenCalled();
});

it('redacts bot tokens from transport error details', async () => {
  const f = fixture();
  f.fetch.mockRejectedValue(
    new SaffronError(
      'network',
      `connect https://api.telegram.org/bot${token}/getMe failed`,
    ),
  );
  try {
    await f.telegram.verifyBot(token);
    throw new Error('expected failure');
  } catch (error) {
    const err = error as SaffronError;
    expect(err.message).toBe('无法连接网络');
    expect(err.detail).toContain('<redacted>');
    expect(`${err.message}\n${err.detail}`).not.toContain(token);
  }
});
