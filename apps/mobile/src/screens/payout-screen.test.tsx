import { describe, expect, it } from '@jest/globals';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { apiError, fakeApi, testSession } from '@/test-utils/fake-api';
import { payoutAccount } from '@/test-utils/order-fixtures';
import { createTestServices, renderApp } from '@/test-utils/render-app';
import { PayoutScreen } from './payout-screen';

async function renderPayout() {
  const api = fakeApi({
    'GET /v1/me/payout-account': () => apiError(404, 'payout.not_found'),
    'POST /v1/me/payout-account': () => Response.json(payoutAccount(), { status: 201 }),
  });
  const services = createTestServices({ fetch: api.fetch });
  await services.manager.setSession(testSession());
  await renderApp(<PayoutScreen />, { services });
  return { api };
}

async function fill(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
}

describe('PayoutScreen', () => {
  it('checks the KYC form on the phone before sending it', async () => {
    const { api } = await renderPayout();
    await screen.findByTestId('payout-form');
    await fill('Full name (as on PAN)', 'Ravi Kumar');
    await fill('PAN', 'ABCDE12');
    await fill('IFSC', 'HDFC1234');
    await fireEvent.press(screen.getByRole('button', { name: 'Submit for verification' }));
    expect(screen.getByText('Enter a valid PAN, e.g. ABCDE1234F.')).toBeTruthy();
    expect(screen.getByText('Enter a valid IFSC, e.g. HDFC0001234.')).toBeTruthy();
    expect(screen.getByText('Please accept the terms to continue.')).toBeTruthy();
    expect(api.calls('POST /v1/me/payout-account')).toHaveLength(0);
  });

  it('sends valid details once and then shows only the masked account', async () => {
    const { api } = await renderPayout();
    await screen.findByTestId('payout-form');
    await fill('Full name (as on PAN)', 'Ravi Kumar');
    await fill('Email', 'ravi@example.com');
    await fill('PAN', 'abcde1234f');
    await fill('Address', '12 MG Road');
    await fill('City', 'Bengaluru');
    await fill('State', 'Karnataka');
    await fill('PIN code', '560001');
    await fill('Bank account number', '123456789');
    await fill('IFSC', 'hdfc0001234');
    await fill('Account holder name', 'Ravi Kumar');
    await fireEvent.press(
      screen.getByRole('checkbox', {
        name: 'I agree to the Secure Pay terms and Razorpay’s terms of service.',
      }),
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Submit for verification' }));
    await waitFor(() => {
      expect(api.calls('POST /v1/me/payout-account')).toHaveLength(1);
    });
    expect(api.calls('POST /v1/me/payout-account')[0]?.body).toEqual({
      legalName: 'Ravi Kumar',
      email: 'ravi@example.com',
      pan: 'ABCDE1234F',
      addressLine1: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      bankAccountNumber: '123456789',
      ifsc: 'HDFC0001234',
      beneficiaryName: 'Ravi Kumar',
      acceptTerms: true,
    });
    expect(await screen.findByText('PAN ending 234F')).toBeTruthy();
    expect(screen.getByText('Account ending 6789 · HDFC0001234')).toBeTruthy();
    expect(screen.queryByText(/ABCDE1234F/)).toBeNull();
  });
});
