import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBot, CB, welcomeText, tariffsText } from '../src/bot.js';
import { PRIVACY_URL, TERMS_URL, SUPPORT_USERNAME } from '../src/legal.js';

test('/info, /инфо and the information button show the new documents and support contact', async () => {
  const { bot } = createBot({ botToken: '1:test', webAppUrl: 'https://example.org/', trialDays: 3, deviceLimit: 3, supportUsername: SUPPORT_USERNAME, privacyUrl: PRIVACY_URL, termsUrl: TERMS_URL }, {
    botInfo: { id: 1, is_bot: true, first_name: 'Mraz1VPN', username: 'mraz1vpn_bot' } as never,
  });
  const sent: Record<string, unknown>[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === 'sendMessage') sent.push(payload as Record<string, unknown>);
    return { ok: true, result: true } as never;
  });
  for (const text of ['/info','/инфо']) {
    await bot.handleUpdate({ update_id: sent.length + 1, message: { message_id: 1, date: 0, chat: { id: 42, type: 'private', first_name: 'Test' }, from: { id: 42, is_bot: false, first_name: 'Test' }, text, entities: text === '/info' ? [{ type: 'bot_command', offset: 0, length: 5 }] : undefined } } as never);
  }
  await bot.handleUpdate({ update_id: 3, callback_query: { id: 'info', chat_instance: 'x', data: CB.info, from: { id: 42, is_bot: false, first_name: 'Test' }, message: { message_id: 1, date: 0, chat: { id: 42, type: 'private' } } } } as never);
  assert.equal(sent.length, 3);
  for (const message of sent) {
    assert.match(String(message.text), /@Durovasdas/);
    const text = JSON.stringify(message.reply_markup);
    for (const url of [PRIVACY_URL, TERMS_URL, 'https://t.me/Durovasdas']) assert.ok(text.includes(url));
    assert.doesNotMatch(text, /08-12-99|08-12-15/);
  }
});

test('public promotional copy has no geographic or circumvention claims', () => {
  const text = welcomeText({ vpn: null, providers: [], trialDays: 3, deviceLimit: 3 }) + tariffsText({ providers: [], trialDays: 3, deviceLimit: 3 });
  assert.doesNotMatch(text, /Нидерланд|без ограничений|свободн.{0,8}интернет|локаци|обход|блокиров|глушил|бел.{0,4}спис|чебурнет|\bLTE\b|\bDPI\b|ТСПУ|где другие режут/i);
});
