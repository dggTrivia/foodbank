import { readFileSync } from 'node:fs';
import { parseBatch } from '../src/imports.ts';

try {
  const recipes = parseBatch(readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, ''));
  process.stdout.write(JSON.stringify(recipes));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
