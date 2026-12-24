import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fromFiles, toFiles } from '../src/storage/jsonFiles';
import { named } from '../src/storage/names';
import { Shell } from '../src/webview/App';
import { RichText } from '../src/webview/components/RichText';
import { parseRichText, plainText } from '../src/webview/lib/richText';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider, useProject } from '../src/webview/model/store';

describe('parseRichText', () => {
  it('splits paragraphs, inline maths and equations', () => {
    expect(parseRichText('Speed from $q_c$ and $p_0$.\n\n$$V = a_0 \\sqrt{x}$$\n\nValid for $M < 1$.')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Speed from ' }, { kind: 'math', tex: 'q_c' }, { kind: 'text', text: ' and ' }, { kind: 'math', tex: 'p_0' }, { kind: 'text', text: '.' }] },
      { kind: 'equation', tex: 'V = a_0 \\sqrt{x}' },
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Valid for ' }, { kind: 'math', tex: 'M < 1' }, { kind: 'text', text: '.' }] },
    ]);
  });

  it('lets an equation span lines and sit mid-paragraph', () => {
    expect(parseRichText('Before $$a\n= b$$ after')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'Before' }] },
      { kind: 'equation', tex: 'a\n= b' },
      { kind: 'paragraph', parts: [{ kind: 'text', text: 'after' }] },
    ]);
  });

  it('treats \\$ and a lone $ as text', () => {
    expect(parseRichText('Costs \\$5 and \\$6')).toEqual([{ kind: 'paragraph', parts: [{ kind: 'text', text: 'Costs $5 and $6' }] }]);
    expect(parseRichText('Only one $ here')).toEqual([{ kind: 'paragraph', parts: [{ kind: 'text', text: 'Only one $ here' }] }]);
  });

  it('joins wrapped lines and ignores empty input', () => {
    expect(parseRichText('one\ntwo')).toEqual([{ kind: 'paragraph', parts: [{ kind: 'text', text: 'one two' }] }]);
    expect(parseRichText('  \n\n ')).toEqual([]);
  });

  it('gives the words without the maths', () => {
    expect(plainText('Ratio of $a$ to $b$.\n\n$$M = a/b$$')).toBe('Ratio of to .');
  });
});

describe('RichText', () => {
  it('typesets maths and keeps text as text', () => {
    const { container } = render(<RichText source={'Uses $q_c$ <b>not bold</b>.\n\n$$\\frac{a}{b}$$'} />);
    expect(container.querySelectorAll('.katex').length).toBe(2);
    expect(container.querySelector('.rich-equation .katex-display')).not.toBeNull();
    expect(container.querySelector('.mfrac')).not.toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<b>not bold</b>');
  });

  it('shows a LaTeX mistake in place instead of failing', () => {
    const { container } = render(<RichText source={'$$\\frac{a}{$$'} />);
    expect(container.querySelector('.katex-error')).not.toBeNull();
  });

  it('does not let LaTeX run links or scripts', () => {
    const { container } = render(<RichText source={'$\\href{javascript:alert(1)}{x}$'} />);
    expect(container.querySelector('a')).toBeNull();
  });
});

describe('signal description', () => {
  let current = sampleProject();
  function Spy() {
    current = useProject().project;
    return null;
  }
  const open = (id: string) => {
    window.location.hash = `#/signals/${id}`;
    return render(<ProjectProvider initial={sampleProject()}><Spy /><Shell /></ProjectProvider>);
  };

  it('shows the equation for a signal that has one', () => {
    const { container } = open('ICD-SIG-0611');
    expect(screen.getByText(/Airspeed corrected for instrument and position error/)).toBeTruthy();
    expect(container.querySelector('.rich-equation .katex')).not.toBeNull();
  });

  it('adds a description with a live preview, saves it, and stores it in signals.json', () => {
    const { container } = open('ICD-SIG-0621');
    expect(screen.getByText('Not set', { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add a description' }));
    const text = 'Rate of change of airspeed.\n\n$$\\dot{V}_c = \\frac{dV_c}{dt}$$';
    fireEvent.change(screen.getByLabelText('Description of [Airspeed Rate]'), { target: { value: text } });
    expect(container.querySelector('.rich-equation .mfrac')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(current.signals.find((s) => s.id === 'ICD-SIG-0621')!.description).toBe(text);
    expect(named(fromFiles(toFiles(current)))).toEqual(current);
    expect(toFiles(current)['signals.json']).toContain('\\\\dot{V}_c');
  });

  it('cancels without changing anything, and clearing the text removes the description', () => {
    open('ICD-SIG-0613');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Description of [Mach]'), { target: { value: 'changed' } });
    fireEvent.click(within(screen.getByRole('heading', { name: 'Description' }).closest('section')!).getByRole('button', { name: 'Cancel' }));
    expect(current.signals.find((s) => s.id === 'ICD-SIG-0613')!.description).toMatch(/^Ratio of true airspeed/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Description of [Mach]'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect('description' in current.signals.find((s) => s.id === 'ICD-SIG-0613')!).toBe(false);
  });

  it('finds a signal by words in its description', () => {
    window.location.hash = '#/signals';
    render(<ProjectProvider initial={sampleProject()}><Shell /></ProjectProvider>);
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'recovery factor' } });
    expect(screen.getByText('1 of 18 signals')).toBeTruthy();
  });
});
