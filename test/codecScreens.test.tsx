import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { designOf } from '../src/storage/migrate';
import { stored } from '../src/storage/names';
import { ConfirmStep } from '../src/webview/components/prepareRelease/ConfirmStep';
import { candidateOf, release } from '../src/webview/lib/baselines';
import { DEFAULT_CODEC } from '../src/webview/lib/codec/cCodec';
import { newRelease, reviewRelease, type ReleaseDraft } from '../src/webview/lib/prepareRelease';
import { MANIFEST, releaseFiles, writeRelease } from '../src/webview/lib/releaseFiles';
import { checksum, sha256 } from '../src/webview/lib/sha256';
import { ProjectProvider } from '../src/webview/model/store';
import type { Baseline, Project } from '../src/webview/model/types';
import { Code } from '../src/webview/screens/Code';
import { releasable } from './releaseFixture';

const NOW = '2026-05-06T07:08:09Z';
/** The sample with its CAN layout settled, and nothing else on that bus. */
function settled(): Project {
  const p = structuredClone(releasable());
  const on = p.realizations.find((r) => r.id === 'ICD-PHY-0301')!;
  Object.assign(on.frames[0].layout!, { byteOrder: 'little', bitNumbering: 'lsb0' });
  p.realizations = p.realizations.filter((r) => r.bus !== 'CAN-A' || r === on);
  return { ...p, committed: designOf(stored(p)) };
}
const baseline = (p: Project): Baseline => ({ ...release(releasable(), candidateOf(releasable()), '2.4', 'someone', NOW).project.baselines[0], snapshot: structuredClone(designOf(stored(p))) });
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe('on Code', () => {
  const setup = (bus: string, p?: Project) => render(<ProjectProvider initial={p}><Code param={bus} /></ProjectProvider>);
  const box = () => screen.getByRole('checkbox', { name: 'Generate the code between values and bytes' }) as HTMLInputElement;

  it('is off, and leaves the header as it is when it is on', () => {
    setup('CAN-A', settled());
    expect(box().checked).toBe(false);
    expect(screen.queryByLabelText('Generated codec')).toBeNull();
    const before = screen.getByLabelText('Generated header').textContent;
    fireEvent.click(box());
    expect(screen.getByLabelText('Generated header').textContent).toBe(before);
    expect(screen.getByLabelText('Generated codec').textContent).toMatch(/Wire codecs for CAN-A \(CAN\)[\s\S]*Source: working copy on baseline 2\.3, checksum [0-9a-f]{64}[\s\S]*icd_can_a_AirData_Status_encode/);
    fireEvent.click(screen.getByRole('button', { name: 'icd_can_a_codec.c' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    expect(screen.getByLabelText('Generated codec').textContent).toContain('Options: values out of range are clipped');
    expect(screen.queryByRole('group', { name: 'ARINC 429 label' })).toBeNull();
  });
  it('makes Python and a Wireshark dissector', () => {
    setup('CAN-A', settled());
    fireEvent.click(box());
    fireEvent.click(screen.getByRole('button', { name: 'icd_can_a_codec.c' }));
    fireEvent.click(screen.getByRole('button', { name: 'Python' }));
    expect(screen.getByLabelText('Generated codec').textContent).toMatch(/Source: working copy on baseline 2\.3, checksum [0-9a-f]{64}[\s\S]*def AirData_Status_encode/);
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    expect(screen.getByLabelText('Generated codec').textContent).toContain('_CLIP = True');
    fireEvent.click(screen.getByRole('button', { name: 'Wireshark' }));
    expect(screen.getByLabelText('Generated codec').textContent).toContain('proto = "icd_can_a_airdata_status"');
    expect(screen.queryByRole('button', { name: 'Clip' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'A429-TX3' }));
    expect(screen.getByText(/Dissectors are made for CAN and CAN FD\. A429-TX3 is ARINC 429/)).toBeTruthy();
    expect(screen.queryByText(/No frame on A429-TX3/)).toBeNull();
  });
  it('says why a frame has none', () => {
    setup('CAN-A');
    fireEvent.click(box());
    expect(screen.queryByLabelText('Generated codec')).toBeNull();
    expect(within(screen.getByRole('table', { name: 'Frames without a codec' })).getByText(/No byte order is recorded for \[Calibrated Airspeed\]/)).toBeTruthy();
    expect(screen.getByText('No frame on CAN-A is complete enough for a codec.')).toBeTruthy();
  });
  it('marks an incomplete one, and says which buses it covers', () => {
    setup('A429-TX3');
    fireEvent.click(box());
    expect(screen.getByLabelText('Generated codec').textContent).toMatch(/INCOMPLETE\. NOT FOR INTEGRATION\.[\s\S]*#error/);
    expect(screen.getByRole('button', { name: 'Copy incomplete file' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'ARINC 429 label' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ETH-AV1' }));
    expect(screen.getByText(/Wire codecs are made for CAN, CAN FD and ARINC 429\. ETH-AV1 is Ethernet/)).toBeTruthy();
  });
});

describe('in a release', () => {
  it('there are none unless asked for, and the other files stay the same', () => {
    const b = baseline(settled());
    const [off, on] = [releaseFiles(b, 'values'), releaseFiles(b, 'values', { codecs: DEFAULT_CODEC })];
    expect(off.some((f) => f.path.startsWith('codecs/'))).toBe(false);
    expect(on.slice(0, off.length).map((f) => [f.key, f.path, f.skip])).toEqual(off.map((f) => [f.key, f.path, f.skip]));
    const more = on.slice(off.length);
    expect(more.filter((f) => !f.skip).map((f) => f.path)).toEqual(['codecs/icd_can_a_codec.h', 'codecs/icd_can_a_codec.c', 'codecs/icd_can_a_codec_vectors.json']);
    for (const f of more.filter((x) => !x.skip)) {
      expect(text(f.make())).toContain(`baseline ${b.id}, revision ${b.revision}, checksum ${b.checksum}`);
      expect(releaseFiles({ ...structuredClone(b), state: 'Superseded' }, 'values', { codecs: DEFAULT_CODEC }).find((x) => x.key === f.key)!.make()).toEqual(f.make());
    }
    expect(more.filter((f) => f.skip).map((f) => [f.path, f.skip])[0]).toEqual(['codecs/icd_a429_tx3_codec.h', expect.stringMatching(/^Not ready for integration\. AirData_Status, label 203: No field layout yet\./)]);
  });
  it('has Python and Wireshark files when they are asked for, with their checksums in the manifest', async () => {
    const altered = baseline(settled());
    const b = { ...altered, checksum: checksum(altered.snapshot) };
    const c = releaseFiles(b, 'values', { codecs: DEFAULT_CODEC });
    const all = releaseFiles(b, 'values', { codecs: { ...DEFAULT_CODEC, python: true, wireshark: true } });
    const more = all.filter((f) => !c.some((x) => x.key === f.key));
    expect(more.map((f) => [f.path, !!f.skip])).toEqual([['codecs/icd_can_a_codec.py', false], ['codecs/icd_can_a_wireshark.lua', false], ['codecs/icd_a429_tx3_codec.py', true]]);
    for (const f of c.filter((x) => !x.skip && x.path.startsWith('codecs/'))) expect(all.find((x) => x.key === f.key)!.make(), f.path).toEqual(f.make());
    for (const f of more.filter((x) => !x.skip)) expect(text(f.make())).toContain(`baseline ${b.id}, revision ${b.revision}, checksum ${b.checksum}`);
    const written = new Map<string, Uint8Array>();
    await writeRelease(b, more, [], {}, async (path, content) => { written.set(path, content); return { outcome: 'saved' }; }, () => {}, { mode: 'values', codecs: { ...DEFAULT_CODEC, python: true, wireshark: true } });
    for (const f of more.filter((x) => !x.skip)) expect(text(written.get(MANIFEST)!)).toContain(`${f.path},included,${sha256(f.make())}`);
  });
  it('shows a bus without any codec as skipped', () => {
    const more = releaseFiles(baseline(releasable()), 'values', { codecs: DEFAULT_CODEC }).filter((f) => f.path.includes('can_a_codec'));
    expect(more.map((f) => [f.path, f.skip])).toEqual([['codecs/icd_can_a_codec.c', expect.stringContaining('No byte order is recorded')]]);
  });
  it('is asked for in the last step', () => {
    const base = releasable();
    function Step() {
      const [draft, setDraft] = useState<ReleaseDraft>(() => ({ ...newRelease(base), by: 'someone' }));
      const review = reviewRelease(base, draft, { saved: base, conflicts: 0, user: 'someone' }, NOW);
      return <ConfirmStep base={base} draft={draft} edit={setDraft} review={review} files={releaseFiles(baseline(settled()), draft.mode, draft)} by="someone" saved={base} preview onFolder={() => {}} />;
    }
    render(<Step />);
    const files = () => screen.getByRole('table', { name: 'Files to make' }).textContent!;
    expect(files()).not.toContain('codecs/');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wire codecs in C, for CAN, CAN FD and ARINC 429' }));
    expect(files()).toContain('codecs/icd_can_a_codec.c');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Also in Python' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Also Wireshark dissectors, for CAN and CAN FD' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clip' }));
    expect(screen.getByRole('button', { name: 'Clip' }).getAttribute('aria-pressed')).toBe('true');
    expect(files()).toContain('codecs/icd_can_a_codec.py');
    expect(files()).toContain('codecs/icd_can_a_wireshark.lua');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wire codecs in C, for CAN, CAN FD and ARINC 429' }));
    expect(files()).not.toContain('codecs/');
  });
});
