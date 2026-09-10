import type { Paper } from './types.ts';

export type RecommendedTopic = {
  name: string;
  query: string;
  count: number;
  example: string;
  color: string;
};
export type TopicRecommendations = {
  topics: RecommendedTopic[];
  fetchedAt: string;
  sampleSize: number;
};

const stop = new Set(
  'a an the and or for of in on to with by from via towards toward through using based is are as at into beyond can we our new novel approach framework method study analysis learning model models large language'.split(
    ' ',
  ),
);
const colors = ['#5d6bdd', '#258e86', '#c7833b', '#9c6eb9'];

export function recommendTopics(papers: Paper[]): RecommendedTopic[] {
  const candidates = new Map<string, { ids: Set<string>; example: string }>();
  for (const paper of papers) {
    const words = paper.title.toLowerCase().match(/[a-z][a-z0-9-]*/g) || [];
    for (let size = 2; size <= 3; size++) {
      for (let i = 0; i <= words.length - size; i++) {
        const terms = words.slice(i, i + size);
        // Permit technical terms such as "language models", but exclude
        // generic boundaries and phrases made entirely of generic words.
        if (
          terms.some((word) => word.length < 3) ||
          terms.every((word) => stop.has(word))
        )
          continue;
        if (
          terms.some((word) =>
            [
              'and',
              'for',
              'the',
              'with',
              'from',
              'via',
              'using',
              'based',
              'towards',
            ].includes(word),
          )
        )
          continue;
        const phrase = terms.join(' ');
        const entry = candidates.get(phrase) || {
          ids: new Set<string>(),
          example: paper.title,
        };
        entry.ids.add(paper.id);
        candidates.set(phrase, entry);
      }
    }
  }
  const ranked = [...candidates]
    .filter(([, item]) => item.ids.size >= 2)
    .sort(
      (a, b) =>
        b[1].ids.size - a[1].ids.size ||
        b[0].length - a[0].length ||
        a[0].localeCompare(b[0]),
    );
  const selected: RecommendedTopic[] = [];
  for (const [phrase, item] of ranked) {
    if (
      selected.some(
        (topic) => topic.query.includes(phrase) || phrase.includes(topic.query),
      )
    )
      continue;
    selected.push({
      name: phrase,
      query: phrase,
      count: item.ids.size,
      example: item.example,
      color: colors[selected.length],
    });
    if (selected.length === 4) break;
  }
  return selected;
}
