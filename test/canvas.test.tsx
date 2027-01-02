import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Canvas, type Editor } from '../src/webview/components/canvas/Canvas';
import { Menu } from '../src/webview/components/canvas/Menu';

/* Issue 441: the canvas knows nothing of blocks. Here it draws two dots. */

const dot = (id: string, x: number, tab: boolean) => (
  <g key={id} data-item={id} data-move={id} data-key={`dot ${id}`} tabIndex={tab ? 0 : -1} role="button" aria-label={id}>
    <circle cx={x} cy={20} r={8} />
    <circle data-item={`${id}-end`} data-join={id === 'a' ? 'from' : 'to'} cx={x} cy={40} r={3} />
  </g>
);

function Dots(editor: Editor & { onSelect: (id: string | undefined, more: boolean) => void; onOpen?: (id: string) => void }) {
  return (
    <Canvas {...editor} bounds={{ x: 0, y: 0, w: 100, h: 60 }} label="Dots" hint="Two dots." keys={['dot a', 'dot b']} opens={(id) => id === 'b'}>
      {({ tab }) => <>{dot('a', 20, tab === 'dot a')}{dot('b', 80, tab === 'dot b')}</>}
    </Canvas>
  );
}

const thing = (id: string) => screen.getByRole('button', { name: id });
const pointer = (on: Element, type: string, x: number, buttons = 1) => fireEvent(on, new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, button: 0, buttons }));
const calls = () => ({ onSelect: vi.fn(), onOpen: vi.fn(), onDrag: vi.fn(), onDrop: vi.fn(), onJoin: vi.fn(), onMenu: vi.fn(), onKey: vi.fn(() => true), movedWith: (id: string) => (id === 'a' ? ['a', 'b'] : undefined) });

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the canvas', () => {
  it('selects by click and key, more with Shift, and opens what opens', () => {
    const c = calls();
    render(<Dots {...c} />);
    fireEvent.click(thing('a'));
    fireEvent.click(thing('b'), { shiftKey: true });
    fireEvent.keyDown(thing('a'), { key: ' ' });
    expect(c.onSelect.mock.calls).toEqual([['a', false], ['b', true], ['a', false]]);
    fireEvent.keyDown(thing('b'), { key: 'Enter' });
    expect(c.onOpen).toHaveBeenCalledWith('b');
    thing('a').focus();
    fireEvent.keyDown(thing('a'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(thing('b'));
  });

  it('moves by keyboard: M, arrows, Enter. Escape puts back', () => {
    const c = calls();
    render(<Dots {...c} />);
    fireEvent.keyDown(thing('a'), { key: 'm' });
    fireEvent.keyDown(thing('a'), { key: 'ArrowRight' });
    fireEvent.keyDown(thing('a'), { key: 'ArrowDown', shiftKey: true });
    expect(screen.getByText(/^Moving\./)).toBeTruthy();
    expect(c.onDrop).not.toHaveBeenCalled();
    fireEvent.keyDown(thing('a'), { key: 'Enter' });
    expect(c.onDrop).toHaveBeenCalledExactlyOnceWith({ ids: ['a', 'b'], dx: 10, dy: 50 });
    fireEvent.keyDown(thing('a'), { key: 'm' });
    fireEvent.keyDown(thing('a'), { key: 'ArrowRight' });
    fireEvent.keyDown(thing('a'), { key: 'Escape' });
    expect(c.onDrop).toHaveBeenCalledTimes(1);
    expect(c.onDrag).toHaveBeenLastCalledWith(undefined);
    // What cannot be moved does not start a move.
    fireEvent.keyDown(thing('b'), { key: 'm' });
    expect(screen.queryByText(/^Moving\./)).toBeNull();
  });

  it('moves by drag, and draws a line from one end to another', () => {
    const c = calls();
    render(<Dots {...c} />);
    const frame = screen.getByRole('group', { name: 'Dots' });
    frame.setPointerCapture = () => {};
    frame.querySelector('svg')!.getBoundingClientRect = () => ({ left: 0, top: 0 }) as DOMRect;
    pointer(thing('a'), 'pointerdown', 20);
    pointer(thing('a'), 'pointermove', 50);
    pointer(thing('a'), 'pointerup', 50, 0);
    expect(c.onDrop).toHaveBeenCalledExactlyOnceWith({ ids: ['a', 'b'], dx: 30, dy: 0 });
    const end = (id: string) => frame.querySelector(`[data-item="${id}-end"]`)!;
    pointer(end('a'), 'pointerdown', 20);
    pointer(end('b'), 'pointermove', 80);
    expect(frame.querySelector('.cv-rubber')).toBeTruthy();
    pointer(end('b'), 'pointerup', 80, 0);
    expect(c.onJoin).toHaveBeenCalledExactlyOnceWith('a-end', 'b-end');
    expect(frame.querySelector('.cv-rubber')).toBeNull();
  });

  it('opens a menu by right click, the menu key and Shift+F10, and hands on other keys', () => {
    const c = calls();
    render(<Dots {...c} />);
    fireEvent.contextMenu(thing('a'));
    fireEvent.keyDown(thing('a'), { key: 'ContextMenu' });
    fireEvent.keyDown(thing('a'), { key: 'F10', shiftKey: true });
    expect(c.onMenu).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(thing('a'), { key: 'Delete' });
    expect(c.onKey).toHaveBeenCalledWith('Delete', 'a', 'dot a');
  });

  it('has a menu that the keyboard goes through and comes back from', () => {
    const done = vi.fn();
    function With() {
      const [open, setOpen] = useState(false);
      return <><button type="button" onClick={() => setOpen(true)}>Open</button>{open && <Menu label="Actions" at={{ x: 0, y: 0 }} items={[{ label: 'One', onDo: done }, { label: 'Two', onDo: () => {} }]} onClose={() => setOpen(false)} />}</>;
    }
    render(<With />);
    const opener = screen.getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const item = (name: string) => screen.getByRole('menuitem', { name });
    expect(document.activeElement).toBe(item('One'));
    fireEvent.keyDown(item('One'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item('Two'));
    fireEvent.keyDown(item('Two'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(opener);
    fireEvent.click(opener);
    fireEvent.click(item('One'));
    expect(done).toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('a drawing that is too large to be read as a whole', () => {
  const long = (around?: { x: number; y: number; w: number; h: number }) => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
    render(<Canvas bounds={{ x: 0, y: 0, w: 100_000, h: 300 }} around={around} label="Long" hint="A chain." keys={[]} onSelect={() => {}}>{() => null}</Canvas>);
    fireEvent.click(screen.getByRole('button', { name: 'Fit' }));
    return screen.getByRole('group', { name: 'Long' });
  };
  const size = () => screen.getByRole('status').textContent;

  it('shows its beginning at a size that can be read, and says that not all is in sight', () => {
    const frame = long();
    expect(size()).toBe('75 %');
    expect(frame.scrollLeft).toBe(0);
    expect(screen.getByText(/too small to read, so not all is in sight/)).toBeTruthy();
    // All of it can still be had.
    expect(screen.getByRole('button', { name: 'Zoom out' })).toHaveProperty('disabled', false);
  });

  it('shows what is selected with what is joined to it', () => {
    const frame = long({ x: 50_000, y: 0, w: 600, h: 200 });
    expect(size()).toBe('100 %');
    expect(frame.scrollLeft).toBe(49_900);
  });

  it('takes the height that is left of the window, and never less than a least one', () => {
    const frame = long();
    expect(frame.style.height).toBe(`${window.innerHeight - 64}px`);
    act(() => { window.innerHeight = 200; window.dispatchEvent(new Event('resize')); });
    expect(frame.style.height).toBe('360px');
    act(() => { window.innerHeight = 768; });
  });
});
