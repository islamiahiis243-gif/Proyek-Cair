import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Memuat pasangan KEY=VALUE dari file .env lokal tanpa mencetak nilai rahasia.
 */
function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const dotEnv = loadDotEnv(path.join(rootDir, '.env'));
const childEnv = { ...process.env };

for (const key of ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'SUPABASE_PROJECT_ID']) {
  if (!childEnv[key] && dotEnv[key]) {
    childEnv[key] = dotEnv[key];
  }
}

const rawArgs = process.argv.slice(2);
let forwardArgs = rawArgs;

// Jalan pintas `npm run sb -- link` otomatis memakai SUPABASE_PROJECT_ID dari .env
if (rawArgs[0] === 'link' && !rawArgs.includes('--project-ref') && childEnv.SUPABASE_PROJECT_ID) {
  forwardArgs = ['link', '--project-ref', childEnv.SUPABASE_PROJECT_ID, ...rawArgs.slice(1)];
  if (!forwardArgs.includes('--yes')) forwardArgs.push('--yes');
}

// Pagar keamanan: cegah `db reset` terhadap database remote/produksi tanpa sadar
if (
  rawArgs.includes('db') &&
  rawArgs.includes('reset') &&
  rawArgs.some((a) => a === '--remote' || a.startsWith('--remote=') || a === '--linked')
) {
  console.error(
    '[Keamanan Proyek Cair] Diblokir: `supabase db reset` terhadap database remote dapat merusak data nyata tenant. Gunakan `migration new` + `db push` non-destruktif.'
  );
  process.exit(1);
}

const supabaseJs = path.join(rootDir, 'node_modules', 'supabase', 'dist', 'supabase.js');

const res = fs.existsSync(supabaseJs)
  ? spawnSync(process.execPath, [supabaseJs, ...forwardArgs], {
      cwd: rootDir,
      env: childEnv,
      stdio: 'inherit',
      shell: false,
    })
  : spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--no-install', 'supabase', ...forwardArgs], {
      cwd: rootDir,
      env: childEnv,
      stdio: 'inherit',
      shell: false,
    });

process.exit(res.status ?? 1);
