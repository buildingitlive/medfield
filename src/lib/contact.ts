/** Customer support line, shown wherever customers may need help. */
export const SUPPORT_PHONE = '+919389407550';
export const SUPPORT_PHONE_LABEL = '93894 07550';

/**
 * Turns the ways people type an Indian mobile number (98765 43210,
 * 09876543210, +91 98765-43210) into +919876543210. Null if it isn't one.
 */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/\D/g, '').replace(/^(?:91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** Indian PIN codes have six digits and never start with 0. */
export function isValidPincode(input: string): boolean {
  return /^[1-9]\d{5}$/.test(input.replace(/\s/g, ''));
}
