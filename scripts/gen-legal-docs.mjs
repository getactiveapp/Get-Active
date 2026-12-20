// Generates docs/legal/*.md from src/features/legal/content.ts (node --experimental-strip-types).
import { writeFileSync } from 'node:fs';
const { PRIVACY_POLICY, TERMS_OF_USE, REFUND_POLICY } =
  await import('../src/features/legal/content.ts');
for (const [file, doc] of [
  ['privacy-policy.md', PRIVACY_POLICY],
  ['terms-of-use.md', TERMS_OF_USE],
  ['refund-policy.md', REFUND_POLICY],
]) {
  const md = [
    '# ' + doc.title + ' (DRAFT)',
    '',
    '> ' +
      doc.status +
      ' Must be reviewed by Jalen and a lawyer before launch. Generated from src/features/legal/content.ts.',
    '',
    'Last updated: ' + doc.updated,
    '',
    ...doc.sections.flatMap((s) => [
      '## ' + s.heading,
      '',
      ...s.paragraphs.flatMap((p) => [p, '']),
    ]),
  ].join('\n');
  writeFileSync(new URL('../docs/legal/' + file, import.meta.url), md);
}
console.log('ok');
