/** Normalize Egyptian mobile numbers while retaining international numbers. */
export function normalizePhone(value: string) {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0020')) digits = digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) digits = `20${digits.slice(1)}`;
  return digits;
}
