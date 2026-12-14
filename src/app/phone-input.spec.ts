import { splitPhone } from './shared/countries';
import { PhoneInput } from './phone-input';
import { egyptPhone } from './pages/company-shell/ai-chat/ai-action';

describe('International phone input', () => {
  it('splits stored numbers into their country and local digits', () => {
    expect(splitPhone('+201012345678')).toMatchObject({
      country: { iso: 'EG' },
      local: '1012345678',
    });
    expect(splitPhone('+97412345')).toMatchObject({ country: { iso: 'QA' }, local: '12345' });
    expect(splitPhone('+442079460958')).toMatchObject({
      country: { iso: 'GB' },
      local: '2079460958',
    });
  });
  it('emits +code and digits with no length limit, keeping the chosen country', () => {
    const c = new PhoneInput();
    let out = '';
    c.registerOnChange((v) => (out = v));
    c.onLocalChange('010 1234 5678');
    expect(out).toBe('+201012345678');
    c.onCountry('OM');
    c.onLocalChange('2412');
    expect(out).toBe('+9682412');
    c.onLocalChange('123456789012345678');
    expect(out).toBe('+968123456789012345678');
    c.onLocalChange('+44 20 7946 0958');
    expect(c.country.iso).toBe('GB');
    expect(out).toBe('+442079460958');
    c.writeValue('+971501234567');
    expect(c.country.iso).toBe('AE');
    expect(c.local).toBe('501234567');
  });
  it('keeps a foreign number the AI passed instead of forcing +20', () => {
    expect(egyptPhone('+44 20 7946 0958')).toBe('+442079460958');
    expect(egyptPhone('01011223344')).toBe('+201011223344');
    expect(egyptPhone('+20 101 122 3344')).toBe('+201011223344');
  });
});
