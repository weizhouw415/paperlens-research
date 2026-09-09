import type { Section } from './types.ts';
// Small-document lexical retrieval keeps complete evidence paragraphs inside the context budget.
export function selectEvidence(
  question: string,
  sections: Section[],
  budget = 20_000,
): Section[] {
  let expanded = question.toLowerCase();
  const concepts: [RegExp, string][] = [
    [/方法|模型|架构|前置/, ' method approach model architecture background'],
    [/实验|结果|性能/, ' experiment result evaluation benchmark performance'],
    [/局限|不足|限制/, ' limitation discussion failure future'],
    [
      /贡献|创新|概括|问题/,
      ' contribution introduction abstract conclusion problem',
    ],
  ];
  for (const [pattern, words] of concepts)
    if (pattern.test(question)) expanded += words;
  const terms = [...new Set(expanded.match(/[a-z]{3,}/g) || [])];
  const ranked = sections
    .map((section, index) => {
      const text = `${section.heading} ${section.text}`.toLowerCase();
      return {
        section,
        index,
        score: terms.reduce((n, term) => n + (text.includes(term) ? 1 : 0), 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const selected: typeof ranked = [];
  let size = 0;
  for (const item of ranked) {
    if (size + item.section.text.length > budget) continue;
    selected.push(item);
    size += item.section.text.length;
  }
  return selected.sort((a, b) => a.index - b.index).map((item) => item.section);
}
