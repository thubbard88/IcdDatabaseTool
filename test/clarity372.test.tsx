import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Go } from '../src/webview/lib/router';

/** Small points of clarity, issue 372. */

afterEach(() => { cleanup(); window.location.hash = ''; });

describe('a message name', () => {
  it('is not broken at its hyphen, as no other name is', () => {
    const { getByRole } = render(<Go to="messages" param="ICD-MSG-1">FCC-1.FCC_Guidance</Go>);
    expect(getByRole('link').className).toBe('whole');
  });
});
