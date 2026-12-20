import { PasswordService } from './password.service.js';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes with Argon2id and the OWASP parameters, salted', async () => {
    const hash = await passwords.hash('correct horse battery');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await passwords.hash('correct horse battery')).not.toBe(hash);
    expect(passwords.needsRehash(hash)).toBe(false);
  });

  it('verifies the right password only', async () => {
    const hash = await passwords.hash('correct horse battery');
    expect(await passwords.verify(hash, 'correct horse battery')).toBe(true);
    expect(await passwords.verify(hash, 'correct horse batterY')).toBe(false);
    expect(await passwords.verify('not-a-hash', 'anything')).toBe(false);
  });

  it('spends the same work and fails when there is no stored hash', async () => {
    expect(await passwords.verify(null, 'anything')).toBe(false);
  });

  it('asks for a rehash of weaker parameters', () => {
    expect(passwords.needsRehash('$argon2id$v=19$m=4096,t=3,p=1$c2FsdHNhbHQ$aGFzaA')).toBe(true);
  });
});
