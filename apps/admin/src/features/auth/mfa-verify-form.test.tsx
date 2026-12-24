// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { MfaVerifyForm, type MfaVerifyInput } from './mfa-verify-form';

afterEach(cleanup);

function setup(onSubmit = vi.fn<(input: MfaVerifyInput) => Promise<void>>().mockResolvedValue()) {
  render(<MfaVerifyForm onSubmit={onSubmit} onCancel={vi.fn()} />);
  return onSubmit;
}

describe('MfaVerifyForm', () => {
  it('refuses a malformed code without calling the API', () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(
      screen.getByText('Enter the 6-digit code from your authenticator app.', {
        selector: '[role="alert"]',
      }),
    ).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends the authenticator code without spaces', async () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '123 456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ code: '123456' });
    });
  });

  it('switches to a recovery code and normalises it', async () => {
    const onSubmit = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'ABCDE-FGHIJ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({ recoveryCode: 'abcde-fghij' });
    });
  });

  it('shows the API error in English', async () => {
    setup(
      vi
        .fn<(input: MfaVerifyInput) => Promise<void>>()
        .mockRejectedValue(new ApiError('admin.mfa_code_invalid', 401)),
    );
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(
      await screen.findByText('That code is not valid. Try the newest code from your app.'),
    ).toBeTruthy();
  });
});
