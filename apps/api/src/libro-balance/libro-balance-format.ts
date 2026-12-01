/**
 * Formatea un monto en pesos chilenos anteponiendo el signo negativo cuando
 * corresponde, por ejemplo `-$50.000` para un egreso o un balance deficitario.
 */
export function formatSignedCurrency(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(amount).toLocaleString('es-CL')}`;
}
