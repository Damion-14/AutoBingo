import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { chromium, type Browser, type Page } from 'playwright';
import { BingoCard, GameSession, PATTERNS, WinPattern } from './bingo.js';

const BINGO_URL = 'https://bingobaker.com/#67508cc6bd88117f';

const rl = createInterface({ input: stdin, output: stdout });

async function ask(prompt: string): Promise<string> {
  return (await rl.question(prompt)).trim();
}

// Extracts the 5×5 grid from the SVG on the current page.
// BingoBaker renders each cell as <rect data-row="R" data-col="C" aria-label="B-14">.
// The value after the dash is stored: "B-14" → "14", "N-Free!" → "Free!".
async function extractGrid(page: Page): Promise<string[][]> {
  await page.waitForSelector('rect[data-row][data-col]', { timeout: 15000 });

  return page.evaluate((): string[][] => {
    const grid: string[][] = Array.from({ length: 5 }, () => new Array<string>(5).fill(''));
    for (const rect of document.querySelectorAll('rect[data-row][data-col]')) {
      const r = Number(rect.getAttribute('data-row'));
      const c = Number(rect.getAttribute('data-col'));
      if (r < 0 || r > 4 || c < 0 || c > 4) continue;
      const label = rect.getAttribute('aria-label') ?? '';
      const dash = label.indexOf('-');
      grid[r]![c] = dash >= 0 ? label.substring(dash + 1) : label;
    }
    return grid;
  });
}

// How many card pages to generate in parallel. Capped to avoid overwhelming bingobaker.com.
const CONCURRENCY = 100;

async function generateOneCard(browser: Browser, id: number): Promise<BingoCard> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(BINGO_URL, { waitUntil: 'domcontentloaded' });
    await page.click('#disable-me');
    await page.waitForLoadState('networkidle');
    const cardUrl = page.url();
    const grid = await extractGrid(page);
    process.stdout.write(`  Card #${id} done (${cardUrl})\n`);
    return new BingoCard(id, grid, cardUrl);
  } finally {
    await context.close();
  }
}

async function generateCards(count: number): Promise<BingoCard[]> {
  // Headless for generation speed — the winner browser is separate and visible.
  const browser = await chromium.launch({ headless: true });

  // Worker-pool: up to CONCURRENCY tasks run at once; each grabs the next pending id.
  const results: BingoCard[] = new Array(count);
  let next = 0;

  async function worker(): Promise<void> {
    while (next < count) {
      const id = ++next;          // claim an id before any await
      results[id - 1] = await generateOneCard(browser, id);
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(count, CONCURRENCY) }, () => worker())
    );
  } finally {
    await browser.close();
  }

  return results;
}

// Returns the "B-14" style label used in aria-label attributes.
function ariaLabel(value: string): string {
  const n = parseInt(value, 10);
  if (!isNaN(n) && n >= 1 && n <= 75) {
    return `${'BINGO'[Math.min(Math.floor((n - 1) / 15), 4)]}-${n}`;
  }
  return value;
}

// Clicks a single SVG rect by aria-label, using force:true to bypass overlay checks.
async function clickCell(page: Page, selectorOrLabel: string, isPartial = false): Promise<void> {
  const sel = isPartial
    ? `rect[aria-label*="${selectorOrLabel}"]`
    : `rect[aria-label="${selectorOrLabel}"]`;
  const loc = page.locator(sel).first();
  if (await loc.count() > 0) {
    await loc.click({ force: true });
    await page.waitForTimeout(150);
  }
}

// Opens the winning card in a browser, then clicks every called number on it.
async function openAndMarkWinner(card: BingoCard, calledValues: string[]): Promise<void> {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  await page.goto(card.url, { waitUntil: 'networkidle' });
  await page.waitForSelector('rect[data-row][data-col]', { timeout: 10000 });

  // FREE space starts aria-checked="false" — click it first.
  await clickCell(page, 'Free', true);

  // Click called numbers in the order they were called.
  for (const value of calledValues) {
    await clickCell(page, ariaLabel(value));   // e.g. "B-14"
  }

  // Keep browser open so the user can see the marked card.
  page.on('close', () => browser.close().catch(() => {}));
}

async function main() {
  console.log('\n========== BINGO ==========\n');

  console.log('Available game types:');
  for (const [key, p] of Object.entries(PATTERNS)) {
    console.log(`  ${key.padEnd(10)}  ${p.name}`);
  }
  console.log();

  let numCards = 0;
  while (numCards < 1) {
    const input = await ask('How many cards to generate? ');
    numCards = parseInt(input, 10);
    if (isNaN(numCards) || numCards < 1) {
      console.log('  Please enter a positive whole number.\n');
      numCards = 0;
    }
  }

  let pattern: WinPattern | undefined;
  const patternKeys = Object.keys(PATTERNS).join(' / ');
  while (!pattern) {
    const input = (await ask(`Select game type [${patternKeys}]: `)).toLowerCase();
    pattern = PATTERNS[input];
    if (!pattern) console.log(`  Unknown type. Choose from: ${patternKeys}\n`);
  }

  console.log(`\nGenerating ${numCards} card(s) from bingobaker.com...`);
  const cards = await generateCards(numCards);
  const session = new GameSession(cards, pattern);

  console.log(`\nAll cards — game type: "${pattern.name}"\n`);
  for (const card of session.cards) {
    console.log(card.display());
    console.log(`  URL: ${card.url}\n`);
  }

  const called = new Set<string>();
  let continueAfterWin = false;
  console.log('Enter called numbers one by one. Type "q" to quit.\n');

  while (true) {
    const input = await ask('Called number: ');

    if (input.toLowerCase() === 'q') {
      console.log('\nGame ended.');
      break;
    }

    const n = parseInt(input, 10);
    if (isNaN(n) || n < 1 || n > 75) {
      console.log('  Invalid — enter a number between 1 and 75.\n');
      continue;
    }

    const value = String(n);
    if (called.has(value)) {
      console.log(`  ${ariaLabel(value)} was already called.\n`);
      continue;
    }

    called.add(value);
    const winners = session.callValue(value);

    console.log(`  > ${ariaLabel(value)}`);
    console.log(`  Called (${session.calledValues.length}): ${session.calledValues.map(ariaLabel).join(', ')}\n`);

    if (winners.length > 0) {
      const border = '*'.repeat(44);
      for (const card of winners) {
        console.log(border);
        console.log(`***  BINGO!  Card #${card.id} wins after ${session.calledValues.length} calls!  ***`);
        console.log(`***  ${card.url}`);
        console.log(border);
        console.log(card.display());
        console.log();

        // Open the card in the browser and click all called numbers.
        await openAndMarkWinner(card, session.calledValues);
      }

      if (!continueAfterWin) {
        const cont = await ask('Continue calling? (y/n): ');
        console.log();
        if (cont.toLowerCase() !== 'y') {
          console.log('Game ended.');
          break;
        }

        continueAfterWin = true;
        console.log('New winning cards will open automatically. Type "q" to quit.\n');
      }
    }
  }

  rl.close();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
