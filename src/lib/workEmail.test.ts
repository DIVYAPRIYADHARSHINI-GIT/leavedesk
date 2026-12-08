import { describe, expect, it } from 'vitest';
import { checkWorkEmail, isPersonalDomain, maskEmail, normalizeEmail } from './workEmail';

describe('work email check', () => {
  it('accepts company addresses, in lower case without spaces', () => {
    expect(checkWorkEmail('  Divya.P@Brightline.Example  ')).toEqual({ ok: true, email: 'divya.p@brightline.example' });
    expect(checkWorkEmail('hr+leave@company.co.in')).toMatchObject({ ok: true });
    expect(checkWorkEmail("o'neil@studio.design")).toMatchObject({ ok: true });
    expect(checkWorkEmail('a@xn--80ak6aa92e.com')).toMatchObject({ ok: true });
  });

  it('refuses common personal and throwaway mailboxes, including country domains', () => {
    for (const address of [
      'someone@gmail.com',
      'someone@googlemail.com',
      'someone@yahoo.co.in',
      'someone@ymail.com',
      'someone@outlook.com',
      'someone@outlook.in',
      'someone@hotmail.co.uk',
      'someone@live.com',
      'someone@icloud.com',
      'someone@me.com',
      'someone@proton.me',
      'someone@protonmail.com',
      'someone@rediffmail.com',
      'someone@zohomail.in',
      'someone@aol.com',
      'someone@gmx.de',
      'someone@mail.ru',
      'someone@qq.com',
      'someone@mailinator.com',
      'someone@yopmail.com',
    ]) {
      expect(checkWorkEmail(address), address).toMatchObject({ ok: false, problem: 'personal' });
    }
  });

  it('does not treat company domains that merely contain a provider name as personal', () => {
    expect(isPersonalDomain('gmail.company.com')).toBe(false);
    expect(isPersonalDomain('outlookgroup.com')).toBe(false);
    expect(checkWorkEmail('it@yahoo-finance-partners.com')).toMatchObject({ ok: true });
  });

  it('explains empty and malformed addresses', () => {
    expect(checkWorkEmail('   ')).toMatchObject({ ok: false, problem: 'empty' });
    for (const address of ['plainaddress', '@company.com', 'name@', 'name@company', 'two@@company.com', 'a@b@company.com', 'name..x@company.com', '.name@company.com', 'name@-company.com', 'name@company.c', 'name with space@company.com', 'name@company..com', `${'a'.repeat(65)}@company.com`]) {
      expect(checkWorkEmail(address), address).toMatchObject({ ok: false, problem: 'format' });
    }
  });

  it('shortens an address for showing it back', () => {
    expect(maskEmail('kavya@company.example')).toBe('k•••a@company.example');
    expect(maskEmail('al@company.com')).toBe('a•••@company.com');
    expect(maskEmail('x@company.com')).toBe('x•••@company.com');
    expect(normalizeEmail(' A@B.COM ')).toBe('a@b.com');
  });
});
