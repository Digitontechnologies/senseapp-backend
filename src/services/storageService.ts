import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env';

export interface StoredFile {
  relativePath: string;
  absolutePath: string;
  filename: string;
}

function ensureDir(dirPath: string) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export const storageService = {
  init() {
    ensureDir(path.resolve(env.uploadDir));
    ensureDir(path.resolve(env.uploadDir, 'photos'));
    ensureDir(path.resolve(env.uploadDir, 'payments'));
    ensureDir(path.resolve(env.uploadDir, 'branding'));
    ensureDir(path.resolve(env.pdfDir));
    ensureDir(path.resolve(env.pdfDir, 'offer-letters'));
    ensureDir(path.resolve(env.pdfDir, 'certificates'));
  },

  saveBuffer(subDir: string, originalName: string, buffer: Buffer): StoredFile {
    const ext = path.extname(originalName).toLowerCase() || '.bin';
    const filename = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
    const baseDir = subDir.startsWith('pdf:')
      ? path.resolve(env.pdfDir, subDir.replace('pdf:', ''))
      : path.resolve(env.uploadDir, subDir);

    ensureDir(baseDir);
    const absolutePath = path.join(baseDir, filename);
    fs.writeFileSync(absolutePath, buffer);

    const rootType = subDir.startsWith('pdf:') ? 'pdfs' : 'uploads';
    const cleanSub = subDir.replace('pdf:', '');
    const relativePath = `/storage/${rootType}/${cleanSub}/${filename}`;

    return { relativePath, absolutePath, filename };
  },

  resolveAbsolutePath(relativePath: string): string {
    const clean = relativePath.replace(/^\/storage\//, '');
    return path.resolve('./storage', clean);
  },

  exists(relativePath: string): boolean {
    try {
      return fs.existsSync(this.resolveAbsolutePath(relativePath));
    } catch {
      return false;
    }
  },
};
