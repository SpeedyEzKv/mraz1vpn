import { request } from 'node:https';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadTemplate, personalize, legalDetails } from './legal-documents.mjs';

if (!process.argv.includes('--publish')) throw new Error('Use --publish to publish the prepared legal documents.');
// Resolve this public API through DoH without changing the computer DNS settings.
const dns = await fetch('https://cloudflare-dns.com/dns-query?name=api.telegra.ph&type=A', { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(15000) });
const ip = (await dns.json()).Answer?.find((answer) => answer.type === 1)?.data;
if (!ip) throw new Error('Cannot resolve Telegraph API');
async function api(method, fields) {
  const body = new URLSearchParams(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]));
  const result = await new Promise((resolve, reject) => {
    const req = request(`https://api.telegra.ph/${method}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body.toString()) }, lookup: (_host, _opts, callback) => callback(null, [{ address: ip, family: 4 }]) }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk.toString());
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid Telegraph response')); } });
    });
    req.setTimeout(20000, () => req.destroy(new Error('Telegraph timeout')));
    req.on('error', () => reject(new Error('Telegraph connection failed')));
    req.end(body.toString());
  });
  if (!result.ok) throw new Error(`Telegraph: ${result.error}`);
  return result.result;
}
const accountFile = new URL('../.local/telegraph-account.json', import.meta.url);
let account;
if (existsSync(accountFile)) account = JSON.parse(readFileSync(accountFile, 'utf8'));
else {
  const created = await api('createAccount', { short_name: 'Mraz1VPN', author_name: 'Mraz1VPN', author_url: 'https://t.me/mraz1vpn_bot' });
  account = { access_token: created.access_token };
  writeFileSync(accountFile, JSON.stringify(account), { mode: 0o600 });
}
const publishedFile = new URL('../legal/published.json', import.meta.url);
const published = existsSync(publishedFile) ? JSON.parse(readFileSync(publishedFile, 'utf8')) : {};
for (const kind of ['privacy','terms']) {
  const template = loadTemplate(kind);
  const fields = { access_token: account.access_token, title: `${template.title} Mraz1VPN`, author_name: 'Mraz1VPN', author_url: 'https://t.me/mraz1vpn_bot', content: personalize(kind, template.content), return_content: true };
  const page = published[kind]
    ? await api('editPage', { ...fields, path: published[kind].path })
    : await api('createPage', fields);
  published[kind] = { url: page.url, path: page.path, source: template.url, date: legalDetails.date };
  writeFileSync(publishedFile, JSON.stringify(published, null, 2) + '\n');
  console.log(`${kind}: ${page.url}`);
}
