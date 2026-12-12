import { canonicalIngredient } from './catalogue.ts';
import type { Ingredient, Staple } from './model.ts';
import { foodKey } from './quantities.ts';

export function cookMatch(ingredients: Ingredient[], staples: ReadonlyMap<string, Staple['status']>, extras: ReadonlySet<string>) {
  const required = new Map<string, string>();
  for (const item of ingredients) {
    const key = foodKey(item.name);
    if (!item.optional && item.amount !== 0 && key && !required.has(key)) required.set(key, canonicalIngredient(item.name));
  }
  const checks = [...required].flatMap(([key, name]) => {
    const stock = staples.get(key);
    if (key === 'water' || extras.has(key) || stock === 'Medium' || stock === 'Plenty') return [];
    return [{ key, name, low: stock === 'Low' }];
  });
  return { required: required.size, checks };
}

export function cookMatchSuggestions(matches: ReturnType<typeof cookMatch>[], limit = 5) {
  const candidates = new Map<string, { name: string; unlocks: number; couldUse: number }>();
  for (const { checks } of matches) {
    for (const { key, name } of checks) {
      const item = candidates.get(key) ?? { name, unlocks: 0, couldUse: 0 };
      if (checks.length <= 3) item.unlocks++;
      item.couldUse++;
      candidates.set(key, item);
    }
  }
  return [...candidates.values()].sort((a, b) =>
    b.unlocks - a.unlocks || b.couldUse - a.couldUse || a.name.localeCompare(b.name)).slice(0, limit);
}
