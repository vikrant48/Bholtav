import { passwordChangedEmail, passwordResetEmail } from '../auth/password-emails.js';
import { ConsoleEmailProvider } from './console.provider.js';
import { maskEmail } from './email-provider.js';
import { ResendEmailProvider } from './resend.provider.js';

function fakeFetch(status: number) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: url instanceof Request ? url.url : url.toString(), init: init ?? {} });
    return Promise.resolve(new Response('{"id":"email-1"}', { status }));
  };
  return { fetch, calls };
}

const message = { to: 'asha@example.com', subject: 'Hi', text: 'Plain', html: '<p>Plain</p>' };

describe('ResendEmailProvider', () => {
  it('sends the email through the Resend API with the sender name and address', async () => {
    const { fetch, calls } = fakeFetch(200);
    const email = new ResendEmailProvider({
      apiKey: 're_key',
      from: 'Bhavbol <no-reply@example.com>',
      fetch,
    });

    await email.send(message);

    const [call] = calls;
    expect(call?.url).toBe('https://api.resend.com/emails');
    expect((call?.init.headers as Record<string, string>).authorization).toBe('Bearer re_key');
    const body = call?.init.body;
    expect(JSON.parse(typeof body === 'string' ? body : '')).toEqual({
      from: 'Bhavbol <no-reply@example.com>',
      to: ['asha@example.com'],
      subject: 'Hi',
      text: 'Plain',
      html: '<p>Plain</p>',
    });
  });

  it('fails when Resend refuses the email', async () => {
    const email = new ResendEmailProvider({ apiKey: 'k', from: 'f', fetch: fakeFetch(422).fetch });
    await expect(email.send(message)).rejects.toThrow('HTTP 422');
  });
});

describe('ConsoleEmailProvider', () => {
  it('is refused in production', () => {
    expect(() => new ConsoleEmailProvider('production')).toThrow();
  });
});

describe('maskEmail', () => {
  it('keeps only the first letter and the domain', () => {
    expect(maskEmail('asha@example.com')).toBe('a***@example.com');
    expect(maskEmail('broken')).toBe('***');
  });
});

describe('password emails', () => {
  const link = 'https://bhavbol.com/reset-password#token=abc&x=<1>';

  it('puts the reset link in both versions, escaped in the HTML, in the user language', () => {
    const en = passwordResetEmail('en', 'asha@example.com', link);
    expect(en.subject).toBe('Reset your Bhavbol password');
    expect(en.text).toContain(link);
    expect(en.text).toContain('30 minutes');
    expect(en.html).toContain(
      'href="https://bhavbol.com/reset-password#token=abc&amp;x=&lt;1&gt;"',
    );
    expect(en.html).not.toContain('<1>');

    const hi = passwordResetEmail('hi', 'asha@example.com', link);
    expect(hi.subject).toBe('अपना Bhavbol पासवर्ड रीसेट करें');
    expect(hi.html).toContain('lang="hi"');
  });

  it('says when the password changed (India time) and where to reset it', () => {
    const changed = passwordChangedEmail(
      'en',
      'asha@example.com',
      new Date('2026-12-26T06:30:00Z'),
      'https://bhavbol.com/forgot-password',
    );
    expect(changed.subject).toBe('Your Bhavbol password was changed');
    expect(changed.text).toContain('12:00');
    expect(changed.text).toContain('https://bhavbol.com/forgot-password');
  });
});
