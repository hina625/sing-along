// Turns card fields into a one-time Authorize.Net token in the browser
// (Accept.js), so the card number and CVV go straight to Authorize.Net and
// never reach our server. Routes take the token as `opaqueData`.
import type { CardFields } from './cardValidation';

interface PaymentConfig {
  mode: 'token' | 'direct';
  apiLoginId: string;
  clientKey: string;
  acceptJsUrl: string;
}

interface AcceptResponse {
  opaqueData?: { dataDescriptor: string; dataValue: string };
  messages: { resultCode: 'Ok' | 'Error'; message: { code: string; text: string }[] };
}

type AcceptJs = { dispatchData: (data: unknown, cb: (r: AcceptResponse) => void) => void };
const acceptJs = () => (window as unknown as { Accept?: AcceptJs }).Accept;

export type CardToken = {
  cardLast4: string;
  cardExpiry: string;
} & (
  | { opaqueData: { dataDescriptor: string; dataValue: string } }
  // 'direct' mode (no public client key on the server): card fields go to our routes.
  | { cardNumber: string; expiryMonth: string; expiryYear: string; cvv: string }
);

/** Same shape as an axios error, so the forms' existing error toasts show the message. */
class TokenizeError extends Error {
  response: { data: { message: string } };
  constructor(message: string) {
    super(message);
    this.response = { data: { message } };
  }
}

let configPromise: Promise<PaymentConfig> | null = null;
let scriptPromise: Promise<void> | null = null;

function loadConfig(): Promise<PaymentConfig> {
  if (!configPromise) {
    configPromise = fetch('/api/v1/payment/config')
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok || (j?.mode !== 'direct' && !j?.clientKey)) throw new TokenizeError(j?.message || 'Card payments are not available right now.');
        return j as PaymentConfig;
      })
      .catch((e) => {
        configPromise = null; // let the next attempt retry
        throw e;
      });
  }
  return configPromise;
}

function loadAccept(url: string): Promise<void> {
  if (acceptJs()) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.charset = 'utf-8';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        scriptPromise = null;
        s.remove();
        reject(new TokenizeError('Could not reach our payment processor. Check your connection and try again.'));
      };
      document.head.appendChild(s);
    });
  }
  return scriptPromise;
}

/** Load Accept.js ahead of time (call when the form appears). Errors surface on submit. */
export function preloadCardTokenizer(): void {
  loadConfig().then((c) => (c.mode === 'direct' ? undefined : loadAccept(c.acceptJsUrl))).catch(() => {});
}

export async function tokenizeCard(card: CardFields): Promise<CardToken> {
  const config = await loadConfig();
  const hints = { cardLast4: card.number.slice(-4), cardExpiry: `${card.expiryMonth}/${card.expiryYear}` };
  if (config.mode === 'direct') {
    return { ...hints, cardNumber: card.number, expiryMonth: card.expiryMonth, expiryYear: card.expiryYear, cvv: card.cvv };
  }
  await loadAccept(config.acceptJsUrl);
  const accept = acceptJs();
  if (!accept) throw new TokenizeError('Could not reach our payment processor. Please try again.');

  const res = await new Promise<AcceptResponse>((resolve) => {
    accept.dispatchData(
      {
        authData: { clientKey: config.clientKey, apiLoginID: config.apiLoginId },
        cardData: { cardNumber: card.number, month: card.expiryMonth, year: card.expiryYear, cardCode: card.cvv },
      },
      resolve,
    );
  });
  if (res.messages?.resultCode !== 'Ok' || !res.opaqueData) {
    const msg = res.messages?.message?.[0]?.text;
    throw new TokenizeError(msg ? `${msg}` : 'Please check your card details.');
  }
  return { ...hints, opaqueData: res.opaqueData };
}
