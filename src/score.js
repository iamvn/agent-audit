import { CATEGORIES, IMPACT } from './constants.js';

const POINTS = { pass: 1, warn: 0.5, fail: 0 };
const EFFORT_RANK = { low: 0, medium: 1, high: 2 };

/** Weighted 0–100 score per category and overall, plus the top fixes to sell. */
export function score(checks) {
  const categories = CATEGORIES.map((c) => {
    const scored = checks.filter((x) => x.category === c.id && x.status in POINTS);
    const weight = scored.reduce((a, x) => a + IMPACT[x.impact], 0);
    const got = scored.reduce((a, x) => a + IMPACT[x.impact] * POINTS[x.status], 0);
    return {
      ...c,
      score: weight ? Math.round((got / weight) * 100) : null,
      passed: scored.filter((x) => x.status === 'pass').length,
      total: scored.length,
      manual: checks.filter((x) => x.category === c.id && x.status === 'manual').length,
    };
  });

  const all = checks.filter((x) => x.status in POINTS);
  const w = all.reduce((a, x) => a + IMPACT[x.impact], 0);
  const overall = w ? Math.round((all.reduce((a, x) => a + IMPACT[x.impact] * POINTS[x.status], 0) / w) * 100) : null;

  // Biggest gain first: impact × how far from passing, cheap fixes break ties.
  const topFixes = checks
    .filter((x) => x.status === 'fail' || x.status === 'warn')
    .map((x) => ({ ...x, gain: IMPACT[x.impact] * (1 - POINTS[x.status]) }))
    .sort((a, b) => b.gain - a.gain || EFFORT_RANK[a.effort] - EFFORT_RANK[b.effort])
    .slice(0, 5)
    .map(({ id, title, status, impact, effort, summary, fix }) => ({ id, title, status, impact, effort, summary, fix }));

  return { overall, grade: grade(overall), categories, topFixes };
}

function grade(s) {
  if (s == null) return '–';
  if (s >= 85) return 'Agent-ready';
  if (s >= 65) return 'Mostly ready';
  if (s >= 40) return 'Needs work';
  return 'Hard for agents';
}
