import { formatSignedCurrency } from './libro-balance-format';

describe('formatSignedCurrency', () => {
  it('should format positive amounts with the Chilean thousand separator', () => {
    expect(formatSignedCurrency(150000)).toBe('$150.000');
  });

  it('should place the minus sign before the currency symbol', () => {
    expect(formatSignedCurrency(-50000)).toBe('-$50.000');
  });

  it('should format zero without a sign', () => {
    expect(formatSignedCurrency(0)).toBe('$0');
  });

  it('should normalize negative zero to a positive zero', () => {
    expect(formatSignedCurrency(-0)).toBe('$0');
  });

  it('should keep thousand separators for large amounts', () => {
    expect(formatSignedCurrency(-12345678)).toBe('-$12.345.678');
  });
});
