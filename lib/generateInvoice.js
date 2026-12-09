const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const SUPPORT_EMAIL = 'info@hgsingalong.com';

/**
 * HTML receipt for a plan payment that has ALREADY been charged.
 * Nothing is due: this is proof of payment, not a bill.
 *
 * generateInvoice(paidAt, amount, activeUntil, name, email, note?, { planTitle, billing, transactionId, cardLast4 }?)
 * All values are escaped.
 */
export const generateInvoice = (date, amount, expireDate, username, email, note = '', details = {}) => {
    const money = Number(amount);
    const amountText = Number.isFinite(money) ? money.toFixed(2) : esc(amount);
    const row = (label, value) => (value
        ? `<tr><td style="padding:6px 0;color:#5B6B85;">${label}</td><td style="padding:6px 0;text-align:right;color:#0B1C47;font-weight:600;">${value}</td></tr>`
        : '');
    const plan = details.planTitle ? `${esc(details.planTitle)} plan${details.billing ? ` (${esc(details.billing)})` : ''}` : 'Plan subscription';
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment receipt</title></head>
<body style="margin:0;background:#F5F8FD;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F8FD;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #E2EAF6;border-radius:16px;padding:28px;">
        <tr><td>
          <p style="margin:0;font-size:13px;letter-spacing:1px;text-transform:uppercase;color:#E9A21B;font-weight:700;">SingAlong Connect</p>
          <h1 style="margin:8px 0 4px;font-size:22px;color:#0B1C47;">Payment received</h1>
          <p style="margin:0 0 20px;color:#2B3A55;font-size:15px;">Thank you${username && username.trim() ? `, ${esc(username.trim())}` : ''}. This is your receipt. Nothing more is due.</p>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;border-top:1px solid #E2EAF6;border-bottom:1px solid #E2EAF6;">
            ${row('Item', plan)}
            ${row('Amount paid', `$${amountText} USD`)}
            ${row('Paid on', esc(date))}
            ${row('Plan active until', esc(expireDate))}
            ${row('Card', details.cardLast4 ? `•••• ${esc(details.cardLast4)}` : '')}
            ${row('Transaction ID', esc(details.transactionId))}
            ${row('Billed to', esc(email))}
          </table>
          ${note ? `<p style="margin:20px 0 0;color:#2B3A55;font-size:14px;line-height:1.5;">${esc(note)}</p>` : ''}
          <p style="margin:20px 0 0;color:#5B6B85;font-size:13px;line-height:1.5;">Payments are processed securely by Authorize.Net. Questions about this payment? Email <a href="mailto:${SUPPORT_EMAIL}" style="color:#0B1C47;">${SUPPORT_EMAIL}</a> and include your transaction ID.</p>
          <p style="margin:16px 0 0;color:#9AA6BA;font-size:12px;">SingAlong Connect by Hallelujah Gospel Globally</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
};
