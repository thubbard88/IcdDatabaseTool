import { describe, expect, it } from 'vitest';
import { pick } from '../src/extension/picker';
import { boxes } from './vscodeStub';

const answers = (text: string) => ({ rows: ['Beta', 'Alpha'].filter((x) => x.toLowerCase().includes(text)).map((x) => ({ label: x, icon: 'mail', value: x })), note: '2 of 9 shown', none: 'Try an ID.' });
const open = () => { const chosen = pick('Find', 'Name', answers); return { chosen, box: boxes[boxes.length - 1] }; };

describe('the picker', () => {
  it('has the editor neither hide nor reorder what it is given', async () => {
    const { chosen, box } = open();
    expect(box.items.map((i) => i.label)).toEqual(['Beta', 'Alpha']);
    expect(box.items.every((i) => i.alwaysShow)).toBe(true);
    expect(box.sortByLabel).toBe(false);
    expect(box.title).toBe('Find · 2 of 9 shown');
    box.type('alp');
    box.accept();
    expect(await chosen).toBe('Alpha');
    expect(box.disposed).toBe(true);
  });

  it('gives nothing when it is dismissed', async () => {
    const { chosen, box } = open();
    box.hide();
    expect(await chosen).toBeUndefined();
    expect(box.disposed).toBe(true);
  });

  it('says when nothing matches, and Enter then clears the box and stays open', async () => {
    const { chosen, box } = open();
    box.type('zzz');
    expect(box.items).toEqual([expect.objectContaining({ label: 'Nothing matches "zzz"', detail: 'Try an ID. Press Enter to clear the box.', alwaysShow: true })]);
    box.accept();
    expect([box.value, box.items.length, box.shown]).toEqual(['', 2, true]);
    box.accept();
    expect(await chosen).toBe('Beta');
  });
});
