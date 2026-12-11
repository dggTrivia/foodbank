import type { ShoppingItem } from './model.ts';
import { foodKey, metric, parseIngredient, showAmount } from './quantities.ts';

function itemMeasure(item: ShoppingItem) {
  if (item.measure !== undefined) return item.measure;
  if (!item.quantity.trim()) return null;
  // Old lists have display strings only. Keep custom or ambiguous quantities separate.
  const label = item.quantity.replace(/^≈\s*/, '').trim();
  if (/^\d+[,.]\d{3}(?:\D|$)/.test(label)) return undefined;
  const parsed = parseIngredient(label + ' ' + item.name);
  if (parsed.amount === null || foodKey(parsed.name) !== foodKey(item.name)) return undefined;
  const measure = metric(parsed.amount, parsed.unit, item.name, false);
  return { ...measure, approximate: item.quantity.startsWith('≈') };
}

export function mergeGrocery(existing: ShoppingItem, addition: ShoppingItem): ShoppingItem | undefined {
  if (existing.checked || existing.shopId !== addition.shopId || foodKey(existing.name) !== foodKey(addition.name)) return;
  const left = itemMeasure(existing);
  const right = itemMeasure(addition);
  if (left === undefined || right === undefined || left?.family !== right?.family) return;
  const measure = left && right ? { ...left, amount: left.amount + right.amount, approximate: left.approximate || right.approximate } : null;
  return { ...existing, measure, quantity: measure ? showAmount(measure.amount, measure.unit, measure.approximate) : '',
    sources: [...new Set([...existing.sources, ...addition.sources])],
    shoppingBatches: [...new Set([...(existing.shoppingBatches ?? []), ...(addition.shoppingBatches ?? [])])] };
}
