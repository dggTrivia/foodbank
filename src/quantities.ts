import { labelKey, type Ingredient, type Version } from './model.ts';

const fractions: Record<string, string> = { '¼': '1/4', '½': '1/2', '¾': '3/4', '⅓': '1/3', '⅔': '2/3', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const normalizeNumber = (value: string) => value.replace(/[¼½¾⅓⅔⅛⅜⅝⅞]/g, symbol => ' ' + fractions[symbol])
  .trim().replace(/^(\d+)\s+and\s+(?=\d+\/)/i, '$1 ').replace(/(\d),(?=\d)/g, '$1.');
const numberPattern = /^(?:(?:\d+\s+(?:and\s+)?)?\d+\/\d+|(?:\d+\s*)?[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:[.,]\d+)?|\.\d+)(?=\s|$|[a-z])/i;

export function parseAmount(value: string): number | null {
  const normalized = normalizeNumber(value);
  if (!/^(?:\d+\s+)?\d+\/\d+$|^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const parts = normalized.split(/\s+/);
  const [numerator, denominator] = parts.at(-1)!.split('/').map(Number);
  const result = (parts.length > 1 ? Number(parts[0]) : 0) + (denominator === undefined ? numerator : numerator / denominator);
  return Number.isFinite(result) ? result : null;
}

const units = {
  g: ['mass', 1, 'gram grams'], kg: ['mass', 1000, 'kilogram kilograms'], oz: ['mass', 28.349523125, 'ounce ounces'],
  lb: ['mass', 453.59237, 'lbs pound pounds'], ml: ['volume', 1, 'milliliter milliliters millilitre millilitres'],
  dl: ['volume', 100, 'deciliter deciliters'], l: ['volume', 1000, 'liter liters litre litres'],
  tsp: ['volume', 4.92892159, 'teaspoon teaspoons tsps ts'], tbsp: ['volume', 14.7867648, 'tablespoon tablespoons tbsps ss'],
  cup: ['volume', 236.5882365, 'cups'], 'fl oz': ['volume', 29.57352956, 'fluid ounce|fluid ounces'],
  clove: ['clove', 1, 'cloves'], can: ['can', 1, 'cans'], bunch: ['bunch', 1, 'bunches'],
  handful: ['handful', 1, 'handfuls'], stick: ['stick', 1, 'sticks'],
  piece: ['count', 1, 'pieces each stk'], pinch: ['pinch', 1, 'pinches'], slice: ['slice', 1, 'slices'],
} as const;

const aliases = new Map(Object.entries(units).flatMap(([unit, [, , synonyms]]) =>
  [unit, ...(synonyms.includes('|') ? synonyms.split('|') : synonyms.split(' '))].map(name => [name, unit] as const)
));
const keys = [...aliases.keys()].sort((a, b) => b.length - a.length);
const unitPattern = new RegExp('^(?:' + keys.map(key => key.split(' ').map(word => word + '\\.?').join('\\s+')).join('|') + ')(?=\\s|$|/)', 'i');
const unitAlias = (value: string) => aliases.get(labelKey(value).replace(/\./g, ''));
const keptUnits = new Set(['tsp', 'tbsp', 'g', 'kg', 'ml', 'dl', 'l']);
const foodAliases: Record<string, string> = { 'onions': 'onion', 'eggs': 'egg', 'carrots': 'carrot', 'lemons': 'lemon', 'limes': 'lime', 'potatoes': 'potato', 'spring onions': 'scallion', 'scallions': 'scallion', 'spring onion': 'scallion', 'garlic cloves': 'garlic', 'chickpea': 'chickpeas' };

export function foodKey(name: string) {
  const plain = labelKey(name);
  return Object.hasOwn(foodAliases, plain) ? foodAliases[plain] : plain;
}

export function displayName(name: string) {
  const value = foodKey(name);
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function parseIngredient(input: string): Ingredient {
  const raw = input.trim();
  if (raw.includes('|')) {
    const fields = raw.split('|').map(s => s.trim());
    const [qty, unit, name, note] = fields;
    if (fields.length >= 3 && name && (!qty || parseAmount(qty) !== null)) {
      return { name, amount: parseAmount(qty), unit: unitAlias(unit) ?? unit, note, optional: fields[4] === 'optional' };
    }
  }
  const match = raw.match(numberPattern);
  if (!match) return { name: raw.replace(/\s*\(optional\)$/i, ''), amount: null, unit: '', optional: /\boptional\b/i.test(raw), raw };
  let tail = raw.slice(match[0].length).trim();
  if (/^(?:[-–—]|to\s|\d)/i.test(tail)) return { name: raw, amount: null, unit: '', raw };
  const found = tail.match(unitPattern)?.[0];
  const unit = found ? unitAlias(found)! : '';
  if (found) tail = tail.slice(found.length).replace(/^\s*(?:of\s+)?/i, '');
  if (keptUnits.has(unit) && tail.startsWith('/')) {
    const alternate = tail.slice(1).trimStart();
    const alternateAmount = alternate.match(numberPattern)?.[0];
    if (alternateAmount) {
      const alternateTail = alternate.slice(alternateAmount.length).trimStart();
      const alternateUnit = alternateTail.match(unitPattern)?.[0];
      if (alternateUnit && alternateTail.slice(alternateUnit.length).trim()) tail = alternateTail.slice(alternateUnit.length).trim();
    }
  }
  if (!tail) return { name: raw, amount: null, unit: '', raw };
  const [name, ...notes] = tail.split(/,\s+/);
  const trimmed = name.replace(/\s*\(optional\)$/i, '').trim();
  return { name: trimmed, amount: parseAmount(match[0]), unit, note: notes.join(', '), optional: /\boptional\b/i.test(tail), raw };
}

export function ingredientsEditor(items: Ingredient[]) {
  return items.map(item => item.raw || [item.amount ?? '', item.unit, item.name, item.note ?? '', item.optional ? 'optional' : ''].join(' | ')).join('\n');
}

// Ingredient-dependent cup weights. Unknown ingredients retain a volume measurement.
const gramsPerCup: Record<string, number> = {
  'all-purpose flour': 120, 'granulated sugar': 198, 'unsalted butter': 227, 'butter': 227,
};

export type Measure = { amount: number; unit: string; family: string; approximate?: boolean };

export function metric(amount: number, unit: string, name: string, useDensity = true): Measure {
  const canonical = unitAlias(unit) ?? labelKey(unit);
  if (!Object.hasOwn(units, canonical)) return { amount, unit: canonical, family: canonical || 'count' };
  const data = units[canonical as keyof typeof units];
  const [family, factor] = data;
  const food = foodKey(name);
  const weight = useDensity && canonical === 'cup' && Object.hasOwn(gramsPerCup, food) ? gramsPerCup[food] : undefined;
  if (weight) return { amount: amount * weight, unit: 'g', family: 'mass', approximate: true };
  return { amount: amount * factor, unit: family === 'mass' ? 'g' : family === 'volume' ? 'ml' : canonical, family };
}

const formatNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const packagePlurals: Record<string, string> = {
  clove: 'cloves', can: 'cans', bunch: 'bunches', piece: 'pieces', pinch: 'pinches', slice: 'slices', handful: 'handfuls', stick: 'sticks',
};
export function showAmount(amount: number, unit = '', approximate = false) {
  const rounded = (unit === 'ml' || unit === 'g') && amount >= 10 ? Math.round(amount * 10) / 10 : amount;
  const label = amount === 1 ? unit : packagePlurals[unit] ?? unit;
  return (approximate ? '≈ ' : '') + formatNumber.format(rounded) + (unit ? ' ' + label : '');
}

export function scaledIngredient(item: Ingredient, scale: number, inMetric: boolean) {
  if (item.amount === null) return { ...item, quantity: '' };
  const value = item.amount * scale;
  const unit = unitAlias(item.unit) ?? item.unit;
  const converted = inMetric && !keptUnits.has(unit)
    ? metric(value, unit, item.name)
    : { amount: value, unit: inMetric ? unit : item.unit, approximate: false };
  return { ...item, quantity: showAmount(converted.amount, converted.unit, converted.approximate) };
}

export function servingScale(version: Version, servings: number | null) {
  return version.servings && servings && servings > 0 ? servings / version.servings : 1;
}

export type Need = {
  key: string; name: string; measure: Measure | null; sources: string[];
  uses: { source: string; amount: number | null }[];
};

export function combineNeeds(selections: { source: string; version: Version; scale: number }[]): Need[] {
  const rows = new Map<string, Need>();
  for (const { version, source, scale } of selections) {
    for (const item of version.ingredients) {
      if (item.optional) continue;
      const measure = item.amount === null ? null : metric(item.amount * scale, item.unit, item.name);
      const key = foodKey(item.name) + '|' + (measure?.family ?? 'unmeasured');
      const row = rows.get(key);
      if (!row) {
        rows.set(key, { key, name: displayName(item.name), measure, sources: [source], uses: [{ source, amount: measure?.amount ?? null }] });
        continue;
      }
      if (row.measure && measure) {
        row.measure.amount += measure.amount;
        row.measure.approximate ||= measure.approximate;
      }
      if (!row.sources.includes(source)) row.sources.push(source);
      row.uses.push({ source, amount: measure?.amount ?? null });
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function limitingScale(needs: Need[], available: Record<string, number>) {
  return needs.reduce<{ scale: number; ingredient: string } | null>((limit, row) => {
    const have = available[row.key];
    if (!row.measure?.amount || !Number.isFinite(have) || have < 0) return limit;
    const scale = have / row.measure.amount;
    return !limit || scale < limit.scale ? { scale, ingredient: row.name } : limit;
  }, null);
}
