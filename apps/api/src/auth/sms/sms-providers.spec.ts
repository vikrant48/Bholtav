import { ConsoleSmsProvider } from './console.provider.js';
import { Msg91SmsProvider } from './msg91.provider.js';
import { maskPhone } from './sms-provider.js';

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { fetch, calls };
}

describe('Msg91SmsProvider', () => {
  it('sends the code through the Flow API template', async () => {
    const { fetch, calls } = fakeFetch(200, { type: 'success', message: 'ok' });
    const sms = new Msg91SmsProvider({
      authKey: 'auth-key',
      templateId: 'tpl-1',
      otpVariable: 'otp',
      fetch,
    });

    await sms.sendOtp('+919876543210', '123456');

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.url).toBe('https://control.msg91.com/api/v5/flow');
    expect(call?.init.method).toBe('POST');
    expect((call?.init.headers as Record<string, string>).authkey).toBe('auth-key');
    const body = call?.init.body;
    expect(JSON.parse(typeof body === 'string' ? body : '')).toEqual({
      template_id: 'tpl-1',
      short_url: '0',
      recipients: [{ mobiles: '919876543210', otp: '123456' }],
    });
  });

  it('fails when MSG91 rejects the message', async () => {
    const rejected = new Msg91SmsProvider({
      authKey: 'k',
      templateId: 't',
      otpVariable: 'otp',
      fetch: fakeFetch(200, { type: 'error', message: 'invalid template' }).fetch,
    });
    await expect(rejected.sendOtp('+919876543210', '123456')).rejects.toThrow(/MSG91/);

    const down = new Msg91SmsProvider({
      authKey: 'k',
      templateId: 't',
      otpVariable: 'otp',
      fetch: fakeFetch(500, {}).fetch,
    });
    await expect(down.sendOtp('+919876543210', '123456')).rejects.toThrow(/500/);
  });
});

describe('ConsoleSmsProvider', () => {
  it('works outside production and refuses production', async () => {
    await expect(new ConsoleSmsProvider('test').sendOtp('+919876543210', '123456')).resolves.toBe(
      undefined,
    );
    expect(() => new ConsoleSmsProvider('production')).toThrow(/production/);
  });
});

describe('maskPhone', () => {
  it('keeps only the country code and the last four digits', () => {
    expect(maskPhone('+919876543210')).toBe('+91******3210');
  });
});
