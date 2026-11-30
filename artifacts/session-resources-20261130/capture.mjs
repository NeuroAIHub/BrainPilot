import { chromium } from '/Users/lucasli/.npm/_npx/705bc6b22212b352/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';

const OUT = '/Users/lucasli/Desktop/BrainPilot/worktrees/resources18-20261130/artifacts/session-resources-20261130/shots';
fs.mkdirSync(OUT, { recursive: true });
const BASE = 'http://127.0.0.1:9696/';
const checks = {};
const consoleErrors = [];
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(`PAGEERROR ${e.message}`));

const text = async (locator) => (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const shot = async (name) => { await page.screenshot({ path: `${OUT}/${name}` }); };

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
await page.getByRole('button', { name: '海马体电生理分析' }).first().click();
await page.waitForTimeout(800);

checks.toolbar = await page.evaluate(() => {
  const selector = (name) => {
    const root = document.querySelector('.composer__tools');
    return [...(root?.querySelectorAll('button') ?? [])].find((button) =>
      (button.textContent ?? '').includes(name),
    );
  };
  const paper = document.querySelector('.composer__tools button[aria-label="添加文件"]');
  const resource = selector('资源');
  const tools = selector('工具');
  const more = selector('更多设置');
  const box = (element) => element ? element.getBoundingClientRect().toJSON() : null;
  return { paper: box(paper), resource: box(resource), tools: box(tools), more: box(more) };
});
checks.toolbar.resourceBesidePaperclip = Boolean(
  checks.toolbar.paper && checks.toolbar.resource
  && Math.abs(checks.toolbar.paper.y - checks.toolbar.resource.y) < 2
  && checks.toolbar.resource.x > checks.toolbar.paper.x
  && checks.toolbar.resource.x - checks.toolbar.paper.x < 80
);
checks.toolbar.labels = await text(page.locator('.composer__tools'));
await shot('01-composer-quick-entries-1440x900.png');

// Open the picker on the skills tab.
await page.locator('.session-resources-control button').click();
await page.waitForTimeout(500);
checks.panel = {
  visible: await page.locator('.session-resources-panel').isVisible(),
  tabs: await page.locator('.session-resources-tabs [role="tab"]').allInnerTexts(),
  tabCount: await page.locator('.session-resources-tabs [role="tab"]').count(),
  footer: await text(page.locator('.session-resources-panel__footer')),
  searchVisible: await page.locator('.session-resources-search input').isVisible(),
};
await shot('02-resource-panel-tabs-1440x900.png');

// Show a stored selection in the list itself.
await page.locator('.session-resources-search input').fill('paper');
await page.waitForTimeout(400);
checks.selectedRowVisible = await page.locator('[data-testid="resource-checkbox-skills-01_Meta-Skills/paper-to-skill"]').isChecked();
await shot('03-resource-panel-selected-skill-1440x900.png');
await page.locator('.session-resources-search input').fill('');
await page.waitForTimeout(300);

// Datasets are visible but disabled.
await page.getByRole('tab', { name: '数据集' }).click();
await page.waitForTimeout(400);
checks.datasets = {
  disabled: await page.locator('.session-resources-panel input:disabled').count(),
  unsupportedLabel: await page.locator('.session-resource-row__unsupported').first().isVisible(),
  unsupportedText: await text(page.locator('.session-resource-row__unsupported').first()),
};
await shot('04-resource-panel-datasets-1440x900.png');

// Uncheck a selected skill, then confirm the chip disappears.
await page.getByRole('tab', { name: '技能' }).click();
await page.locator('.session-resources-search input').fill('pymol');
await page.waitForTimeout(400);
const pymol = page.locator('[data-testid="resource-checkbox-skills-09_Cellular_Molecular_Neuroscience/pymol"]');
if (!(await pymol.isChecked())) {
  await pymol.check();
  await page.waitForTimeout(900);
}
checks.pymolBefore = await pymol.isChecked();
await pymol.uncheck();
await page.waitForTimeout(900);
checks.chipsAfterUncheck = await page.locator('.composer__resource-chip').allInnerTexts();
await page.locator('.session-resources-panel__close').click();
await page.waitForTimeout(500);
const sessionsPayload = await (await page.request.get(`${BASE}api/sessions`)).json();
const sessionAStored = (sessionsPayload.sessions ?? []).find((item) => item.title === '海马体电生理分析');
checks.storedResources = sessionAStored?.resources ?? null;
checks.storedResourcesExcludePymol = !(sessionAStored?.resources?.skillIds ?? []).includes('09_Cellular_Molecular_Neuroscience/pymol');
await shot('05-chips-after-select-1440x900.png');

// Switch conversations: B then back to A.
await page.getByRole('button', { name: 'EEG 预处理复现' }).first().click();
await page.waitForTimeout(900);
checks.sessionB = {
  chips: await page.locator('.composer__resource-chip').allInnerTexts(),
  title: await text(page.locator('.session-title__name')),
};
await shot('06-session-b-restored-1440x900.png');

await page.getByRole('button', { name: '海马体电生理分析' }).first().click();
await page.waitForTimeout(900);
checks.sessionA = {
  chips: await page.locator('.composer__resource-chip').allInnerTexts(),
  title: await text(page.locator('.session-title__name')),
};
await shot('07-session-a-restored-1440x900.png');

// Reload and confirm the stored scope survives.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2500);
checks.afterReload = {
  title: await text(page.locator('.session-title__name')),
  chips: await page.locator('.composer__resource-chip').allInnerTexts(),
};
await shot('08-refresh-restored-1440x900.png');

// Tools popover shares the Settings switches and narrows this conversation.
await page.locator('.session-tools-control button').click();
await page.waitForTimeout(500);
checks.toolsPopover = {
  rows: await page.locator('.session-tool-row').count(),
  text: await text(page.locator('.session-tools-popover')),
};
await shot('09-tools-popover-1440x900.png');
await page.locator('.session-tools-popover .session-resources-panel__close').click();
await page.waitForTimeout(300);

// Narrow desktop: no horizontal overflow, picker still usable.
await page.setViewportSize({ width: 1024, height: 900 });
await page.waitForTimeout(500);
await page.locator('.session-resources-control button').click();
await page.waitForTimeout(400);
await page.getByRole('tab', { name: '数据集' }).click();
await page.waitForTimeout(400);
checks.narrow = await page.evaluate(() => ({
  innerWidth: window.innerWidth,
  documentWidth: document.documentElement.scrollWidth,
  bodyWidth: document.body.scrollWidth,
  panel: document.querySelector('.session-resources-popover')?.getBoundingClientRect().toJSON() ?? null,
}));
checks.narrow.noOverflow = checks.narrow.documentWidth <= checks.narrow.innerWidth
  && checks.narrow.bodyWidth <= checks.narrow.innerWidth;
await shot('10-narrow-datasets-1024x900.png');

checks.consoleErrorsRaw = consoleErrors;
// Switching sessions aborts the old EventSource; the existing client logs that
// reconnect attempt as a console error. It is expected, not a page fault.
checks.consoleErrors = consoleErrors.filter((line) => !line.startsWith('[SSE] onerror'));
checks.capturePass = Boolean(
  checks.toolbar.resourceBesidePaperclip
  && checks.panel.visible
  && checks.panel.tabCount === 4
  && checks.selectedRowVisible
  && checks.datasets.disabled > 0
  && checks.datasets.unsupportedText === '暂不支持按对话选择'
  && checks.pymolBefore === true
  && !checks.chipsAfterUncheck.includes('pymol')
  && checks.storedResourcesExcludePymol
  && checks.sessionB.chips.join('|') === 'verify-skill'
  && checks.sessionA.chips.includes('paper-to-skill')
  && checks.sessionA.chips.includes('本地知识库')
  && checks.afterReload.chips.includes('paper-to-skill')
  && checks.narrow.noOverflow
  && checks.consoleErrors.length === 0
);
fs.writeFileSync(`${OUT}/../checks.json`, JSON.stringify(checks, null, 2));
console.log(JSON.stringify(checks, null, 2));
await browser.close();
