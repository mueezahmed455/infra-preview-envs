import { createHash } from "node:crypto";

export const RFC1123_MAX_LENGTH = 63;
const HASH_LENGTH = 8;
const MAX_BASE_LENGTH = RFC1123_MAX_LENGTH - 1 - HASH_LENGTH;
const RFC1123_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Returns true when label conforms to RFC-1123 DNS label syntax (lowercase). */
export function isValidRfc1123Label(label: string): boolean {
  return label.length >= 1 && label.length <= RFC1123_MAX_LENGTH && RFC1123_LABEL_RE.test(label);
}

/**
 * Converts a git branch name into a deterministic RFC-1123 DNS label.
 * Appends an 8-hex-char SHA-256 suffix of the raw trimmed branch so distinct
 * branches that normalize identically (e.g. `feat/foo_bar` vs `feat/foo-bar`)
 * never collide. Always starts with `[a-z]` for RFC-1035/non-numeric edge safety.
 */
export function slugifyBranch(branch: string): string {
  if (typeof branch !== "string") {
    throw new TypeError("branch must be a string");
  }
  const raw = branch.trim();
  if (!raw) {
    throw new TypeError("branch must not be empty");
  }

  const hash = createHash("sha256").update(raw).digest("hex").slice(0, HASH_LENGTH);
  let base = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!base) {
    base = "env";
  } else if (/^[0-9]/.test(base)) {
    base = `p-${base}`;
  }

  if (base.length > MAX_BASE_LENGTH) {
    base = base.slice(0, MAX_BASE_LENGTH).replace(/-+$/g, "");
  }

  return `${base}-${hash}`;
}
