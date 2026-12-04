import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, type BoardRow } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

function farmPlan(row: BoardRow): string[] {
  const category = (row.category ?? '').toLowerCase();
  const chain = row.chains[0] ?? 'its main chain';
  const capital = row.tvl_usd >= 5_000_000_000 ? 250
    : row.tvl_usd >= 1_000_000_000 ? 150
      : row.tvl_usd >= 100_000_000 ? 100
        : row.tvl_usd >= 10_000_000 ? 50 : 25;
  const age = row.age_days;
  const hold = age === null ? 30 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const fee = chainFee(chain);
  let surface = 'the deposit screen';
  let action = `deposit $${capital} of a supported stable asset`;
  if (category.includes('lend') || category.includes('cdp') || category.includes('collateral')) {
    surface = 'the supply-market screen';
    action = `supply $${capital} of a supported stable asset`;
  } else if (category.includes('dex') || category.includes('yield') || category.includes('leveraged farm')) {
    surface = 'an existing pool page';
    action = `add $${capital} of liquidity to an existing supported pool`;
  } else if (category.includes('bridge')) {
    surface = 'the route form';
    action = `bridge up to $${capital} of a supported stable asset`;
  } else if (category.includes('staking') || category.includes('restak')) {
    surface = 'the validator or delegation page';
    action = `stake up to $${capital} of the chain's supported staking asset`;
  } else if (category.includes('perpetual') || category.includes('derivative')) {
    surface = 'the market and margin screen';
    action = `deposit up to $${capital} of a supported asset as margin, without leverage`;
  } else if (category.includes('prediction')) {
    surface = 'the event-market page';
    action = `fund up to $${capital} and place one small, fully understood market position`;
  } else if (category.includes('curator') || category.includes('allocator')) {
    surface = 'the vault directory';
    action = `deposit up to $${capital} into a supported vault`;
  } else if (category.includes('stable')) {
    surface = 'the mint or redemption flow';
    action = `mint or deposit up to $${capital} of a supported stable asset`;
  } else if (category.includes('rwa')) {
    surface = 'the product or yield dashboard';
    action = `review eligibility, then commit up to $${capital} to a supported yield product`;
  } else if (category.includes('insurance')) {
    surface = 'the coverage marketplace';
    action = `price a coverage policy up to $${capital} before deciding whether to buy`;
  }
  const feeCaveat = `${fee} per transaction; actual fees vary with network congestion and transaction complexity`;
  return [
    `Read ${row.name}'s official docs, then locate ${surface} on ${chain}; verify supported assets, eligibility, fees and risks before connecting a wallet. Cost: no cost to read. Time: 5 minutes.`,
    `On ${chain}, use ${surface} to ${action}; confirm the asset and transaction in the official app before signing. Cost: $${capital} of capital at risk plus ${fee}. Time: about 15 minutes.`,
    `Review the position and its fees in ${row.name}'s official app weekly; repeat the category action only while the product and exposure still suit you. Cost: about ${feeCaveat}, plus any product fees. Time: 5-10 minutes weekly.`,
    `If still suitable, keep the position for up to ${hold} days and review exposure weekly; this is a planning window, not a protocol requirement or a guarantee of rewards. Cost: up to $${capital} remains exposed; exit costs may apply. Time: ${hold} days.`,
    `Check ${row.name}'s official announcements and app for actual reward terms and eligibility; do not assume points, an airdrop or a future token is promised. Cost: no cost to check; never pay an unsolicited claim fee. Time: 5 minutes.`,
    `Log the wallet, transactions, fees and position size; when you stop, unwind through the official product surface and verify the resulting balance. Cost: about ${fee} to exit; market or product losses can exceed fees. Time: 10 minutes to log and exit.`,
  ];
}

function chainFee(chain: string): string {
  const normalized = chain.toLowerCase();
  if (normalized.includes('ethereum')) return '$5-$20 gas';
  if (['base', 'arbitrum', 'optimism', 'polygon', 'solana', 'bnb', 'avalanche', 'sui', 'aptos', 'zksync', 'scroll']
    .some((name) => normalized.includes(name))) return '$0.10-$2 gas';
  return '$1-$8 network fees';
}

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
  const plans = new Map<string, string[]>();
  for (const row of board) {
    row.farm_steps = farmPlan(row);
    plans.set(row.slug, row.farm_steps);
  }
  for (const row of radar.rows) row.farm_steps = plans.get(row.slug)!;
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(issue);

  const outputDir = resolve(output);
  const repoDir = dirname(fileURLToPath(import.meta.url));
  mkdirSync(outputDir, { recursive: true });

  writeFileSync(join(outputDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(
    join(outputDir, 'data.js'),
    `${dataScript(radar)}window.BOARD=${JSON.stringify({ rows: board })};\n`,
  );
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
