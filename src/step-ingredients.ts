import { labelKey, type Step, type Version } from './model.ts';
import { scaledIngredient, servingScale } from './quantities.ts';

type Uses = NonNullable<Step['uses']>;
const words = (text: string) => ' ' + labelKey(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';

export function suggestedStepUses(version: Version): Uses[] {
  const steps = version.steps.map(step => words(step.text));
  const names = version.ingredients.map(item => words(item.name));
  const linked = new Set(version.steps.flatMap(step => (step.uses ?? []).map(use => use.ingredient)));
  const suggestions: Uses[] = steps.map(() => []);
  for (const [ingredient, name] of names.entries()) {
    if (!name.trim() || linked.has(ingredient) || names.indexOf(name) !== names.lastIndexOf(name)
      || /\b(?:divided|split|reserve)\b/i.test(version.ingredients[ingredient].note ?? '')) continue;
    const mentions = steps.flatMap((step, index) => step.includes(name) ? [index] : []);
    if (mentions.length !== 1) continue;
    const [index] = mentions;
    if (version.steps[index].uses !== undefined) continue;
    if (/\b(?:half|third|quarter|portion|some|remaining|rest|divided|reserve|split|to taste|a little|as needed)\b/.test(steps[index])
      || /\d\s*\/\s*\d|[¼½¾⅓⅔⅛⅜⅝⅞]|\d\s*(?:g|kg|ml|dl|tsp|tbsp|cups?|cloves?)\b/i.test(version.steps[index].text)) continue;
    if (names.some(other => other !== name && other.includes(name) && steps[index].includes(other))) continue;
    suggestions[index].push({ ingredient });
  }
  return suggestions;
}

export function stepAmounts(version: Version, uses: Uses, servings: number | null, metric: boolean) {
  const scale = servingScale(version, servings);
  return uses.flatMap(({ ingredient, fraction }) => {
    const item = version.ingredients[ingredient];
    return item ? [scaledIngredient(item, scale * (fraction ?? 1), metric)] : [];
  });
}
