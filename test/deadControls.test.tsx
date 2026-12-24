import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { SCREENS } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';

/** Buttons known to do nothing, and the issue that gives each its action. Take one out when that is merged. */
const EXCEPTIONS: Record<string, string> = {
  'Add analog signal': '#31',
  'New signal': '#40, on work/new-signal',
};

/** What React was given for an element. Its handlers are not on the element itself, so there is no other way to see them. */
function propsOf(el: Element): Record<string, unknown> {
  const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
  if (!key) throw new Error('React no longer keeps props on its elements as __reactProps$. Update this test.');
  return (el as unknown as Record<string, Record<string, unknown>>)[key];
}

const named = (el: Element) => el.getAttribute('aria-label') ?? el.textContent!.trim();

/** Controls that look usable and are not. */
function dead(root: Element): string[] {
  const buttons = [...root.querySelectorAll<HTMLButtonElement>('button, [role="button"]')].filter((el) => {
    // A click also reaches what the button is in, such as a table row that can be chosen as a whole.
    for (let at: Element | null = el; at && at !== root; at = at.parentElement) if (propsOf(at).onClick) return false;
    if (el.type === 'submit' && el.form && propsOf(el.form).onSubmit) return false;
    return !(el.disabled && (el.title || el.getAttribute('aria-describedby')));
  });
  const inputs = [...root.querySelectorAll<HTMLInputElement>('input, select, textarea')].filter((el) => !propsOf(el).onChange && !el.readOnly && !el.disabled);
  return [...buttons.map(named).filter((x) => !(x in EXCEPTIONS)), ...inputs.map((el) => `${el.tagName.toLowerCase()} ${el.labels?.[0]?.textContent ?? named(el)}`)];
}

describe('every control has an action', () => {
  it.each(SCREENS)('on $label, also in the forms it opens', ({ id }) => {
    window.location.hash = `#/${id}`;
    const { container } = render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    expect(dead(container)).toEqual([]);
    const closed = () => [...container.querySelectorAll<HTMLElement>('button[aria-expanded="false"]')];
    for (const name of closed().map(named)) {
      const button = closed().find((x) => named(x) === name);
      if (button) fireEvent.click(button);
      expect(dead(container), `after ${name}`).toEqual([]);
    }
  });

  it('finds a button, or a box, that does nothing', () => {
    const { container } = render(
      <>
        <button type="button">Dead</button>
        <button type="submit">Submit without a form</button>
        <button type="button" disabled>No reason</button>
        <label>Search<input type="search" /></label>
        <button type="button" disabled title="Nothing to undo">Reason</button>
        <button type="button" onClick={() => {}}>Live</button>
        <form onSubmit={() => {}}><button type="submit">Create</button></form>
      </>,
    );
    expect(dead(container)).toEqual(['Dead', 'Submit without a form', 'No reason', 'input Search']);
  });
});
