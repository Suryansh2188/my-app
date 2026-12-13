import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { bad, notFound } from '../util.js';

const DIR = path.resolve(process.env.UPLOAD_DIR || 'uploads');
mkdirSync(DIR, { recursive: true });

// Type is decided by the file's first bytes, not by what the client claims.
const TYPES = [
  { ext: '.jpg', magic: [0xff, 0xd8, 0xff] },
  { ext: '.png', magic: [0x89, 0x50, 0x4e, 0x47] },
  { ext: '.pdf', magic: [0x25, 0x50, 0x44, 0x46] },
];

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file');

export async function saveUpload(file, allowed = ['.jpg', '.png', '.pdf']) {
  if (!file) throw bad('Attach a file');
  const type = TYPES.find((t) => t.magic.every((b, i) => file.buffer[i] === b));
  if (!type || !allowed.includes(type.ext)) throw bad(`Allowed file types: ${allowed.join(', ')}`);
  const name = randomUUID() + type.ext;
  await writeFile(path.join(DIR, name), file.buffer);
  return name;
}

export function sendFile(res, name) {
  if (!name) throw notFound('No file uploaded');
  res.sendFile(path.join(DIR, path.basename(name)));
}
