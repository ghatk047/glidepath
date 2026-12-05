import { config } from '@glidepath/int';
import { fmt } from '@glidepath/ui/format';
import type { Page } from '@playwright/test';
import {
  STEP_LABELS,
  WZ,
  expectedInYear,
  leverSliders,
  numberIn,
  registryVariable,
} from '../src/wizard';
import { edits } from './cockpit';
import { expect, goldenOf, test } from './fixtures';

/**
 * WIZ-11: the Build wizard in a browser against the compose stack (`docs/ux/07_wizard_tour_plan.md` §3, §7.2).
 * Black box like the G9 smoke: signed in through the INT magic link, every expected number read from the
 * spec bundle (`golden_results.json`, `solver_demo_results.json`, `variables.json`) and formatted with the
 * UI's own `fmt`. Each test opens the wizard on the locked preset C itself, so a failing one does not hide
 * the next; an edit forks `Custom (from C)` like in the room.
 *
 * `INT_COMPOSE_PROJECT=<project> pnpm e2e:wizard -- --trace off`.
 *
 * UAT-03: the tape (money headline) is on the Result step only. UAT-07: a lever is tuned in the Lever studio
 * (Tune links there) and the solver moved to Path, so the optimizer checks of this spec went with it.
 */

const SHELF = 'lev.L10.shelf';
const OUTSIDE = 'g.ot_out_share';
const ANY_EDITS = /^[1-9]\d* edits?: open changeset$/;

async function openWizard(page: Page, scenario: string, search = ''): Promise<void> {
  await page.goto(`/${config.tenant}/${scenario}/wizard${search}`);
  await expect(page.locator(WZ.module)).toBeVisible();
  await expect(page.locator(WZ.step(1))).toBeVisible();
}

const tape = (page: Page, term: string) => page.locator(WZ.tapeValue(term)).first();
const tapeNumber = async (page: Page, term: string): Promise<number> =>
  Number(await tape(page, term).getAttribute('data-value'));
const range = (page: Page, id: string) =>
  page.getByRole('slider', { name: registryVariable(id).label, exact: true }).first();
const onStep = (page: Page, n: number) =>
  expect(page.locator(WZ.stepButton(n))).toHaveAttribute('aria-current', 'step');
const leverRow = (page: Page, lever: string) =>
  page.locator(WZ.leverRow).filter({ has: page.locator(WZ.lever(lever)) });
/** Pointer drag of a native range input to `to`; `during` runs while the button is still down. */
async function dragRange(
  page: Page,
  input: ReturnType<typeof range>,
  to: number,
  during?: () => Promise<void>,
): Promise<void> {
  await input.scrollIntoViewIfNeeded();
  const box = (await input.boundingBox())!;
  const min = Number(await input.getAttribute('min'));
  const max = Number(await input.getAttribute('max'));
  const from = Number(await input.inputValue());
  const y = box.y + box.height / 2;
  const at = (v: number) => box.x + ((v - min) / (max - min)) * box.width;
  await page.mouse.move(at(from), y);
  await page.mouse.down();
  const frames = 8;
  for (let i = 1; i <= frames; i++) await page.mouse.move(at(from + ((to - from) * i) / frames), y);
  await during?.();
  await page.mouse.up();
}

test.describe.configure({ mode: 'default' });

test.describe('Build wizard (WIZ-11)', () => {
  let page: Page;
  let presetC: string;

  test.beforeAll(async ({ browser, stack }) => {
    presetC = stack.presets.get('C')!.id;
    page = await browser.newPage();
    await stack.signInPage(page);
  });
  test.afterAll(async () => {
    await page?.close();
  });

  test('opens_on_step_1_and_the_result_step_carries_the_tape_at_the_golden_values_of_c', async () => {
    await openWizard(page, presetC);
    await expect(page.getByRole('main', { name: 'Build a plan' })).toBeVisible();
    await expect(page.locator(`${WZ.stepper} .gp-wz-step-label`)).toHaveText([...STEP_LABELS]);
    await onStep(page, 1);
    await expect(page.locator(WZ.back)).toBeDisabled();
    // UAT-03: the money headline (tape and scenario chips) is on the Result step only
    await expect(page.locator(WZ.tape)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Scenario' })).toHaveCount(0);
    await page.locator(WZ.stepButton(4)).click();
    await onStep(page, 4);
    // the tape: In-year − One-time = Net vs Bar, tier 2's nodes of preset C
    for (const [term, cell] of [
      ['inyear', 'res.tot_iy'],
      ['onetime', 'res.tot_ot_it'],
      ['net', 'res.net'],
      ['bar', 'res.bar'],
    ] as const) {
      await expect(tape(page, term)).toHaveText(fmt.money(goldenOf('C', cell)));
      await expect.poll(() => tapeNumber(page, term)).toBeCloseTo(goldenOf('C', cell), 6);
    }
    await expect(page.locator(`${WZ.tape} [data-node="res.gap"] .gp-chip`)).toContainText(
      fmt.money(Math.abs(goldenOf('C', 'res.gap'))),
    );
    await expect(page.getByRole('group', { name: 'Scenario' })).toBeVisible();
    // UAT-07: the solver is on Path, not in Build
    await expect(page.getByRole('button', { name: 'Find a path' })).toHaveCount(0);
    await expect(edits(page)).toHaveAccessibleName('0 edits: open changeset');
  });

  test('stepper_next_and_back_walk_the_four_steps_and_any_step_can_be_clicked', async () => {
    await openWizard(page, presetC);
    for (const n of [2, 3, 4]) {
      await page.locator(WZ.next).click();
      await onStep(page, n);
      await expect(page.locator(WZ.step(n))).toBeVisible();
    }
    await expect(page.locator(WZ.next)).toHaveCount(0); // Next is hidden on the last step
    await expect(page.locator(WZ.tape)).toBeVisible(); // the tape is the Result step's headline
    await page.locator(WZ.back).click();
    await onStep(page, 3);
    await expect(page.locator(WZ.tape)).toHaveCount(0);
    await page.locator(WZ.stepButton(1)).click();
    await onStep(page, 1);
    await page.locator(WZ.stepButton(4)).click();
    await onStep(page, 4);
    // reading and walking never edits
    await expect(edits(page)).toHaveAccessibleName('0 edits: open changeset');
  });

  test('step_1_switching_a_lever_off_and_on_moves_the_result', async () => {
    const lever = 'L11';
    const row = leverRow(page, lever);
    await openWizard(page, presetC);
    const tot = goldenOf('C', 'res.tot_iy');
    await expect(row.locator('[data-id="lev.iy"], [data-node="lev.iy"]').first()).toBeVisible();
    await row.getByRole('switch').click();
    await expect(row.getByRole('switch')).not.toBeChecked();
    await expect(page).not.toHaveURL(new RegExp(presetC)); // tier 2 forked Custom (from C)
    await expect(edits(page)).toHaveAccessibleName(ANY_EDITS);
    await expect(row.locator('[data-value]').first()).toHaveText(fmt.money(0));
    // In-year drops by about the lever's own in-year value (the levers overlap a little), Net follows
    await page.locator(WZ.stepButton(4)).click();
    await expect.poll(() => tapeNumber(page, 'inyear')).toBeLessThan(tot);
    await expect.poll(() => tapeNumber(page, 'inyear')).toBeCloseTo(expectedInYear('C', tot, [lever]), 0);
    expect(await tapeNumber(page, 'net')).toBeLessThan(goldenOf('C', 'res.net'));
    await page.locator(WZ.stepButton(1)).click();
    await leverRow(page, lever).getByRole('switch').click();
    await expect(leverRow(page, lever).getByRole('switch')).toBeChecked();
    await page.locator(WZ.stepButton(4)).click();
    await expect.poll(() => tapeNumber(page, 'inyear')).toBeCloseTo(tot, 3);
    await expect.poll(() => tapeNumber(page, 'net')).toBeCloseTo(goldenOf('C', 'res.net'), 3);
  });

  test('pick_a_lever_tune_it_in_the_lever_studio_set_policy_and_read_the_result', async () => {
    const shelf = registryVariable(SHELF);
    const outside = registryVariable(OUTSIDE);
    await openWizard(page, presetC);

    // 1 Levers: pick Software (L10), which takes the wizard to Tune with that lever in focus
    await page.locator(WZ.lever('L10')).first().click();
    await onStep(page, 2);
    const detail = page.locator(WZ.leverDetail('L10'));
    await expect(detail).toBeVisible();
    // UAT-07: Tune shows the lever's settings read only (the registry's `lev.L10.*` controls) and links to the one
    // editor, the Lever studio
    for (const id of leverSliders('L10', true)) {
      await expect(detail.locator(WZ.variable(id)).first()).toBeAttached();
    }
    await expect(detail.getByRole('slider')).toHaveCount(0);
    await detail.getByRole('link', { name: 'Tune in Lever studio' }).click();
    await expect(page).toHaveURL(/\/levers\?lever=L10/);

    // 2 Tune (Lever studio): drag the decision slider; tier 2 forks Custom and the in-year value moves
    const slider = range(page, SHELF);
    const before = Number(await slider.inputValue());
    const iy = page.locator('[data-lever-detail="L10"] .gp-lv-kpi[data-hero] [data-value]').first();
    const inYear0 = Number(await iy.getAttribute('data-value'));
    await dragRange(page, slider, Math.min(shelf.max!, before + 4 * shelf.step!));
    await expect(page).not.toHaveURL(new RegExp(presetC));
    await expect(edits(page)).toHaveAccessibleName(ANY_EDITS);
    expect(Number(await slider.inputValue())).toBeGreaterThan(before);
    await expect.poll(async () => Number(await iy.getAttribute('data-value'))).toBeGreaterThan(inYear0);

    // 3 Policy: outside funding takes cost off IT's one-time line (a CFO's lever); the step survives the trip
    await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Build', exact: true }).click();
    await page.locator(WZ.stepButton(3)).click();
    await onStep(page, 3);
    const funding = page.locator('[data-testid="wizard-funding"] [data-node="res.tot_ot_it"] [data-value]').first();
    const oneTime0 = Number(await funding.getAttribute('data-value'));
    const outsideRange = range(page, OUTSIDE);
    const from = Number(await outsideRange.inputValue());
    await outsideRange.focus();
    await page.keyboard.press(from + outside.step! <= outside.max! ? 'ArrowRight' : 'ArrowLeft');
    await expect.poll(async () => Number(await funding.getAttribute('data-value'))).not.toBeCloseTo(oneTime0, 3);
    await expect(page.locator('[data-testid="wizard-ownership"]')).toBeVisible();

    // 4 Result: the same net and bar the tape shows, with the gap against it
    await page.locator(WZ.next).click();
    await onStep(page, 4);
    const net = await tapeNumber(page, 'net');
    await expect(page.locator('[data-testid="wizard-net"] [data-node="res.net"]').first()).toContainText(
      fmt.money(net).replace(/M$/, ''),
    );
    await expect(page.locator('[data-testid="wizard-net"]')).toContainText(
      fmt.money(await tapeNumber(page, 'bar')),
    );
    expect(numberIn(await tape(page, 'net').innerText())).toBeCloseTo(net, 1);
    await expect(page.locator('[data-testid="wizard-vps"] [data-member]').first()).toBeVisible();
    await expect(page.locator('[data-testid="wizard-risk"] [data-node="res.risk"]')).toBeVisible();
  });
});
