import { randomBytes, randomUUID } from "node:crypto";

const JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I — easy to read aloud

/** A short code a phone types in by hand — not a security boundary, just a room key. */
export function generateJoinCode(length = 4): string {
  const bytes = randomBytes(length);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
  }
  return code;
}

export function generateId(): string {
  return randomUUID();
}
