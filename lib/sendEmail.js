import { createTransport } from "nodemailer";

/**
 * Sends one email. Resolves on success and THROWS on failure, so callers can
 * report delivery honestly (wrap in try/catch where email is best-effort).
 */
const sendEmail = async (to, subject, text, html = '') => {
  if (!to) throw new Error('sendEmail: missing recipient');

  const transporter = createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  const option = {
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
