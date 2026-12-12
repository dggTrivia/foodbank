import { shiftDate, type Version } from './model.ts';

type Timing = 'Make ahead' | 'Get ready' | 'During cooking';
type Reminder = { timing: Timing; text: string; reference: string };
const order: Timing[] = ['Make ahead', 'Get ready', 'During cooking'];
const soften = /\b(?:soften(?:ed)?|room[ -]temperature)\b/i;
const advance = /\b(?:overnight|(?:a|one|the|\d+) days? (?:ahead|before)|\d+\s*(?:hours?|hrs?))\b/i;
const earlyAction = /\b(?:marinat\w*|soak\w*|chill\w*|refrigerat\w*|rest\w*|proof\w*|ris[ei]\w*|ferment\w*|thaw\w*|defrost\w*|cool\w*|freez\w*)\b/i;
const prepareAhead = /\b(?:prepare|make|mix|assemble)\b[^.!?]{0,90}\b(?:overnight|the day before|in advance|ahead of time)\b/i;
const storage = /\b(?:leftovers?|keeps?|can be stored|store in|store the|will keep)\b/i;
const warmUp = /\b(?:soften|thaw|defrost|bring .{1,65} to room temperature|.{1,65} come to room temperature|leave .{1,65} at room temperature (?:for|before))\b/i;
const saveWater = /\b(?:reserve|save|set aside|scoop out|keep)\b.{0,100}\b(?:pasta water|noodle water|cooking water|water from (?:the )?(?:pasta|noodles)|water (?:the )?(?:pasta|noodles) cooked in)\b/i;

export function prepCheck(version: Version): Reminder[] {
  const reminders: Reminder[] = [];
  const seen = new Set<string>();
  function add(timing: Timing, text: string, reference: string) {
    const key = text.trim().toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    reminders.push({ timing, text, reference });
  }

  const softeningSteps: string[] = [];
  for (const [index, step] of version.steps.entries()) {
    const reference = 'Step ' + (index + 1);
    const lines = step.text.trim().split(/(?<=[.!?])\s+(?=\p{L})|\n+/u);
    for (const [line, text] of lines.entries()) {
      const prior = lines[line - 1];
      if ((earlyAction.test(text) && advance.test(text) || prepareAhead.test(text)) && !storage.test(text)) {
        add('Make ahead', text, reference);
      } else if (prior && earlyAction.test(prior) && !storage.test(prior)
        && /^(?:then )?(?:leave|let|allow)\b/i.test(text) && advance.test(text) && !storage.test(text)) {
        add('Make ahead', prior + ' ' + text, reference);
      } else if (warmUp.test(text) && !storage.test(text)) {
        add('Get ready', text, reference);
        softeningSteps.push(text.toLowerCase());
      }
      if (saveWater.test(text)) add('During cooking', text, reference);
    }
  }
  for (const item of version.ingredients) {
    const label = [item.name, item.note].filter(Boolean).join(', ');
    const name = item.name.toLowerCase().replace(soften, '').replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').trim();
    if (soften.test(label) && !softeningSteps.some(step => name && step.includes(name))) {
      add('Get ready', label, item.optional ? 'Optional ingredient' : 'Ingredient');
    }
  }
  return reminders.sort((a, b) => order.indexOf(a.timing) - order.indexOf(b.timing));
}

export function prepDay(text: string, cookDate: string) {
  if (!cookDate) return undefined;
  const days = text.match(/\b(\d{1,2}) days? (?:ahead|before)\b/i);
  if (days) return shiftDate(cookDate, -Number(days[1]));
  if (/\bovernight\b|\b(?:a|one|the) day (?:ahead|before)\b/i.test(text)) return shiftDate(cookDate, -1);
  return undefined;
}
