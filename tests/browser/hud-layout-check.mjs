import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { chromium } = await import(process.env.APEX_BITE_PLAYWRIGHT_MODULE ?? 'playwright');
const output = process.env.APEX_BITE_HUD_EVIDENCE ?? join(tmpdir(), 'apex-bite-hud-evidence');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.APEX_BITE_CHROMIUM_EXECUTABLE });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto(process.env.APEX_BITE_TEST_URL ?? 'http://127.0.0.1:5198');
  await page.waitForFunction(() => parseFloat(document.querySelector('#hud-speed-kph')?.textContent ?? '') > 0);
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => document.querySelector('#hud-camera-label')?.textContent === 'Helmet Cam');
  await page.screenshot({ path: join(output, 'helmet-hud.png') });
  const bounds = await page.locator('.hud-bottom-cluster').boundingBox();
  assert(bounds.x >= 1440 * 0.7, 'Helmet telemetry must leave the centre-lower hands and wheel clear');
  for (const selector of ['#hud-throttle-bar', '#hud-brake-bar', '#hud-speed-kph', '#hud-line-guidance', '#hud-trail-pill', '#hud-scrub-bar']) {
    const visible = selector.endsWith('-bar') ? page.locator(selector).locator('..') : page.locator(selector);
    assert(await visible.isVisible(), `${selector} remains available in Helmet Cam`);
  }
  await page.keyboard.press('KeyR');
  await page.keyboard.down('Space');
  await page.waitForFunction(() => parseFloat(document.querySelector('#hud-speed-kph')?.textContent ?? '') < 0.01);
  await page.keyboard.up('Space');
  await page.waitForTimeout(150);
  await page.keyboard.down('Space');
  await page.waitForFunction(() => document.querySelector('#hud-drive-direction')?.textContent === 'REVERSE');
  assert(await page.locator('#hud-drive-direction').isVisible(), 'REVERSE remains visible in compact telemetry');
  await page.keyboard.up('Space');
  await page.setViewportSize({ width: 1280, height: 800 });
  const shortBounds = await page.locator('.hud-bottom-cluster').boundingBox();
  assert(shortBounds.x >= 1280 * 0.7 && shortBounds.y + shortBounds.height <= 800, 'Compact telemetry fits shorter view');
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => document.querySelector('#hud-camera-label')?.textContent === 'Chase Cam');
  const chase = await page.locator('.hud-bottom-cluster').boundingBox();
  assert(chase.x < 1280 * 0.5 && chase.x + chase.width > 1280 * 0.5, 'Chase telemetry stays centred');

  // Verify PB / REFERENCE spacing inside .records-row
  const recordBoxes = await page.evaluate(() => {
    const pb = document.querySelector('#hud-pb-lap')?.parentElement?.getBoundingClientRect();
    const ref = document.querySelector('#hud-rec-lap')?.parentElement?.getBoundingClientRect();
    return { pb, ref };
  });
  assert(recordBoxes.pb && recordBoxes.ref, 'PB and REFERENCE labels exist');
  const recordGapX = recordBoxes.ref.left - recordBoxes.pb.right;
  assert(recordGapX >= 10 || Math.abs(recordBoxes.ref.top - recordBoxes.pb.top) >= 2, `PB and REFERENCE must have clear separation (gapX=${recordGapX})`);

  // Verify [H] Minimal driving mode toggle without interrupting active throttle
  await page.keyboard.press('KeyR');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => parseFloat(document.querySelector('#hud-throttle-bar')?.style.width ?? '0') > 50);
  await page.keyboard.press('KeyH');
  await page.waitForFunction(() => document.querySelector('#hud-root')?.dataset.hudMode === 'minimal');
  assert.equal(await page.locator('.hud-quick-bar').isVisible(), false, 'Quick bar hides in Minimal mode');
  assert.equal(await page.locator('.hud-minimap-panel').isVisible(), false, 'Minimap hides in Minimal mode');
  assert.equal(await page.locator('#hud-lap-timer').isVisible(), true, 'Lap timer remains visible in Minimal mode');
  assert.equal(await page.locator('#hud-speed-kph').isVisible(), true, 'Speedometer remains visible in Minimal mode');
  assert.equal(await page.locator('#hud-btn-hud-restore').isVisible(), true, 'Restore pill is visible in Minimal mode');
  const minimalTimingBox = await page.locator('.hud-timing-center').boundingBox();
  assert(Math.abs((minimalTimingBox.x + minimalTimingBox.width / 2) - 640) < 4, 'Timing center stays horizontally centred in Minimal mode');
  const throttleDuringMinimal = await page.evaluate(() => parseFloat(document.querySelector('#hud-throttle-bar')?.style.width ?? '0'));
  assert(throttleDuringMinimal > 50, 'Toggling [H] Minimal mode must not interrupt held throttle');
  await page.screenshot({ path: join(output, 'minimal-hud.png') });
  await page.keyboard.up('KeyW');

  await page.keyboard.press('KeyH');
  await page.waitForFunction(() => document.querySelector('#hud-root')?.dataset.hudMode === 'full');
  assert.equal(await page.locator('.hud-quick-bar').isVisible(), true, 'Quick bar restores in Full mode');
  assert.equal(await page.locator('.hud-minimap-panel').isVisible(), true, 'Minimap restores in Full mode');
  assert.equal(await page.locator('#hud-btn-hud-restore').isVisible(), false, 'Restore pill hides in Full mode');
  await page.screenshot({ path: join(output, 'full-hud.png') });
  const base = process.env.APEX_BITE_TEST_URL ?? 'http://127.0.0.1:5198';
  await page.goto(`${base}/tests/browser/recovery.html`);
  await page.waitForFunction(() => window.recoveryHarness);
  const drillCaptions = [];
  for (const target of ['T3', 'T6-T7-T8']) {
    const card = await page.evaluate(target => window.recoveryHarness.drill(target).drill.lastExecutionCard, target);
    const caption = await page.locator('#hud-delta-text').textContent();
    const expected = `LAST PASS: ${card.deltaToBenchmarkSeconds >= 0 ? '+' : ''}${card.deltaToBenchmarkSeconds.toFixed(3)}s vs ${card.benchmarkTimeSeconds.toFixed(3)}s REFERENCE`;
    drillCaptions.push({ target, caption, expected });
    await writeFile(join(output, 'drill-hud-result.json'), JSON.stringify({ drillCaptions }, null, 2));
    assert.equal(caption, expected, 'Drill caption must use its completed segment delta and benchmark');
  }
  await page.locator('#hud-drill-select').selectOption('T1');
  const initialDrill = await page.evaluate(() => { window.recoveryHarness.step(0); return window.recoveryHarness.read().snapshot.drill; });
  const initialCaption = await page.locator('#hud-delta-text').textContent();
  assert.equal(initialCaption, `TARGET ${initialDrill.target.benchmarkTimeSeconds.toFixed(3)}s REFERENCE · DELTA AFTER PASS`);
  assert.equal(initialDrill.currentSegmentSeconds, 0);
  await writeFile(join(output, 'drill-hud-result.json'), JSON.stringify({ drillCaptions, initialCaption, currentSegmentSeconds: initialDrill.currentSegmentSeconds }, null, 2));
  assert.equal(errors.length, 0);
  await writeFile(join(output, 'hud-layout-result.json'), JSON.stringify({ passed: true, bounds, shortBounds, chase, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, bounds, shortBounds, chase, errors }, null, 2));
} finally { await browser.close(); }
