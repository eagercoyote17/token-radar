import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function readArguments(args: string[]): { input: string; output: string } {
  let input: string | undefined;
  let output: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const option = args[i];
    if (option !== '--input' && option !== '--output') {
      throw new Error(`unexpected argument: ${option}`);
    }

    const value = args[++i];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${option} requires a path`);
    }
    if (option === '--input') {
      if (input !== undefined) throw new Error('--input may only be specified once');
      input = value;
    } else {
      if (output !== undefined) throw new Error('--output may only be specified once');
      output = value;
    }
  }

  const resolvedInput = input ?? join(process.env.MAKEFUN_INPUT_DIR ?? '/input', 'snapshot.json');
  const resolvedOutput = output ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  return { input: resolvedInput, output: resolvedOutput };
}

function main(): void {
  const { input, output } = readArguments(process.argv.slice(2));
  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(issue);

  const outputDir = resolve(output);
  const repoDir = dirname(fileURLToPath(import.meta.url));
  mkdirSync(outputDir, { recursive: true });

  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outputDir, 'data.js'), dataScript(radar));
  cpSync(join(repoDir, 'dashboard'), join(outputDir, 'dashboard'), { recursive: true });
  cpSync(join(repoDir, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
  writeFileSync(
    join(outputDir, 'dossier.json'),
    buildDossier(outputDir, { text_max_bytes: 65_536 }),
  );

  console.log(
    `token radar: ${snapshot.protocols.length} protocols, ${radar.watchlist_size} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)`,
  );
  console.log(
    `token radar: wrote ${join(outputDir, 'board.json')}, ${join(outputDir, 'data.js')}, ${join(outputDir, 'dashboard')}/, ${join(outputDir, 'screenshots')}/, ${join(outputDir, 'dossier.json')}`,
  );
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`token radar: ${message}`);
  process.exitCode = 1;
}
