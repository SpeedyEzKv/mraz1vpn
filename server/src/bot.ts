import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import type { UserFromGetMe } from 'grammy/types';
import type { Config } from './config.js';
import { PLANS } from './payments/plans.js';
import { plural } from './text.js';
import type { VpnSummary } from './vpn/service.js';

const days = (n: number) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const dateFmt = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' });

type BotConfig = Pick<Config, 'botToken' | 'webAppUrl' | 'trialDays' | 'deviceLimit' | 'supportUsername'> &
  Partial<Pick<Config, 'privacyUrl' | 'termsUrl' | 'vpnEnabled'>>;

export interface WelcomeInput {
  vpn: VpnSummary | null; // null — не удалось узнать (база недоступна): показываем общий текст
  providers: string[]; // доступные способы оплаты
  trialDays: number;
  deviceLimit: number;
}

/** Самая низкая цена за месяц среди тарифов (для строки «от … ₽/мес»). */
export const minMonthlyRub = () => Math.min(...PLANS.map((p) => Math.round(p.priceKop / p.months / 100)));

/** Текст приветствия (HTML). Описание услуги и условий подписки. */
export function welcomeText(w: WelcomeInput): string {
  const pay = [
    w.providers.includes('cryptobot') ? 'криптовалютой' : null,
  ].filter(Boolean);

  const lines = [
    '<b>Mraz1VPN — быстрый и стабильный VPN</b>',
    '',
    '🛡 Сервис защищённого подключения к сети',
    '👤 Персональная ссылка подключения и личный кабинет в Telegram',
    `📱 До ${w.deviceLimit} ${plural(w.deviceLimit, 'устройства', 'устройств', 'устройств')} одновременно: iPhone, Android, Windows, Mac`,
    '⚡️ Подключение в одну кнопку через Happ, v2RayTun или Hiddify',
  ];
  if (pay.length) lines.push(`💳 Оплата ${pay.join(' или ')}, от ${minMonthlyRub()} ₽ в месяц`);
  lines.push('');

  const v = w.vpn;
  if (v && (v.status === 'trial' || v.status === 'active') && v.expiresAt) {
    const what = v.status === 'trial' ? 'Пробный период действует' : 'Подписка действует';
    lines.push(`<b>${what} до ${esc(dateFmt.format(new Date(v.expiresAt)))}.</b> Продлить можно по кнопке ниже.`);
  } else if (v && v.status === 'expired') {
    lines.push('<b>Подписка закончилась.</b> Продлите — ссылка на ваших устройствах останется прежней.');
  } else if (!v || v.trialAvailable) {
    lines.push(`<b>Попробуйте ${days(w.trialDays)} бесплатно по кнопке ниже 👇</b>`);
  } else {
    lines.push('<b>Оформите подписку по кнопке ниже 👇</b>');
  }
  return lines.join('\n');
}

/** Ссылка на кабинет с нужным экраном: кабинет читает ?screen= при открытии. */
export const cabinetUrl = (base: string, screen?: 'plans' | 'connect' | 'trial', plan?: string) => {
  if (!screen) return base;
  const u = new URL(base);
  u.searchParams.set('screen', screen);
  if (plan) u.searchParams.set('plan', plan); // кабинет сразу откроет оплату этого тарифа
  return u.toString();
};

export function welcomeKeyboard(cfg: Pick<BotConfig, 'webAppUrl' | 'trialDays' | 'vpnEnabled'>, vpn: VpnSummary | null) {
  const kb = new InlineKeyboard();
  const trial = cfg.vpnEnabled !== false && (!vpn || vpn.trialAvailable);
  if (trial) kb.webApp(`🎁 ${days(cfg.trialDays)} бесплатно`, cabinetUrl(cfg.webAppUrl, 'trial')).row();
  const hasSub = vpn && vpn.status !== 'none';
  kb.webApp(hasSub ? '💳 Продлить подписку' : '💳 Оформить подписку', cabinetUrl(cfg.webAppUrl, 'plans')).row();
  kb.webApp('👤 Личный кабинет', cfg.webAppUrl).row();
  if (cfg.vpnEnabled !== false) kb.webApp('❓ Как подключить VPN', cabinetUrl(cfg.webAppUrl, 'connect')).row();
  kb.text('💰 Тарифы', CB.tariffs).row();
  kb.text('🛟 Поддержка', CB.support).row();
  kb.text('ℹ️ Информация', CB.info).row();
  return kb;
}

/* ---------- Тарифы: цены и условия открыто, до оплаты (требование платёжной системы) ---------- */
const rub = (kop: number) => `${Math.round(kop / 100)} ₽`;

/** Выгода в % относительно помесячной оплаты (0 для месячного тарифа). */
export function planSaving(p: (typeof PLANS)[number]): number {
  const base = PLANS.find((x) => x.months === 1);
  if (!base || p.months <= 1) return 0;
  return Math.max(0, Math.round((1 - p.priceKop / (base.priceKop * p.months)) * 100));
}

/** Подпись кнопки тарифа: «3 месяца — 249 ₽ · выгода 17%». */
export const tariffButtonText = (p: (typeof PLANS)[number]) => {
  const saving = planSaving(p);
  return `${p.title} — ${rub(p.priceKop)}${saving > 0 ? ` · выгода ${saving}%` : ''}`;
};

export function tariffsText(w: Pick<WelcomeInput, 'providers' | 'trialDays' | 'deviceLimit'>): string {
  const pay = [
    w.providers.includes('cryptobot') ? 'криптовалютой (CryptoBot)' : null,
  ].filter(Boolean);
  const devices = `${w.deviceLimit} ${plural(w.deviceLimit, 'устройства', 'устройств', 'устройств')}`;
  return [
    '💰 <b>Тарифы Mraz1VPN</b>',
    '',
    '<b>В любой тариф входит:</b>',
    '— доступ к VPN-сервису на срок выбранного тарифа',
    '— персональная ссылка подключения и инструкции по настройке',
    `— до ${devices} одновременно`,
    '',
    `🎁 Новым пользователям — ${days(w.trialDays)} бесплатно, без оплаты.`,
    ...(pay.length ? [`💳 Оплата ${pay.join(' или ')}. Цены указаны в рублях.`] : []),
    '⚡️ Доступ открывается сразу после оплаты.',
    '🔁 Подписка не продлевается автоматически: деньги не списываются без вашего действия.',
    '',
    'Подробные условия — в пользовательском соглашении.',
    '',
    '<b>Выберите тариф 👇</b>',
  ].join('\n');
}

export function tariffsKeyboard(cfg: Pick<BotConfig, 'webAppUrl'> & Partial<Pick<BotConfig, 'termsUrl'>>) {
  const kb = new InlineKeyboard();
  // Каждый тариф — своя кнопка: кабинет откроется сразу на оплате выбранного тарифа.
  for (const p of PLANS) kb.webApp(tariffButtonText(p), cabinetUrl(cfg.webAppUrl, 'plans', p.id)).row();
  if (cfg.termsUrl) kb.url('📜 Пользовательское соглашение', cfg.termsUrl).row();
  kb.text('↩️ Назад', CB.close);
  return kb;
}

/* ---------- Поддержка: подменю с документами ---------- */
export const CB = { tariffs: 'tariffs', support: 'support', info: 'info', docs: 'support:docs', back: 'support:back', close: 'support:close' } as const;

export const SUPPORT_TEXT = '🛟 <b>Техническая поддержка</b>\n\nОтветим на вопросы по подключению, оплате и работе VPN.';
export const DOCS_TEXT = '📄 <b>Документы</b>\n\nПравила сервиса и обработка персональных данных.';

export function supportKeyboard(cfg: Pick<BotConfig, 'supportUsername'>) {
  const kb = new InlineKeyboard();
  if (cfg.supportUsername) kb.url('💬 Написать в поддержку', `https://t.me/${cfg.supportUsername}`).row();
  kb.text('📄 Документы', CB.docs).row();
  kb.text('↩️ Назад', CB.close);
  return kb;
}

export function docsKeyboard(cfg: Pick<BotConfig, 'privacyUrl' | 'termsUrl'> & Partial<Pick<BotConfig, 'supportUsername'>>) {
  const kb = new InlineKeyboard();
  if (cfg.termsUrl) kb.url('📜 Пользовательское соглашение', cfg.termsUrl).row();
  if (cfg.privacyUrl) kb.url('🔒 Политика конфиденциальности', cfg.privacyUrl).row();
  if (cfg.supportUsername) kb.url(`💬 Поддержка: @${cfg.supportUsername}`, `https://t.me/${cfg.supportUsername}`).row();
  kb.text('↩️ Назад', CB.back);
  return kb;
}

const BANNER_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'welcome.png');

export function createBot(
  config: BotConfig,
  deps: {
    getSummary?: (userId: number) => Promise<VpnSummary>;
    providers?: () => string[];
    // /start ref_XXXX: привязать нового юзера к пригласившему.
    registerReferral?: (user: { id: number; username?: string; first_name?: string; last_name?: string; language_code?: string }, payload: string) => Promise<boolean>;
    botInfo?: UserFromGetMe; // для тестов: без запроса getMe к Telegram
  } = {},
) {
  const bot = new Bot(config.botToken, deps.botInfo ? { botInfo: deps.botInfo } : undefined);

  const cabinetKeyboard = () => new InlineKeyboard().webApp('Открыть кабинет', config.webAppUrl);

  // Баннер загружаем в Telegram один раз, дальше отправляем по file_id — быстрее и без лишнего трафика.
  let bannerFileId: string | null = null;
  let banner: Buffer | null = null;
  try {
    banner = readFileSync(BANNER_PATH);
  } catch {
    banner = null; // нет файла — приветствие уйдёт без картинки
  }

  bot.command('start', async (ctx) => {
    if (ctx.from && ctx.match && deps.registerReferral) {
      try {
        await deps.registerReferral(ctx.from, ctx.match);
      } catch (e) {
        console.error('start: реферал не записан', (e as Error).message);
      }
    }
    let vpn: VpnSummary | null = null;
    if (ctx.from && deps.getSummary) {
      try {
        vpn = await deps.getSummary(ctx.from.id);
      } catch (e) {
        console.error('start: сводка недоступна', (e as Error).message);
      }
    }
    const text = config.vpnEnabled === false
      ? '<b>Mraz1VPN — личный кабинет</b>\n\nКабинет и тарифы доступны. Подключение VPN пока отключено.'
      : welcomeText({
      vpn,
      providers: deps.providers?.() ?? [],
      trialDays: config.trialDays,
      deviceLimit: config.deviceLimit,
    });
    const reply_markup = welcomeKeyboard(config, vpn);

    if (!banner && !bannerFileId) return ctx.reply(text, { parse_mode: 'HTML', reply_markup });
    const msg = await ctx.replyWithPhoto(bannerFileId ?? new InputFile(banner!, 'welcome.png'), {
      caption: text,
      parse_mode: 'HTML',
      reply_markup,
    });
    bannerFileId ??= msg.photo.at(-1)?.file_id ?? null;
  });

  const sendSupport = (ctx: Context) =>
    ctx.reply(SUPPORT_TEXT, { parse_mode: 'HTML', reply_markup: supportKeyboard(config) });

  bot.command('support', (ctx) => sendSupport(ctx));

  const sendInfo = (ctx: Context) => ctx.reply(
    `ℹ️ <b>Информация о Mraz1VPN</b>\n\nДокументы доступны по кнопкам ниже.\nПоддержка: @${esc(config.supportUsername)}`,
    { parse_mode: 'HTML', reply_markup: docsKeyboard(config), link_preview_options: { is_disabled: true } },
  );
  bot.command('info', sendInfo);
  bot.hears(/^\/инфо(?:@[A-Za-z0-9_]+)?(?:\s|$)/i, sendInfo);
  bot.callbackQuery(CB.info, async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendInfo(ctx);
  });

  const sendTariffs = (ctx: Context) =>
    ctx.reply(
      tariffsText({ providers: deps.providers?.() ?? [], trialDays: config.trialDays, deviceLimit: config.deviceLimit }),
      { parse_mode: 'HTML', reply_markup: tariffsKeyboard(config) },
    );

  bot.command('tariffs', (ctx) => sendTariffs(ctx));
  bot.callbackQuery(CB.tariffs, async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendTariffs(ctx);
  });

  // Кнопки подменю. Сообщение поддержки редактируется на месте: Поддержка ⇄ Документы.
  bot.callbackQuery(CB.support, async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendSupport(ctx);
  });
  bot.callbackQuery(CB.docs, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(DOCS_TEXT, { parse_mode: 'HTML', reply_markup: docsKeyboard(config) });
  });
  bot.callbackQuery(CB.back, async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(SUPPORT_TEXT, { parse_mode: 'HTML', reply_markup: supportKeyboard(config) });
  });
  bot.callbackQuery(CB.close, async (ctx) => {
    await ctx.answerCallbackQuery();
    // «Назад» из поддержки и тарифов: убираем подменю, главное меню остаётся выше.
    await ctx.deleteMessage().catch(() => ctx.editMessageReplyMarkup({ reply_markup: undefined }));
  });

  // На любое другое сообщение — короткая подсказка с кнопками.
  bot.on('message', (ctx) =>
    ctx.reply('Всё управление — в кабинете. Вопрос по работе VPN — в техподдержку.', {
      reply_markup: welcomeKeyboard(config, null).toFlowed(2),
    }),
  );

  bot.catch((err) => console.error('bot error', err.error));

  /** Кнопка меню слева от поля ввода и команды. Вызывается при старте сервера. */
  async function setupProfile() {
    await bot.api.setMyCommands([
      { command: 'start', description: 'Главное меню' },
      { command: 'tariffs', description: 'Тарифы и цены' },
      { command: 'support', description: 'Поддержка и документы' },
      { command: 'info', description: 'Документы и контакты' },
    ]);
    await bot.api.setMyDescription(`Mraz1VPN — сервис защищённого подключения к сети. Личный кабинет, тарифы и документы доступны в боте. Поддержка: @${config.supportUsername}.`);
    await bot.api.setMyShortDescription(`Mraz1VPN · Личный кабинет и тарифы · Поддержка @${config.supportUsername}`);
    await bot.api.setChatMenuButton({
      menu_button: { type: 'web_app', text: 'Кабинет', web_app: { url: config.webAppUrl } },
    });
  }

  /** Сообщение юзеру с кнопкой кабинета (напоминания, подтверждение оплаты). */
  const notifier = {
    async send(userId: number, text: string) {
      await bot.api.sendMessage(userId, text, { reply_markup: cabinetKeyboard() });
    },
  };

  return { bot, setupProfile, notifier };
}
