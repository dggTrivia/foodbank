import { ingredientCategory } from './catalogue.ts';
import type { Entry } from './model.ts';

const departments = [
  ['Produce', ['Vegetables & herbs', 'Fruit']],
  ['Meat & seafood', ['Meat & poultry', 'Fish & seafood']],
  ['Dairy & eggs', ['Dairy & eggs']],
  ['Bread & baking', ['Baking & bread']],
  ['Pantry', ['Grains, pasta & beans', 'Tins, jars & pantry', 'Nuts & seeds']],
  ['Seasonings & condiments', ['Spices & seasonings', 'Oils, sauces & condiments']],
  ['Household & other', ['Household & groceries']],
] as const;
const aisles = new Map<string, string>(departments.flatMap(([aisle, categories]) => categories.map(category => [category, aisle])));

export function shoppingAisles(rows: Entry<'item'>[]) {
  const groups = new Map(departments.map(([name]) => [name as string, [] as Entry<'item'>[]]));
  for (const row of rows) {
    const aisle = aisles.get(ingredientCategory(row.data.name) ?? '') ?? 'Household & other';
    groups.get(aisle)!.push(row);
  }
  return [...groups].filter(([, items]) => items.length > 0);
}

export function shoppingText(title: string, rows: Entry<'item'>[]) {
  const groups = shoppingAisles(rows.filter(row => !row.data.checked));
  return [title, ...groups.map(([aisle, items]) => [aisle, ...items.map(({ data }) =>
    '- ' + [data.quantity, data.name].filter(Boolean).join(' '))].join('\n'))].join('\n\n');
}
