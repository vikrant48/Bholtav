// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearOtpFlow,
  formatIndianMobile,
  OTP_FLOW_KEY,
  readOtpFlow,
  saveOtpFlow,
} from './otp-flow';

beforeEach(() => {
  sessionStorage.clear();
});

describe('OTP flow state', () => {
  it('round-trips through sessionStorage (never the URL)', () => {
    saveOtpFlow({ phone: '+919876543210', resendAvailableAt: 1000 });
    expect(readOtpFlow()).toEqual({ phone: '+919876543210', resendAvailableAt: 1000 });
    clearOtpFlow();
    expect(readOtpFlow()).toBeNull();
  });

  it('ignores tampered or corrupt values', () => {
    sessionStorage.setItem(OTP_FLOW_KEY, '{"phone":"12345","resendAvailableAt":1}');
    expect(readOtpFlow()).toBeNull();
    sessionStorage.setItem(OTP_FLOW_KEY, 'not json');
    expect(readOtpFlow()).toBeNull();
  });

  it('formats the number for display', () => {
    expect(formatIndianMobile('+919876543210')).toBe('+91 98765 43210');
  });
});
