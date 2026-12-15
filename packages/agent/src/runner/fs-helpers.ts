import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

function writeAllBytes(fd: number, data: Buffer): void {
  let offset = 0;
  while (offset < data.length) {
    const written = writeSync(fd, data, offset, data.length - offset);
    if (written <= 0) {
      throw new Error("Short write while flushing temporary file.");
    }
    offset += written;
  }
}

/**
 * Atomically writes `content` to `targetPath` via a sibling temporary file and
 * `fsyncSync` without creating a `.bak` sibling file (ideal for user Markdown
 * note folders so directories stay clutter-free).
 *
 * Complexity: Time `O(N)` in content byte length, Space `O(N)`.
 *
 * @param targetPath Destination filesystem path.
 * @param content UTF-8 text payload to persist.
 * @throws {Error} If `targetPath` is blank or any filesystem operation fails.
 */
export function writeFileAtomicallyClean(
  targetPath: string,
  content: string,
): void {
  const cleanTarget = targetPath.trim();
  if (cleanTarget.length === 0 || cleanTarget.includes("\0")) {
    throw new Error("Target file path must be non-empty without NUL bytes.");
  }

  mkdirSync(dirname(cleanTarget), { recursive: true });

  const suffix = randomUUID();
  const tempPath = `${cleanTarget}.tmp-${suffix}`;
  const payload = Buffer.from(content, "utf8");

  try {
    const fd = openSync(tempPath, "wx", 0o644);
    try {
      writeAllBytes(fd, payload);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tempPath, cleanTarget);
  } catch (error: unknown) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}
