import { blankVersion, safeLink, sourceKey, tagsFrom, youtubeLink, type Recipe, type Step } from './model.ts';
import { parseAmount, parseIngredient } from './quantities.ts';

type DataObject = Record<string, unknown>;
const object = (value: unknown): DataObject => value && typeof value === 'object' && !Array.isArray(value) ? value as DataObject : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : value == null ? [] : [value];

function clean(value: unknown) {
  if (typeof value !== 'string') return '';
  const entities: Record<string, string> = {
    amp: '&', quot: '"', apos: "'", nbsp: ' ', lt: '<', gt: '>', ndash: '–', mdash: '—',
    frac14: '¼', frac12: '½', frac34: '¾', deg: '°', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  };
  return value.replace(/<\/?[a-z][^>]*>/gi, '').replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]*);/gi, (entity, code: string) => {
    if (!code.startsWith('#')) return Object.hasOwn(entities, code) ? entities[code] : entity;
    const digit = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
    return digit > 0 && digit <= 0x10ffff ? String.fromCodePoint(digit) : entity;
  }).trim();
}

export function parseMinutes(input: unknown): number | null {
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) return input;
  const value = clean(input);
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  const iso = value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (iso) return Number(iso[1] || 0) * 1440 + Number(iso[2] || 0) * 60 + Number(iso[3] || 0) + Number(iso[4] || 0) / 60;
  return null;
}

function stepMinutes(text: string) {
  const matches = [...text.matchAll(/\b(\d+)(?:\s*(?:[-–]|to)\s*\d+)?\s*(minutes?|mins?)\b/gi)];
  return matches.length === 1 ? Number(matches[0][1]) : undefined;
}

export function stepLines(input: unknown): Step[] {
  return readSteps(input).slice(0, 130);
}

function readSteps(input: unknown, section?: string): Step[] {
  const siblings = list(input);
  const positions = siblings.map(value => {
    const position = String(object(value).position ?? '');
    const number = Number(position);
    return /^\d+$/.test(position) && Number.isSafeInteger(number) ? number : NaN;
  });
  const ordered = positions.every(Number.isFinite) && new Set(positions).size === siblings.length
    ? siblings.map((value, index) => ({ value, position: positions[index] })).sort((a, b) => a.position - b.position).map(row => row.value)
    : siblings;
  return ordered.flatMap(value => {
    const row = object(value);
    if (row.itemListElement) {
      const heading = clean(row.name ?? row.section);
      return readSteps(row.itemListElement, [section, heading].filter(Boolean).join(' › ') || undefined);
    }
    if (row.item) return readSteps(row.item, section);
    const text = row.text ?? row.name;
    const lines = typeof value === 'string' ? value.split(/\r?\n|<br\s*\/?>|<\/li\s*>/i)
      : [typeof text === 'string' ? text.replace(/\r?\n|<br\s*\/?>/gi, ' ') : ''];
    return lines.map(clean).filter(Boolean).map(line => {
      const formatted = line.replace(/^\s*(?:step\s+)?\d+[.)]\s+/i, '');
      const uses = list(row.uses).map(object).flatMap(use =>
        typeof use.ingredient === 'number' && Number.isInteger(use.ingredient) && use.ingredient >= 0 &&
        (use.fraction === undefined || typeof use.fraction === 'number' && use.fraction > 0 && use.fraction <= 1)
          ? [{ ingredient: use.ingredient, fraction: use.fraction as number | undefined }] : []);
      const label = clean(row.section) || section;
      return { text: formatted, ...(label ? { section: label } : {}), minutes: parseMinutes(row.minutes) ?? stepMinutes(formatted), ...(uses.length ? { uses } : {}) };
    });
  });
}

function ingredientFrom(input: unknown) {
  if (typeof input === 'string') return parseIngredient(clean(input));
  const row = object(input);
  const name = clean(row.name);
  if (!name) return null;
  const amount = parseAmount(String(row.amount ?? ''));
  return { name, amount, unit: clean(row.unit), note: clean(row.note), optional: row.optional === true, raw: clean(row.raw) || undefined };
}

export function makeRecipe(input: unknown, fallbackSource = ''): Recipe {
  const row = object(input);
  const title = clean(row.title ?? row.name).slice(0, 180);
  if (!title) throw new Error('Each recipe needs a title.');
  const source = safeLink(clean(row.source ?? row.url)) || safeLink(fallbackSource);
  const version = blankVersion();
  for (const value of list(row.servings ?? row.recipeYield)) {
    const servings = String(value).match(/^\s*(\d+(?:[.,]\d+)?)(?:\s*(?:servings?|people|portions?|porsjon(?:er)?|person(?:er)?)(?:\s*\([^)]*\))?)?\s*$/i);
    const amount = servings && parseAmount(servings[1]);
    if (amount) {
      version.servings = amount;
      break;
    }
  }
  version.prep = parseMinutes(row.prep ?? row.prepTime);
  version.cook = parseMinutes(row.cook ?? row.cookTime);
  version.total = parseMinutes(row.total ?? row.totalTime);
  const ingredientIndexes = new Map<number, number>();
  for (const [index, value] of list(row.ingredients ?? row.recipeIngredient).entries()) {
    const item = ingredientFrom(value);
    if (!item?.name) continue;
    ingredientIndexes.set(index, version.ingredients.length);
    version.ingredients.push(item);
    if (version.ingredients.length === 180) break;
  }
  version.steps = stepLines(row.steps ?? row.recipeInstructions).map(step => {
    if (!step.uses) return step;
    const uses = step.uses.flatMap(use => {
      const ingredient = ingredientIndexes.get(use.ingredient);
      return ingredient === undefined ? [] : [{ ...use, ingredient }];
    });
    return { ...step, uses: uses.length ? uses : undefined };
  });
  const tags = [row.tags, row.keywords, row.recipeCategory, row.recipeCuisine]
    .flatMap(list).flatMap(item => typeof item === 'string' ? item.split(/[,\n]/) : []);
  const picture = list(row.image).map(value => clean(typeof value === 'string' ? value : object(value).url))
    .map(safeLink).find(url => url.startsWith('https://'));
  const video = list(row.video).flatMap(value => typeof value === 'string' ? [value] : [object(value).embedUrl, object(value).contentUrl, object(value).url])
    .map(value => youtubeLink(clean(value))).find(Boolean);
  return { title, source, sourceKey: sourceKey(source), tags: tagsFrom(tags), image: picture, video, favorite: false, shortlist: false, preferred: version.id, versions: [version], history: [] };
}

export function parseBatch(text: string) {
  if (text.length > 800_000) throw new Error('This batch is too large. Split it into smaller batches.');
  const parsed: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  const input = object(parsed).recipes ?? parsed;
  const values = list(input);
  if (!values.length || values.length > 32) throw new Error('Import between 1 and 32 recipes per batch.');
  return values.map(value => makeRecipe(value));
}
