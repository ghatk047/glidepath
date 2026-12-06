/** WHY-01: values formatted per registry unit (`$M`, `%`, `x`, `#`, `month(s)`, `0/1`). Pure. */

const PERCENT = 100;
const ONE_DECIMAL_BELOW = 100;
const SQUARE_DIGITS = 2;
const ON_THRESHOLD = 0.5;
const GROUP = /\B(?=(\d{3})+(?!\d))/g;

const plain = (x: number, digits: number): string => {
  const f = x.toFixed(digits);
  return f.includes('.') ? f.replace(/\.?0+$/, '') : f;
};
const grouped = (s: string): string => s.replace(GROUP, ',');

/** A magnitude with one decimal under 100, none above; sign dropped. */
export function magnitude(x: number): string {
  const a = Math.abs(x);
  const [int, frac] = (a < ONE_DECIMAL_BELOW ? plain(a, 1) : plain(a, 0)).split('.');
  return frac === undefined ? grouped(int!) : `${grouped(int!)}.${frac}`;
}

/** A value of a variable with unit `unit`, as one short string. */
export function formatValue(unit: string, x: number): string {
  const sign = x < 0 ? '-' : '';
  switch (unit) {
    case '$M':
      return `${sign}$${magnitude(x)}M`;
    case '%':
    case '% of US FTE':
    case '% of US cost':
      return `${plain(x * PERCENT, 1)}%`;
    case 'x':
      return `${plain(x, SQUARE_DIGITS)}x`;
    case 'month':
      return `month ${plain(x, 0)}`;
    case 'months':
      return `${plain(x, 0)} months`;
    case '0/1':
      return x >= ON_THRESHOLD ? 'on' : 'off';
    case '#':
    case '':
      return plain(x, 1);
    default:
      return `${plain(x, SQUARE_DIGITS)} ${unit}`;
  }
}

/** A signed difference: `+$1.1M`, `-4 pts` for a share. */
export function formatDelta(unit: string, d: number): string {
  const sign = d < 0 ? '-' : '+';
  switch (unit) {
    case '$M':
      return `${sign}$${magnitude(d)}M`;
    case '%':
      return `${sign}${plain(Math.abs(d) * PERCENT, 1)} pts`;
    default:
      return `${sign}${formatValue(unit, Math.abs(d))}`;
  }
}
