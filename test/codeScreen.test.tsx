import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProjectProvider } from '../src/webview/model/store';
import { Code } from '../src/webview/screens/Code';

const setup = (param?: string) =>
  render(
    <ProjectProvider>
      <Code param={param} />
    </ProjectProvider>,
  );

describe('Code screen', () => {
  it('renders the CAN-A C header by default', () => {
    setup();
    expect(screen.getByText('icd_can_a.h')).toBeTruthy();
    expect(screen.getByLabelText('Generated header').textContent).toContain('#define CAN_A_AIRDATA_STATUS_ID 0x18Fu');
    expect((screen.getByLabelText('Template source') as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getByRole('button', { name: 'Copy incomplete draft' })).toBeTruthy();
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
});
