import { readFileSync } from 'node:fs';

export const legalDetails = {
  project: 'Mraz1VPN (@mraz1vpn_bot)',
  date: '22.11.2026',
  support: '@Durovasdas',
  supportUrl: 'https://t.me/Durovasdas',
};

export const serviceDescription = '2.1. Сервис Mraz1VPN предоставляет доступ по подписке к VPN-сервису для защищённого подключения к сети. После оплаты выбранного тарифа Пользователь получает персональную ссылку подключения, инструкции по настройке в Telegram-боте @mraz1vpn_bot и Mini App, а также доступ к сервису на срок 30, 90, 180 или 365 дней в зависимости от оплаченного тарифа с возможностью использования на трёх устройствах одновременно.';

export function nodeText(node) {
  return typeof node === 'string' ? node : (node.children ?? []).map(nodeText).join('');
}

export function loadTemplate(kind) {
  const source = JSON.parse(readFileSync(new URL(`../legal/templates/${kind}.json`, import.meta.url), 'utf8'));
  if (!source.ok || !Array.isArray(source.result?.content)) throw new Error(`Invalid ${kind} template`);
  return source.result;
}

export function personalize(kind, content) {
  const visit = (node) => {
    if (typeof node === 'string') return node.replaceAll('Укажите актуальную дату', legalDetails.date).replaceAll('ваш сайт/ тг бот', legalDetails.project + ' ');
    const text = nodeText(node);
    if (kind === 'terms' && node.tag === 'p' && text.startsWith('2.1.')) return { ...node, children: [serviceDescription] };
    if (kind === 'terms' && node.tag === 'p' && text.startsWith('10.1.')) return { ...node, children: ['10.1. По всем вопросам Пользователь может обратиться в службу поддержки в Telegram: ', { tag: 'a', attrs: { href: legalDetails.supportUrl }, children: [legalDetails.support] }, '.'] };
    return { ...node, ...(node.children ? { children: node.children.map(visit) } : {}) };
  };
  const result = content.map(visit);
  if (kind === 'privacy') result.push({ tag: 'p', children: ['Контакты поддержки Mraz1VPN: ', { tag: 'a', attrs: { href: legalDetails.supportUrl }, children: [legalDetails.support] }, '.'] });
  return result;
}

const escape = (text) => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export function renderNode(node) {
  if (typeof node === 'string') return escape(node);
  if (!['p','em','u','strong','b','i','blockquote','h3','h4','ul','ol','li','br','hr','a'].includes(node.tag)) throw new Error(`Unsupported legal markup: ${node.tag}`);
  let attrs = '';
  if (node.tag === 'a') {
    const href = new URL(node.attrs?.href);
    if (!['https:', 'mailto:'].includes(href.protocol)) throw new Error('Unsafe document link');
    attrs = ` href="${escape(href.href)}" rel="noopener noreferrer"`;
  }
  if (['br','hr'].includes(node.tag)) return `<${node.tag}>`;
  return `<${node.tag}${attrs}>${(node.children ?? []).map(renderNode).join('')}</${node.tag}>`;
}

export function renderDocument(title, content) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} — Mraz1VPN</title><style>body{max-width:800px;margin:40px auto;padding:0 20px;font:17px/1.65 system-ui,sans-serif;color:#171717}a{color:#234d91}h1{font-size:30px;line-height:1.2}blockquote{margin-left:0;color:#555}p{overflow-wrap:anywhere}</style></head><body><main><h1>${escape(title)}</h1>${content.map(renderNode).join('\n')}</main></body></html>\n`;
}
