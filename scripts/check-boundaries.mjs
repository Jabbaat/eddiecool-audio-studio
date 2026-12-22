import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = resolve(root, 'src');

function collectTsFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectTsFiles(full, out);
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

const IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

export function checkBoundaries() {
  const files = collectTsFiles(srcRoot);
  const violations = [];

  for (const file of files) {
    const rel = relative(srcRoot, file).replace(/\\/g, '/');
    const code = readFileSync(file, 'utf8');
    const imports = [];
    for (const match of code.matchAll(IMPORT_RE)) {
      imports.push(match[1]);
    }

    for (const spec of imports) {
      if (!spec.startsWith('.')) continue;
      const resolved = relative(srcRoot, resolve(dirname(file), spec)).replace(/\\/g, '/');

      // Rule 1: src/core/* may never import from modules/, ui/, or native/
      if (rel.startsWith('core/')) {
        if (
          resolved.startsWith('modules/') ||
          resolved.startsWith('ui/') ||
          resolved.startsWith('native/')
        ) {
          violations.push(`${rel} mag niet importeren uit ${resolved}`);
        }
      }

      // Rule 2: modules/<name>/* may never import from another module modules/<other>/*
      const modMatch = rel.match(/^modules\/([^/]+)\//);
      if (modMatch) {
        const ownMod = modMatch[1];
        const targetModMatch = resolved.match(/^modules\/([^/]+)(?:\/|$)/);
        if (targetModMatch && targetModMatch[1] !== ownMod) {
          violations.push(
            `Module '${ownMod}' (${rel}) mag niet direct importeren uit module '${targetModMatch[1]}' (${resolved})`,
          );
        }
      }
    }
  }

  return { filesChecked: files.length, violations };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkBoundaries();
  if (result.violations.length > 0) {
    console.error('Module-scheidingsfouten gevonden:');
    for (const v of result.violations) console.error('  -', v);
    process.exit(1);
  }
  console.log(`Module-scheiding OK (${result.filesChecked} bestanden gecontroleerd, 0 overtredingen).`);
}
