import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadTemplate, nodeText, personalize, serviceDescription, renderNode } from './legal-documents.mjs';

for (const kind of ['privacy','terms']) {
  test(`${kind}: preserves the bank template outside permitted fields`, () => {
    const source = loadTemplate(kind).content;
    const result = personalize(kind, source);
    source.forEach((node, index) => {
      const original = nodeText(node);
      const allowed = original.includes('Укажите актуальную дату') || original.includes('ваш сайт/ тг бот') || (kind === 'terms' && /^(2\.1\.|10\.1\.)/.test(original));
      if (!allowed) assert.deepEqual(result[index], node, `Unapproved change at paragraph ${index}`);
    });
    const text = result.map(nodeText).join('\n');
    assert.ok(text.includes('22.11.2026') && text.includes('Mraz1VPN') && text.includes('@Durovasdas'));
    assert.ok(!text.includes('ваш сайт/ тг бот') && !text.includes('Укажите актуальную дату'));
    if (kind === 'terms') assert.ok(text.includes(serviceDescription));
    assert.ok(result.map(renderNode).join('').includes('https://t.me/Durovasdas'));
  });
}
