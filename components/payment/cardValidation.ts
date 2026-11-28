// Client-side card field helpers shared by /checkout and /donate.
// The server re-validates everything (lib/requestGuards.js).

export const formatCardNumber = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1-');
};

export const formatExpiry = (raw: string) => {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  return digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
};

export const formatCvv = (raw: string) => raw.replace(/\D/g, '').slice(0, 4);

const luhn = (digits: string) => {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
};

export interface CardFields {
  number: string;
  expiryMonth: string;
  expiryYear: string;
  cvv: string;
}

/** Returns { card } or { error } (a user-facing message). */
export const validateCardFields = (cardNumber: string, expire: string, cvv: string): { card?: CardFields; error?: string } => {
  const number = cardNumber.replace(/\D/g, '');
  if (!/^\d{15,16}$/.test(number) || !luhn(number)) return { error: 'Please enter a valid card number.' };

  const m = expire.match(/^(\d{2})\/(\d{2})$/);
  if (!m) return { error: 'Please enter the expiry date as MM/YY.' };
  const month = parseInt(m[1], 10);
  const year = 2000 + parseInt(m[2], 10);
  if (month < 1 || month > 12) return { error: 'Expiry month must be between 01 and 12.' };
  const now = new Date();
  if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
    return { error: 'This card has expired.' };
  }
  if (year > now.getFullYear() + 20) return { error: 'Please check the expiry year.' };

  if (!/^\d{3,4}$/.test(cvv)) return { error: 'CVV must be 3 or 4 digits.' };

  return { card: { number, expiryMonth: m[1], expiryYear: m[2], cvv } };
};
