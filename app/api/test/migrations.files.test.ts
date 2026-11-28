import { describe, it, expect } from 'vitest';
import { listMigrationFiles } from '../src/migrate.js';

describe('migration files', () => {
  it('are numbered 001, 002, ... without gaps or duplicates', async () => {
    const files = await listMigrationFiles();
    expect(files.length).toBeGreaterThanOrEqual(2);
    files.forEach((f, i) => {
      expect(f.slice(0, 3)).toBe(String(i + 1).padStart(3, '0'));
    });
  });
});
