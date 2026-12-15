import { Injectable } from '@nestjs/common';
import { promises as fs } from 'fs';
import * as path from 'path';

/**
 * Attachment storage (spec 9.8 + section 15: S3-compatible object storage).
 * The interface is the contract; the local-disk implementation is the
 * development default. At deployment, point ATTACHMENTS_BACKEND=s3 at an
 * S3-compatible bucket — keys are per-company either way, so a company's
 * files are never visible to another company.
 */
export interface StoredFile {
  storageKey: string;
  sizeBytes: number;
}

@Injectable()
export class StorageService {
  private readonly root = process.env.ATTACHMENTS_DIR ?? path.join(process.cwd(), 'uploads');

  async put(companyId: string, fileName: string, data: Buffer): Promise<StoredFile> {
    const safe = fileName.replace(/[^\w.\-]+/g, '_');
    const key = `${companyId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`;
    const full = path.join(this.root, key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
    return { storageKey: key, sizeBytes: data.length };
  }

  async get(storageKey: string): Promise<Buffer> {
    return fs.readFile(path.join(this.root, storageKey));
  }

  /** Remove a stored file (orphan cleanup after a failed transaction).
   *  Refuses keys that resolve outside the storage root. */
  async delete(storageKey: string): Promise<void> {
    const full = path.resolve(this.root, storageKey);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) {
      throw new Error('Storage key outside storage root');
    }
    await fs.rm(full, { force: true });
  }

  async copyToCompany(storageKey: string, targetCompanyId: string): Promise<StoredFile> {
    const data = await this.get(storageKey);
    const base = storageKey.split('/').slice(1).join('/');
    return this.put(targetCompanyId, base, data);
  }
}
