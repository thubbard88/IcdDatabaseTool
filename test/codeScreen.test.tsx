import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProjectProvider } from '../src/webview/model/store';
import { sampleProject } from '../src/webview/model/sample';
import type { CodeField, Project } from '../src/webview/model/types';
import { Code } from '../src/webview/screens/Code';

const setup = (param?: string, initial?: Project) =>
  render(
    <ProjectProvider initial={initial}>
      <Code param={param} />
    </ProjectProvider>,
  );

describe('Code screen', () => {
  it('renders the CAN-A C header by default', () => {
    setup();
    expect(screen.getByText('icd_can_a.h')).toBeTruthy();
    expect(screen.getByLabelText('Generated header').textContent).toContain('#define CAN_A_AIRDATA_STATUS_ID 0x18Fu');
    expect((screen.getByLabelText('Template source') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getByRole('button', { name: 'Copy incomplete header' })).toBeTruthy();
  });

  it('honours param and switches language and mode', () => {
    setup('A429-TX3');
    expect(screen.getByRole('button', { name: 'A429-TX3' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'C++' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raw counts' }));
    expect(screen.getByText('icd_a429_tx3.hpp')).toBeTruthy();
    expect(screen.getByLabelText('Generated header').textContent).toContain('std::int32_t calibrated_airspeed{};');
  });

  it('copies the default into an editable template and reports errors', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'New from default' }));
    expect(screen.getByText('Started from the default. Edit it below.')).toBeTruthy();
    const ta = screen.getByLabelText('Template source') as HTMLTextAreaElement;
    expect(ta.readOnly).toBe(false);
    expect((screen.getByLabelText('Template') as HTMLSelectElement).selectedOptions[0].textContent).toBe('custom_1.h.j2');
    fireEvent.change(ta, { target: { value: '{{ bus.nope }}' } });
    expect(screen.getByRole('alert').textContent).toBe('Template error: "bus.nope" is not defined');
    fireEvent.change(ta, { target: { value: '{{ bus.ident | lower }}' } });
    expect(screen.getByLabelText('Generated header').textContent).toMatch(/^\/\*\n \* INCOMPLETE\. NOT FOR INTEGRATION\.[\s\S]*\*\/\ncan_a$/);
  });

  it('shows a frame that cannot hold its signal as a draft only', () => {
    const p = structuredClone(sampleProject());
    p.realizations = p.realizations.filter((r) => r.bus !== 'CAN-A' || r.id === 'ICD-PHY-0301');
    (p.realizations.find((r) => r.id === 'ICD-PHY-0301')!.frames[0].layout!.fields[1].code as CodeField).offset = 0;
    setup('CAN-A', p);
    expect(screen.getByText('Draft only')).toBeTruthy();
    expect(screen.getByText(/needs −2000 ft but the lowest it can hold is 0 ft/, { selector: 'td' })).toBeTruthy();
    expect(screen.getByLabelText('Generated header').textContent).toMatch(/^\/\*\n \* DRAFT PREVIEW\. NOT FOR INTEGRATION\.[\s\S]*baro_altitude/);
    expect(screen.queryByRole('button', { name: 'Copy header' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Copy incomplete header' })).toBeTruthy();
  });
});
