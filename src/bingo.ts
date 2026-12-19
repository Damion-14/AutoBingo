export type Position = [number, number];
export type WinLine = Position[];

export interface WinPattern {
  name: string;
  lines: WinLine[];
}

function row(r: number): WinLine { return [0, 1, 2, 3, 4].map(c => [r, c] as Position); }
function col(c: number): WinLine { return [0, 1, 2, 3, 4].map(r => [r, c] as Position); }
const DIAG_TL_BR: WinLine = [0, 1, 2, 3, 4].map(i => [i, i] as Position);
const DIAG_TR_BL: WinLine = [0, 1, 2, 3, 4].map(i => [i, 4 - i] as Position);

function merge(...lines: WinLine[]): WinLine {
  const seen = new Set<string>();
  const result: WinLine = [];
  for (const line of lines) {
    for (const pos of line) {
      const key = `${pos[0]},${pos[1]}`;
      if (!seen.has(key)) { seen.add(key); result.push(pos); }
    }
  }
  return result;
}

export const PATTERNS: Record<string, WinPattern> = {
  regular: {
    name: 'Regular — any row, column, or diagonal',
    lines: [row(0), row(1), row(2), row(3), row(4), col(0), col(1), col(2), col(3), col(4), DIAG_TL_BR, DIAG_TR_BL],
  },
  T: {
    name: 'T Shape — top row + middle column',
    lines: [merge(row(0), col(2))],
  },
  X: {
    name: 'X Shape — both diagonals',
    lines: [merge(DIAG_TL_BR, DIAG_TR_BL)],
  },
  plus: {
    name: 'Plus/Cross — middle row + middle column',
    lines: [merge(row(2), col(2))],
  },
  corners: {
    name: 'Corners — all 4 corner cells',
    lines: [[[0, 0], [0, 4], [4, 0], [4, 4]]],
  },
  square: {
    name: 'Small Square — 8 cells around the free space',
    lines: [[[1, 1], [1, 2], [1, 3], [2, 1], [2, 3], [3, 1], [3, 2], [3, 3]]],
  },
  frame: {
    name: 'Outer Ring — all 16 border cells',
    lines: [merge(row(0), row(4), col(0), col(4))],
  },
  stamp: {
    name: 'Postage Stamp — any 2×2 corner block',
    lines: [
      [[0, 0], [0, 1], [1, 0], [1, 1]],
      [[0, 3], [0, 4], [1, 3], [1, 4]],
      [[3, 0], [3, 1], [4, 0], [4, 1]],
      [[3, 3], [3, 4], [4, 3], [4, 4]],
    ],
  },
  topstamp: {
    name: 'Top Postage Stamp — either top 2×2 corner block',
    lines: [
      [[0, 0], [0, 1], [1, 0], [1, 1]],
      [[0, 3], [0, 4], [1, 3], [1, 4]],
    ],
  },
  blackout: {
    name: 'Blackout — every cell',
    lines: [[0, 1, 2, 3, 4].flatMap(r => [0, 1, 2, 3, 4].map(c => [r, c] as Position))],
  },
};

function isFreeCell(value: string): boolean {
  return value.toUpperCase().includes('FREE') || value === '';
}

export class BingoCard {
  readonly id: number;
  readonly url: string;
  private cells: string[][];
  private marked: boolean[][];

  // grid is a 5x5 array of cell values scraped from bingobaker.com
  // (e.g. "14", "Free!", etc. — extracted from aria-label "B-14" → "14")
  // url is the unique card URL captured after POST to /play/...
  constructor(id: number, grid: string[][], url: string) {
    this.id = id;
    this.url = url;
    this.cells = grid.map(r => r.map(v => v.trim()));
    this.marked = this.cells.map(r => r.map(v => isFreeCell(v)));
  }

  // value is the raw number string as entered by the caller (e.g. "14")
  mark(value: string): boolean {
    const v = value.trim();
    let found = false;
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if (this.cells[r]![c] === v) {
          this.marked[r]![c] = true;
          found = true;
        }
      }
    }
    return found;
  }

  checkWin(pattern: WinPattern): boolean {
    return pattern.lines.some(line => line.every(([r, c]) => this.marked[r]![c]));
  }

  display(): string {
    const header = '   B    I    N    G    O';
    const rows = this.cells.map((rowCells, r) => {
      const cells = rowCells.map((val, c) => {
        const free = isFreeCell(val);
        const isMarked = this.marked[r]![c];
        const label = free ? 'FR' : val.padStart(2);
        return isMarked ? `[${label}]` : ` ${label} `;
      });
      return '  ' + cells.join('');
    });
    return [`Card #${this.id}`, header, ...rows].join('\n');
  }
}

export { BingoCard as Card };

export class GameSession {
  readonly cards: BingoCard[];
  readonly calledValues: string[] = [];
  private winners = new Set<number>();

  constructor(cards: BingoCard[], readonly pattern: WinPattern) {
    this.cards = cards;
  }

  callValue(value: string): BingoCard[] {
    this.calledValues.push(value);
    for (const card of this.cards) card.mark(value);
    const newWinners: BingoCard[] = [];
    for (const card of this.cards) {
      if (!this.winners.has(card.id) && card.checkWin(this.pattern)) {
        this.winners.add(card.id);
        newWinners.push(card);
      }
    }
    return newWinners;
  }
}
