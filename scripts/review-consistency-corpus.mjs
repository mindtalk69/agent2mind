#!/usr/bin/env node
// Runs src/review-gate.mjs consistent() over every review report + verdict pair found in the project's
// worktrees and prints the ones that fail, one per line, then a total. Read-only.
// Usage: node scripts/review-consistency-corpus.mjs [worktreeRoot] > list.txt
import fs from 'node:fs';
import path from 'node:path';
import { consistent } from '../src/review-gate.mjs';

const root = process.argv[2] || '/home/orca/projects/.worktrees/agent2mind';
const seen = new Set();
let total = 0;
const failed = [];
for (const d of fs.existsSync(root) ? fs.readdirSync(root) : []) {
  const dir = path.join(root, d, 'tasks/reviews');
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.verdict.json') || seen.has(f)) continue;
    const md = path.join(dir, f.replace(/\.verdict\.json$/, '.md'));
    if (!fs.existsSync(md)) continue;
    let verdict;
    try { verdict = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    seen.add(f);
    total++;
    if (!consistent(fs.readFileSync(md, 'utf8'), verdict)) failed.push(f);
  }
}
for (const f of failed.sort()) console.log(f);
console.log(`# total ${total} inconsistent ${failed.length}`);
