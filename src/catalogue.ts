import { catalogueGroups } from './catalogue-data.ts';
import { labelKey, type Ingredient, type Staple } from './model.ts';

export type CatalogueItem = { name: string; category: string; aliases: string[] };

export const catalogue: CatalogueItem[] = Object.entries(catalogueGroups).flatMap(([category, group]) =>
  group.split(';').map(entry => {
    const [name, ...aliases] = entry.trim().split('|');
    return { name, category, aliases };
  }));

const ingredientName = new Map(catalogue.flatMap(item =>
  [item.name, ...item.aliases].map(name => [labelKey(name), item.name] as const)));
const ingredientCategories = new Map(catalogue.map(item => [labelKey(item.name), item.category]));
const spellings = catalogue.map(item => ({
  item, words: [item.name, ...item.aliases].map(searchKey),
}));

function searchKey(name: string) {
  return labelKey(name).normalize('NFD').replace(/\p{M}/gu, '').replace(/ø/g, 'o')
    .replace(/[’']/g, '').replace(/[-‐‑]/g, ' ');
}

export function canonicalIngredient(name: string) {
  const key = labelKey(name);
  const prepared = key.replace(/^(?:(?:finely |roughly |thinly )?(?:chopped|diced|minced|sliced|grated|peeled) )+/, '')
    .replace(/, (?:finely |roughly |thinly )?(?:chopped|diced|minced|sliced|grated|peeled)$/, '');
  return ingredientName.get(key) ?? ingredientName.get(prepared) ?? name;
}

export function ingredientCategory(name: string) {
  return ingredientCategories.get(labelKey(canonicalIngredient(name)));
}

// One insertion, deletion, substitution or adjacent transposition.
function oneEdit(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) return false;
  if (left.length > right.length) return oneEdit(right, left);
  let i = 0;
  while (i < left.length && left[i] === right[i]) i++;
  if (left.length !== right.length) return left.slice(i) === right.slice(i + 1);
  if (left.slice(i + 1) === right.slice(i + 1)) return true;
  return left[i] === right[i + 1] && left[i + 1] === right[i] && left.slice(i + 2) === right.slice(i + 2);
}

export function suggestIngredients(query: string, saved: string[] = [], limit = 8) {
  const input = searchKey(query).trim();
  if (!input || input.length > 100) return [];
  const known = new Set(saved.map(name => labelKey(canonicalIngredient(name))));
  const custom = [...new Set(saved.filter(name => !ingredientName.has(labelKey(name))))]
    .map(name => ({ item: { name, category: 'Your kitchen', aliases: [] }, words: [searchKey(name)] }));
  const matches = [...spellings, ...custom].flatMap(({ item, words }) => {
    const score = Math.min(...words.map(word => {
      if (word === input) return 0;
      if (word.startsWith(input)) return 1;
      if (input.length >= 2 && word.split(' ').some(part => part.startsWith(input))) return 2;
      if (input.length >= 2 && word.includes(input)) return 3;
      if (input.length >= 4 && oneEdit(input, word)) return 4;
      if (input.length >= 5 && word.length > input.length && word[0] === input[0]
        && [-1, 0, 1].some(offset => oneEdit(input, word.slice(0, input.length + offset)))) return 5;
      return Infinity;
    }));
    return Number.isFinite(score) ? [{ ...item, score, saved: known.has(labelKey(item.name)), correction: score >= 4 }] : [];
  });
  return matches.sort((a, b) => a.score - b.score || Number(b.saved) - Number(a.saved)
    || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, limit);
}

export function stapleCoverage(ingredients: Ingredient[], staples: ReadonlyMap<string, Staple['status']>) {
  const required = new Set(ingredients.filter(item => !item.optional && item.amount !== 0)
    .map(item => labelKey(canonicalIngredient(item.name))).filter(Boolean));
  let stocked = 0;
  let low = 0;
  for (const item of required) {
    const status = staples.get(item);
    if (status === 'Medium' || status === 'Plenty') stocked++;
    if (status === 'Low') low++;
  }
  return { required: required.size, stocked, low, untracked: required.size - stocked - low };
}
