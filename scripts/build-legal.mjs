import { mkdirSync, writeFileSync } from 'node:fs';
import { loadTemplate, personalize, renderDocument } from './legal-documents.mjs';

mkdirSync(new URL('../legal/documents/', import.meta.url), { recursive: true });
mkdirSync(new URL('../web/public/legal/', import.meta.url), { recursive: true });
for (const kind of ['privacy','terms']) {
  const template = loadTemplate(kind);
  const content = personalize(kind, template.content);
  writeFileSync(new URL(`../legal/documents/${kind}.json`, import.meta.url), JSON.stringify({ title: template.title, source: template.url, content }, null, 2) + '\n');
  writeFileSync(new URL(`../web/public/legal/${kind}.html`, import.meta.url), renderDocument(template.title, content));
  console.log(`${kind}: exact template personalized; local HTML generated.`);
}
