import { Resend } from "resend";
import { createHash } from "node:crypto";

let _resend: Resend | null = null;

function getResend(): Resend {
  if (!_resend) {
    const key = process.env.RESEND_API_KEY;
    if (!key) {
      throw new Error(
        "[Resend] RESEND_API_KEY is not set. Configure it or provide EmailJS credentials.",
      );
    }
    _resend = new Resend(key);
  }
  return _resend;
}

type TransactionalEmailInput = {
  to: string;
  subject: string;
  html: string;
  idempotencyKey?: string;
};

export async function sendTransactionalEmailViaResend(input: TransactionalEmailInput) {
  const from = process.env.EMAIL_FROM ?? "noreply@client-flow.in";
  const resend = getResend();

  const message = {
    from,
    to: input.to,
    subject: input.subject,
    html: input.html,
  };
  const { error } = input.idempotencyKey
    ? await resend.emails.send(message, {
        idempotencyKey: createHash("sha256").update(input.idempotencyKey).digest("hex"),
      })
    : await resend.emails.send(message);

  if (error) {
    throw new Error(`[Resend] Email delivery failed: ${error.message}`);
  }

  return { delivered: true, reason: null };
}
