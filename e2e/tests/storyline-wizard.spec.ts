import { config } from '@glidepath/int';
import { fmt } from '@glidepath/ui/format';
import type { Page } from '@playwright/test';
import { WZ, expectedInYear, registryVariable } from '../src/wizard';
import { expect, goldenOf, test } from './fixtures';

/**
 * WIZ-11 (plan §7.2): the wizard segment of the demo, which replaces beats 4 to 6 when the MD wants to
 * build rather than watch (`docs/ux/06_walkthrough_narrative.md` "Wizard segment"). It follows the
 * narrative step by step on a clean scenario C: the tour's `wizard` card, Cloud FinOps (L11) off and on with the
 * Result step's tape following, Software (L10) shelfware moved and put back in the Lever studio (UAT-07: the one
 * editor of a lever, linked from Tune), outside funding moved and restored, then the Result step at C's golden
 * values. UAT-07 moved Find a path out of Build to Path. Expected numbers: `golden_results.json` and the registry,
 * through the UI's `fmt`.
 *
 * The tour cards that introduce the screen are their own test (they use the `?tour=wizard` deep link).
 *
 * Runs in the storyline config (`pnpm e2e:storyline -- --trace off`).
 */

const SHELF = 'lev.L10.shelf';
const OUTSIDE = 'g.ot_out_share';

const tape = (page: Page, term: string) => page.locator(WZ.tapeValue(term)).first();
const tapeNumber = async (page: Page, term: string): Promise<number> =>
  Number(await tape(page, term).getAttribute('data-value'));
const range = (page: Page, id: string) =>
  page.getByRole('slider', { name: registryVariable(id).label, exact: true }).first();
const onStep = (page: Page, n: number) =>
  expect(page.locator(WZ.stepButton(n))).toHaveAttribute('aria-current', 'step');

test.describe('Demo storyline: wizard segment (QA-05, WIZ-11; UAT-03/07)', () => {
  test('wizard_alt_beats_04_to_06_build_a_plan_and_read_it_on_the_result_step', async ({ browser, stack }) => {
    test.setTimeout(240_000);
    const presetC = stack.presets.get('C')!.id;
    const shelf = registryVariable(SHELF);
    const outside = registryVariable(OUTSIDE);
    const page = await browser.newPage();
    await stack.signInPage(page);
    try {
      await page.goto(`/${config.tenant}/${presetC}/wizard`);
      await expect(page.locator(WZ.step(1))).toBeVisible();

      // Step 1 Levers: Cloud FinOps (L11) off, the result's in-year drops; on, it comes back
      await onStep(page, 1);
      const totIy = goldenOf('C', 'res.tot_iy');
      const finops = () => page.locator(WZ.leverRow).filter({ has: page.locator(WZ.lever('L11')) });
      await finops().getByRole('switch').click();
      await expect(finops().getByRole('switch')).not.toBeChecked();
      await page.locator(WZ.stepButton(4)).click();
      await expect.poll(() => tapeNumber(page, 'inyear')).toBeCloseTo(expectedInYear('C', totIy, ['L11']), 0);
      await page.locator(WZ.stepButton(1)).click();
      await finops().getByRole('switch').click();
      await expect(finops().getByRole('switch')).toBeChecked();

      // Step 2 Tune: Software (L10) read out here, tuned in the Lever studio: shelfware moved and put back
      await page.locator(WZ.next).click();
      await onStep(page, 2);
      await page.locator(`.gp-wz-chosen ${WZ.lever('L10')}`).click();
      const detail = page.locator(WZ.leverDetail('L10'));
      await expect(detail).toBeVisible();
      await detail.locator(WZ.studio).click();
      await expect(page).toHaveURL(/\/levers\?lever=L10/);
      const iy = page.locator('[data-lever-detail="L10"] .gp-lv-kpi[data-hero] [data-value]').first();
      const iy0 = Number(await iy.getAttribute('data-value'));
      const slider = range(page, SHELF);
      const home = Number(await slider.inputValue());
      await slider.focus();
      for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
      await expect.poll(async () => Number(await iy.getAttribute('data-value'))).toBeGreaterThan(iy0);
      expect(Number(await slider.inputValue())).toBeGreaterThan(home);
      for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft');
      await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(home, 9);
      await expect.poll(async () => Number(await iy.getAttribute('data-value'))).toBeCloseTo(iy0, 3);
      expect(shelf.step).toBeGreaterThan(0);

      // Step 3 Policy: outside funding moved and restored; at the default share outside equals on-IT
      await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Build', exact: true }).click();
      await page.locator(WZ.stepButton(3)).click();
      await onStep(page, 3);
      await expect(page.locator('[data-testid="wizard-funding"] [data-node="res.tot_ot_out"]')).toContainText(
        fmt.money(goldenOf('C', 'res.tot_ot_all') - goldenOf('C', 'res.tot_ot_it')),
      );
      const out = range(page, OUTSIDE);
      const start = Number(await out.inputValue());
      const dir = start + outside.step! <= outside.max! ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
      await out.focus();
      await page.keyboard.press(dir[0]!);
      await expect.poll(async () => Number(await out.inputValue())).not.toBeCloseTo(start, 9);
      await page.keyboard.press(dir[1]!);
      await expect.poll(async () => Number(await out.inputValue())).toBeCloseTo(start, 9);

      // Step 4 Result: everything restored, the plan reads C's golden values; the solver is on Path (UAT-07)
      await page.locator(WZ.next).click();
      await onStep(page, 4);
      await expect(page.locator(WZ.next)).toHaveCount(0);
      await expect.poll(() => tapeNumber(page, 'inyear')).toBeCloseTo(totIy, 3);
      await expect.poll(() => tapeNumber(page, 'onetime')).toBeCloseTo(goldenOf('C', 'res.tot_ot_it'), 3);
      await expect(tape(page, 'net')).toHaveText(fmt.money(goldenOf('C', 'res.net')));
      await expect(page.getByRole('button', { name: 'Find a path' })).toHaveCount(0);
    } finally {
      await page.close();
    }
  });

  // The tour's `wizard` card introduces the screen (narrative: `…/wizard?tour=wizard`); UAT-07 dropped `optimize`.
  test('wizard_alt_tour_card_wizard_introduces_the_build_screen', async ({ browser, stack }) => {
    const presetC = stack.presets.get('C')!.id;
    const page = await browser.newPage();
    await stack.signInPage(page);
    try {
      await page.goto(`/${config.tenant}/${presetC}/wizard?tour=wizard`);
      await expect(page.locator('[data-tour][data-tour-step="wizard"]')).toBeAttached();
      await expect(page.locator(WZ.stepper)).toBeVisible();
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('[data-tour][data-tour-step="restart"]')).toBeAttached();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-tour-step]')).toHaveCount(0);
    } finally {
      await page.close();
    }
  });
});
