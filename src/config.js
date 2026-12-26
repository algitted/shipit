import { readFileSync } from 'node:fs';

// Prefer NAME_FILE (a mounted secret) over NAME (a plain environment variable).
export function readSecret(name, env = process.env) {
  const file = env[`${name}_FILE`];
  const value = (file ? readFileSync(file, 'utf8') : env[name] ?? '').trim();
  if (!value) throw new Error(`Missing secret: set ${name}_FILE or ${name}`);
  return value;
}
