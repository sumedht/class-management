import nodemailer from 'nodemailer';
import type { Config } from '../config';

/** Sends a message to the owner's mailbox. The address comes from OWNER_EMAIL, never from a request. */
export type Mailer = (mail: { subject: string; text: string }) => Promise<void>;

/**
 * Null when email is not set up. On a developer's machine without email settings the message is
 * printed in the terminal instead, so the reset flow can be tried on localhost.
 */
export function createMailer(config: Config): Mailer | null {
  if (config.OWNER_EMAIL && config.SMTP_USER && config.SMTP_PASS) {
    const transport = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_PORT === 465,
      // On other ports, refuse to send the password over an unencrypted connection.
      requireTLS: true,
      auth: { user: config.SMTP_USER, pass: config.SMTP_PASS },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    return async ({ subject, text }) => {
      await transport.sendMail({
        from: { name: 'Kshirsagar Admin', address: config.SMTP_USER },
        to: config.OWNER_EMAIL,
        subject,
        text,
      });
    };
  }
  if (config.NODE_ENV === 'development')
    return async ({ subject, text }) => {
      console.log(`\n----- EMAIL (not sent, local only) -----\n${subject}\n\n${text}\n-----\n`);
    };
  return null;
}
