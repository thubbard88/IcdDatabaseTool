import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Shell } from '../src/webview/App';
import { navigate } from '../src/webview/lib/router';
import { sampleProject } from '../src/webview/model/sample';
import { ProjectProvider } from '../src/webview/model/store';
import type { Project } from '../src/webview/model/types';

/** The points under "Topology" of issue 372. */

afterEach(() => { cleanup(); navigate('philosophy'); });
const open = (p: Project, ...to: Parameters<typeof navigate>) => { navigate(...to); return render(<ProjectProvider initial={p}><Shell /></ProjectProvider>); };

describe('one word', () => {
  it.each([[undefined], [{ show: 'drawing' as const }]])('heads the page with the word of its tab (%o)', (target) => {
    open(sampleProject(), 'topology', undefined, target);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Topology');
    expect(document.body.textContent).not.toMatch(/connectivity/i);
  });
});
