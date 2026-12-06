/** Months of the capacity calendar: the plan year, as `lev.start`'s domain (1 = Jan 2027). */
const CAL_MONTHS = 12;

/**
 * FTE per month of the plan year of a demand starting in month `start` (index 0 = month 1), and the FTE-months past month
 * 12. The same arithmetic as the domain's `demandSeries` (a test in the server checks the two agree; the solvers do not
 * depend on the domain).
 */
export function demandMonths(d: { total: number; months: number; lag: number }, start: number): { series: number[]; spill: number } {
  const series = new Array<number>(CAL_MONTHS).fill(0);
  const each = d.total / d.months;
  let spill = 0;
  for (let k = 0; k < d.months; k++) {
    const month = start + d.lag + k;
    if (month >= 1 && month <= CAL_MONTHS) series[month - 1] = each;
    else if (month > CAL_MONTHS) spill += each;
  }
  return { series, spill };
}
