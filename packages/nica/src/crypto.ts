const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** 256 bits of randomness, in the format PKCE requires for a code verifier (RFC 7636 §4.1). */
export const randomToken = (): string => toBase64Url(randomBytes(32));

export const sha256 = async (value: string): Promise<string> =>
  toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));

/* -------------------------------------------------------------------------- */
/*                                Sealed values                               */
/* -------------------------------------------------------------------------- */

// A sealed value is base64url(salt | iv | AES-256-GCM ciphertext), with a key derived from secret, salt and purpose.
const SALT_LENGTH = 16;
const IV_LENGTH = 12;

/** The purpose is part of the key: a value sealed for one purpose can never be opened for another. */
async function deriveKey(secret: string, salt: BufferSource, purpose: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: encoder.encode(`nica:${purpose}`) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export type Sealed<T extends object> = T & {
  /** Issued-at, Unix timestamp in seconds. */
  iat: number;
  /** Expiry, Unix timestamp in seconds. */
  exp: number;
};

export const now = (): number => Math.floor(Date.now() / 1000);

/** Encrypts and authenticates `data`, which expires after `maxAge` seconds. */
export async function seal(data: object, secret: string, purpose: string, maxAge: number, iat = now()): Promise<string> {
  const plaintext = encoder.encode(JSON.stringify({ ...data, iat, exp: now() + maxAge }));

  const salt = randomBytes(SALT_LENGTH);
  const iv = randomBytes(IV_LENGTH);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await deriveKey(secret, salt, purpose), plaintext);

  const sealed = new Uint8Array(SALT_LENGTH + IV_LENGTH + ciphertext.byteLength);
  sealed.set(salt);
  sealed.set(iv, SALT_LENGTH);
  sealed.set(new Uint8Array(ciphertext), SALT_LENGTH + IV_LENGTH);
  return toBase64Url(sealed);
}

/** Opens a sealed value with the first secret that fits. Returns `null` if it is invalid or expired. */
export async function unseal<T extends object>(value: string, secrets: readonly string[], purpose: string): Promise<Sealed<T> | null> {
  for (const secret of secrets) {
    try {
      const bytes = fromBase64Url(value);
      const key = await deriveKey(secret, bytes.subarray(0, SALT_LENGTH), purpose);
      const iv = bytes.subarray(SALT_LENGTH, SALT_LENGTH + IV_LENGTH);
      const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.subarray(SALT_LENGTH + IV_LENGTH));
      const data = JSON.parse(decoder.decode(plaintext)) as Sealed<T>;
      return data.exp > Date.now() / 1000 ? data : null;
    } catch {
      // Not base64, tampered with, or sealed with another secret or purpose.
    }
  }
  return null;
}
