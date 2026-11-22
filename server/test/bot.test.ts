import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBot } from '../src/bot.js';
import type { Config } from '../src/config.js';

test('/start replies with the current HTTPS Mini App URL', async () => {
  const { bot } = createBot({ botToken: '123456:LOCAL-TEST', webAppUrl: 'https://current-tunnel.example/' } as Config);
  bot.botInfo = { id: 123456, is_bot: true, first_name: 'Test', username: 'test_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false };
  const sent: { method: string; payload: Record<string, unknown> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: { message_id: 1, date: 1, chat: { id: 42, type: 'private' } } } as never;
  });
  await bot.handleUpdate({ update_id: 1, message: { message_id: 10, date: 1, chat: { id: 42, type: 'private', first_name: 'Test' }, from: { id: 42, is_bot: false, first_name: 'Test' }, text: '/start', entities: [{ type: 'bot_command', offset: 0, length: 6 }] } });
  assert.equal(sent[0]?.method, 'sendMessage');
  const keyboard = sent[0]?.payload.reply_markup as { inline_keyboard: { web_app: { url: string } }[][] };
  assert.equal(keyboard.inline_keyboard[0]?.[0]?.web_app.url, 'https://current-tunnel.example/');
});
