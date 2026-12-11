import { stepLines } from './imports.ts';
import type { Step, Version } from './model.ts';
import { parseAmount, scaledIngredient } from './quantities.ts';
import { suggestedStepUses } from './step-ingredients.ts';
import { html, option } from './ui.ts';
import { stepId } from './cook-progress.ts';

type Use = NonNullable<Step['uses']>[number];
const control = (action: string, label: string) =>
  '<button type="button" class="button quiet" data-step-edit="' + action + '">' + label + '</button>';

export function stepEditor(version: Version) {
  const ingredientOptions = version.ingredients.map(item => {
    const { quantity } = scaledIngredient(item, 1, false);
    return [quantity, item.name, item.note].filter(Boolean).join(' · ');
  });
  const suggestions = suggestedStepUses(version);
  const link = (use?: Use) => '<div class="step-ingredient-editor"><label>Ingredient<select data-ingredient>'
    + option('', 'Choose an ingredient', String(use?.ingredient ?? ''))
    + ingredientOptions.map((name, index) => option(String(index), name, String(use?.ingredient ?? ''))).join('')
    + '</select></label><label>Share<input data-share value="' + html(use?.fraction)
    + '" placeholder="All"></label>' + control('remove-ingredient', 'Remove') + '</div>';
  const card = (step?: Step, index?: number) => {
    const links = step?.uses ?? suggestions[index ?? -1] ?? [];
    return '<details class="step-editor-card" data-original="' + html(index) + '"' + (!index ? ' open' : '') + '>'
      + '<summary><strong data-step-title></strong> <span data-step-preview></span></summary><div class="step-editor-fields">'
      + (step?.section ? '<small>' + html(step.section) + '</small>' : '')
      + '<label>Instruction<textarea data-instruction rows="3">' + html(step?.text) + '</textarea></label>'
      + '<div class="step-editor-links">' + links.map(link).join('') + '</div>'
      + (links.length && step?.uses === undefined ? '<small>Suggested from this instruction. Check the amounts before cooking.</small>' : '')
      + '<div class="row-actions">' + (ingredientOptions.length ? control('add-ingredient', 'Add ingredient') : '')
      + control('up', 'Move up') + control('down', 'Move down') + control('remove-step', 'Remove step') + '</div></div></details>';
  };

  const body = '<div class="step-editor"><p>Add ingredients to the step that uses them. Leave Share blank for the full amount, or enter a fraction like 1/2.</p>'
    + '<div class="step-editor-list">' + (version.steps.length ? version.steps.map(card).join('') : card()) + '</div>'
    + control('add-step', 'Add step') + '</div>';

  function bind(form: HTMLFormElement) {
    const host = form.querySelector('.step-editor')!;
    const list = host.querySelector('.step-editor-list')!;
    const cards = () => [...list.querySelectorAll<HTMLDetailsElement>('.step-editor-card')];
    function update() {
      const rows = cards();
      rows.forEach((row, index) => {
        row.querySelector('[data-step-title]')!.textContent = 'Step ' + (index + 1);
        row.querySelector('[data-step-preview]')!.textContent = row.querySelector<HTMLTextAreaElement>('[data-instruction]')!.value.trim();
        row.querySelector<HTMLButtonElement>('[data-step-edit=up]')!.disabled = index === 0;
        row.querySelector<HTMLButtonElement>('[data-step-edit=down]')!.disabled = index === rows.length - 1;
      });
      host.querySelector<HTMLButtonElement>('[data-step-edit=add-step]')!.disabled = rows.length >= 130;
    }
    update();
    host.addEventListener('input', event => {
      const field = event.target as HTMLElement;
      if (field.matches('[data-instruction]')) update();
      if (field.matches('[data-share], [data-ingredient]')) field.closest<HTMLElement>('.step-editor-card')!.dataset.linksChanged = 'true';
    });
    host.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-step-edit]');
      if (!button) return;
      const row = button.closest<HTMLDetailsElement>('.step-editor-card');
      switch (button.dataset.stepEdit) {
        case 'add-step': {
          list.insertAdjacentHTML('beforeend', card());
          list.lastElementChild?.querySelector('textarea')?.focus();
          break;
        }
        case 'up':
          if (row?.previousElementSibling) list.insertBefore(row, row.previousElementSibling);
          row?.querySelector('summary')?.focus();
          break;
        case 'down':
          if (row?.nextElementSibling) list.insertBefore(row.nextElementSibling, row);
          row?.querySelector('summary')?.focus();
          break;
        case 'remove-step': {
          const next = row?.nextElementSibling ?? row?.previousElementSibling;
          row?.remove();
          (next?.querySelector('summary') ?? host.querySelector<HTMLButtonElement>('[data-step-edit=add-step]'))?.focus();
          break;
        }
        case 'add-ingredient': {
          const links = row!.querySelector('.step-editor-links')!;
          links.insertAdjacentHTML('beforeend', link());
          row!.dataset.linksChanged = 'true';
          links.lastElementChild?.querySelector('select')?.focus();
          break;
        }
        case 'remove-ingredient':
          button.closest('.step-ingredient-editor')?.remove();
          row!.dataset.linksChanged = 'true';
          row!.querySelector<HTMLButtonElement>('[data-step-edit=add-ingredient]')?.focus();
          break;
      }
      update();
    });
  }

  function read(form: HTMLFormElement): Step[] {
    return [...form.querySelectorAll<HTMLDetailsElement>('.step-editor-card')].flatMap((row, index) => {
      const instruction = row.querySelector<HTMLTextAreaElement>('[data-instruction]')!.value.trim();
      const originalIndex = row.dataset.original ? Number(row.dataset.original) : -1;
      const original = version.steps[originalIndex];
      if (!instruction && !original && !row.querySelector('.step-ingredient-editor')) return [];
      if (!instruction) {
        row.open = true;
        row.querySelector('textarea')?.focus();
        throw new Error('Enter an instruction for step ' + (index + 1) + ', or remove the step.');
      }
      const uses: Use[] = [];
      for (const link of row.querySelectorAll('.step-ingredient-editor')) {
        const ingredient = link.querySelector<HTMLSelectElement>('[data-ingredient]')!.value;
        const share = link.querySelector<HTMLInputElement>('[data-share]')!.value.trim();
        const fraction = share ? parseAmount(share) : 1;
        if (!ingredient || fraction === null || fraction <= 0 || fraction > 1) {
          row.open = true;
          link.querySelector(ingredient ? 'input' : 'select')?.focus();
          throw new Error('Step ' + (index + 1) + ' needs an ingredient and a share between 0 and 1. Leave the share blank for all of it.');
        }
        if (row.dataset.linksChanged && uses.some(use => use.ingredient === Number(ingredient))) {
          row.open = true;
          throw new Error('Choose each ingredient only once in step ' + (index + 1) + '.');
        }
        uses.push({ ingredient: Number(ingredient), ...(fraction === 1 ? {} : { fraction }) });
      }
      const parsed = stepLines({ text: instruction })[0];
      const previousDuration = original && stepLines({ text: original.text })[0]?.minutes;
      return [{
        id: original ? stepId(original, originalIndex) : crypto.randomUUID(),
        text: instruction,
        section: original?.section,
        minutes: original?.text === instruction ? original.minutes : parsed?.minutes ?? (previousDuration ? undefined : original?.minutes),
        uses: row.dataset.linksChanged || original?.uses !== undefined ? uses : undefined,
      }];
    });
  }

  return { body, bind, read };
}
