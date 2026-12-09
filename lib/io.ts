// I/O and gate self-checks for GIO TOKEN LAUNCH RADAR (Node 22, standard library only).
// The model itself lives in dashboard/model.js so the page and this program run the same code.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name value or --name=value from argv, else the fallback. */
export function arg(argv: string[], name: string, fallback: string): string {
  const at = argv.indexOf('--' + name);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const eq = argv.find((a) => a.startsWith('--' + name + '='));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

/** Parse the snapshot text; a broken file becomes an empty snapshot the model reports on, never a crash. */
export function readSnapshot(text: string): { snap: unknown; error: string | null } {
  try {
    const snap = JSON.parse(text);
    if (!snap || typeof snap !== 'object' || !Array.isArray((snap as { protocols?: unknown }).protocols)) return { snap: { protocols: [], watchlist: [] }, error: 'snapshot has no protocols array' };
    return { snap, error: null };
  } catch (e) {
    return { snap: { protocols: [], watchlist: [] }, error: 'snapshot is not JSON: ' + (e as Error).message };
  }
}

export interface GateRow { slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[] }

/** The scorer's board rules (board_file, sorted_by_value, coverage, farm_steps), checked before writing. */
export function gateIssue(rows: GateRow[], slugs: Set<string>, watchlist: string[]): string | null {
  if (rows.length < 100 || rows.length > 4000) return rows.length + ' rows; the gate takes 100 to 4000';
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!/^\S{1,128}$/.test(r.slug) || !slugs.has(r.slug)) return 'row ' + i + ': slug ' + r.slug + ' is not a snapshot protocol';
    if (seen.has(r.slug)) return 'duplicate slug ' + r.slug;
    seen.add(r.slug);
    if (!r.name) return r.slug + ': empty name';
    if (r.rank !== i + 1) return r.slug + ': rank ' + r.rank + ' where ' + (i + 1) + ' was due';
    const v = r.implied_value_usd;
    if (!Number.isInteger(v) || v < 1 || v > 1e14) return r.slug + ': implied value ' + v + ' is not a whole positive dollar amount';
    if (i > 0 && v > rows[i - 1]!.implied_value_usd) return r.slug + ': value rises with rank';
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return r.slug + ': ' + r.farm_steps.length + ' farm steps';
    for (const s of r.farm_steps) { const n = s.trim().length; if (n < 20 || n > 600) return r.slug + ': a farm step of ' + n + ' characters'; }
  }
  if (rows.length > 1 && rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) return 'every implied value is the same';
  const missing = watchlist.filter((w) => slugs.has(w) && !seen.has(w));
  return missing.length ? 'watchlist not covered: ' + missing.join(', ') : null;
}

/** Copy a directory's regular files (no dot-names) into another; returns the names copied, sorted. */
export function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}
