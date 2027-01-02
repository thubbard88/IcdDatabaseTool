import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ToWebview } from '../src/storage/messages';
import type { RequirementRead } from '../src/core/requirementsList/report';
import { sampleProject } from '../src/webview/model/sample';
import { toSend } from '../src/core/stored/records';

/* Issue #444: the message with what the requirement files say, as the page takes it. */

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps what the host says of the requirement files, until another project is opened', async () => {
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: () => {} }));
  vi.resetModules();
  const { ProjectProvider } = await import('../src/webview/model/store');
  const { useRequirementFiles } = await import('../src/webview/model/requirementFiles');
  let read: RequirementRead | undefined;
  const Spy = () => { read = useRequirementFiles(); return null; };
  render(<ProjectProvider><Spy /></ProjectProvider>);
  const say = (m: ToWebview) => act(() => void window.dispatchEvent(new MessageEvent('message', { data: structuredClone(m) })));
  const load = (session: number) => say({ type: 'project', reason: 'load', session, revision: 'r', project: toSend(sampleProject()), folder: '/a' });
  const sent: RequirementRead = { files: ['r/a.csv'], at: '2026-01-02T03:04:05.000Z', problems: [], incomplete: false, list: { requirements: [], retired: 0, problems: [] } };

  load(1);
  say({ type: 'requirementFiles', read: sent });
  expect(read).toEqual(sent);
  // A change from outside is the same project.
  say({ type: 'project', reason: 'external', session: 1, revision: 's', project: toSend(sampleProject()), folder: '/a' });
  expect(read).toEqual(sent);
  say({ type: 'requirementFiles' });
  expect(read).toBeUndefined();
  say({ type: 'requirementFiles', read: sent });
  load(2);
  expect(read).toBeUndefined();
});
