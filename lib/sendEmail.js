import { createTransport } from "nodemailer";

/**
 * Sends one email. Resolves on success and THROWS on failure, so callers can
 * report delivery honestly (wrap in try/catch where email is best-effort).
 */
const sendEmail = async (to, subject, text, html = '') => {
  if (!to) throw new Error('sendEmail: missing recipient');

  const port = Number(process.env.SMTP_PORT) || 587;
  const transporter = createTransport({
    host: process.env.SMTP_HOST,
    port,
    // 465 is implicit TLS; other ports upgrade with STARTTLS.
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  // Without a From header many providers reject the mail or file it as spam.
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER;
  const option = {
    ...(fromAddress ? { from: fromAddress.includes('<') ? fromAddress : `"SingAlong Connect" <${fromAddress}>` } : {}),
    to,
    subject,
  };

  if (html) {
    option.html = html;
  }

  if (text) {
    option.text = text;
  }

  try {
    await transporter.sendMail(option);
    return { ok: true };
  } catch (err) {
    console.error('sendEmail failed:', err?.message || err);
    throw new Error('Email delivery failed');
  }
};

export default sendEmail;
