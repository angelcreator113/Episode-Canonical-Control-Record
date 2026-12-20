/**
 * Phase 2 — the inline notice itself (Evoni, 2026-12-19).
 *
 * It is display only. What matters: it says nothing when there is nothing to
 * say, it carries the kind so a consumer's test can tell the seven states
 * apart, and a refusal or an ended sign-in is announced (role="alert") while
 * a server or network failure is only a state of the page (role="status").
 */
import { describe, test, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import AssetAccessNotice from './AssetAccessNotice';
import { readFailure, CATALOG_FAILURE_SENTENCES } from '../../utils/authGroups';

const failureFor = (status) => readFailure(
  status === null
    ? Object.assign(new Error('Network Error'), { response: undefined })
    : { message: 'x', response: { status, data: {} } },
);

describe('AssetAccessNotice', () => {
  test('renders nothing at all when there is no failure', () => {
    const { container } = render(<AssetAccessNotice failure={null} />);
    expect(container.innerHTML).toBe('');
  });

  test.each([
    ['restricted', 403, 'alert'],
    ['session', 401, 'alert'],
    ['server', 500, 'status'],
    ['network', null, 'status'],
  ])('%s is shown with its kind and the right urgency', (kind, status, role) => {
    render(<AssetAccessNotice failure={failureFor(status)} testId="n" />);
    const el = screen.getByTestId('n');
    expect([el.getAttribute('data-kind'), el.getAttribute('role')]).toEqual([kind, role]);
    expect(el.textContent).toContain(
      kind === 'restricted' ? 'admin' : CATALOG_FAILURE_SENTENCES[kind].slice(0, 12),
    );
  });

  test('extra content a panel passes is kept under the sentence', () => {
    render(
      <AssetAccessNotice failure={failureFor(403)} testId="n">
        <button type="button" data-testid="retry">Try again</button>
      </AssetAccessNotice>,
    );
    expect(screen.getByTestId('n').contains(screen.getByTestId('retry'))).toBe(true);
  });

  test('compact is the same sentence, only smaller', () => {
    const { rerender } = render(<AssetAccessNotice failure={failureFor(403)} testId="n" />);
    const full = screen.getByTestId('n').textContent;
    rerender(<AssetAccessNotice failure={failureFor(403)} testId="n" compact />);
    const el = screen.getByTestId('n');
    expect(el.textContent).toBe(full);
    expect(el.className).toContain('is-compact');
  });
});
