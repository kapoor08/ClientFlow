import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const PREFIX = "cfstripe:v1:";
const FIELDS = new Set(["stripe_product_id", "stripe_monthly_price_id", "stripe_yearly_price_id"]);

export function stripePlanEncryptionKey(value = process.env.STRIPE_PLAN_ENCRYPTION_KEY) {
  if (typeof value !== "string" || !/^[a-fA-F0-9]{64}$/.test(value))
    throw new Error(
      "STRIPE_PLAN_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters.",
    );
  return Buffer.from(value, "hex");
}

function context(field) {
  if (!FIELDS.has(field)) throw new Error("Unsupported Stripe plan ID field.");
  return Buffer.from(`clientflow:plans:${field}:v1`, "utf8");
}

function validId(value, field) {
  context(field);
  const pattern = field === "stripe_product_id" ? /^prod_[A-Za-z0-9_]+$/ : /^price_[A-Za-z0-9_]+$/;
  if (typeof value !== "string" || value.length > 255 || !pattern.test(value))
    throw new Error("Invalid Stripe plan identifier.");
  return value;
}

export function encryptStripePlanId(value, field) {
  if (value == null) return value;
  validId(value, field);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", stripePlanEncryptionKey(), nonce);
  cipher.setAAD(context(field));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return (
    PREFIX +
    [nonce, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(":")
  );
}

export function decryptStripePlanId(value, field) {
  if (value == null) return value;
  // Transitional reads support old rows until the explicit conversion completes.
  if (!value.startsWith("cfstripe:")) return validId(value, field);
  try {
    if (!value.startsWith(PREFIX) || value.length > 600) throw new Error();
    const parts = value.slice(PREFIX.length).split(":");
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)))
      throw new Error();
    const [nonce, tag, ciphertext] = parts.map((part) => Buffer.from(part, "base64url"));
    if (nonce.length !== 12 || tag.length !== 16 || ciphertext.length === 0) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", stripePlanEncryptionKey(), nonce);
    decipher.setAAD(context(field));
    decipher.setAuthTag(tag);
    return validId(
      Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"),
      field,
    );
  } catch {
    throw new Error("Stripe plan ID decryption failed. Check the encryption key and stored data.");
  }
}

/** Validate all ciphertext first; reruns preserve existing encrypted values. */
export function encryptLegacyStripePlanRow(row) {
  return Object.fromEntries(
    [...FIELDS].map((field) => {
      const value = row[field];
      if (value == null) return [field, null];
      const plain = decryptStripePlanId(value, field);
      return [field, value.startsWith(PREFIX) ? value : encryptStripePlanId(plain, field)];
    }),
  );
}
