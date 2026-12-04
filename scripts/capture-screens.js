#!/usr/bin/env node
// Screenshots for README.md and docs/user-guide.md (docs/images/*.png), taken from the mock UI in Vietnamese.
//   npx ng build && python3 -m http.server 4321 --directory dist/tg-studio/browser   (or: npm start -- --port 4321)
//   node scripts/capture-screens.js [http://localhost:4321/] [name,name…]
// Needs Playwright (`require('playwright')`) with Chromium.
const path = require('node:path');
const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://localhost:4321/';
const ONLY = process.argv[3] ? process.argv[3].split(',') : null;
const OUT = path.join(__dirname, '..', 'docs', 'images');
const W = 1440, H = 900;

async function fresh(browser, { theme = 'light', h = H } = {}) {
  const p = await browser.newPage({ viewport: { width: W, height: h }, deviceScaleFactor: 1 });
  await p.addInitScript((t) => {
    localStorage.setItem('tg.lang', 'vi');
    localStorage.setItem('tg.theme', t);
    localStorage.setItem('tg.onboarded', '1');
  }, theme);
  await p.goto(URL);
  await p.waitForTimeout(1300);
  await p.getByRole('button', { name: /Mở thư mục dự án…|Mở thư mục/ }).first().click();
  await p.waitForTimeout(1000);
  // The mock-mode badge is for developers, not for screenshots.
  await p.addStyleTag({ content: '.tb-chip[title] { visibility: hidden !important; }' });
  return p;
}
const btn = (p, name, exact = false) => p.getByRole('button', { name, exact }).first();
async function ask(p, text) {
  const ta = p.locator('textarea').first();
  await ta.fill(text);
  await ta.press('Enter');
}
async function allow(p) {
  await btn(p, 'Cho phép lần này').click();
}
/** A finished task that changed two files (mock: "sửa" from Claude). */
async function edited(p) {
  await ask(p, 'Sửa tiêu đề trang chủ và chạy test');
  await p.waitForTimeout(1200);
  await allow(p);
  await p.waitForTimeout(3500);
}

const shots = {
  'chat-home': async (b) => fresh(b),
  'agent-menu': async (b) => {
    const p = await fresh(b);
    await p.locator('.cx-chip').nth(0).click();
    await p.waitForTimeout(600);
    return p;
  },
  skills: async (b) => {
    const p = await fresh(b);
    const ta = p.locator('textarea').first();
    await ta.click();
    await ta.pressSequentially('/');
    await p.waitForTimeout(1200);
    return p;
  },
  approval: async (b) => {
    const p = await fresh(b, { theme: 'dark' });
    await ask(p, 'Sửa tiêu đề trang chủ và chạy test');
    await p.waitForTimeout(1500);
    return p;
  },
  'chat-review': async (b) => {
    const p = await fresh(b);
    await edited(p);
    await p.locator('#sp-tab-changes').click();
    await p.waitForTimeout(800);
    return p;
  },
  delegate: async (b) => {
    const p = await fresh(b, { h: 1000 });
    await ask(p, 'Thêm nút Mở rộng, giao Codex viết test');
    await p.waitForTimeout(1200);
    await allow(p);
    await p.waitForTimeout(1500);
    return p;
  },
  code: async (b) => {
    const p = await fresh(b);
    await edited(p);
    await p.keyboard.press('Control+3');
    await p.waitForTimeout(800);
    await p.locator('[role=tree]').getByText(/\.ts$/).first().click();
    await p.waitForTimeout(1500);
    return p;
  },
  terminal: async (b) => {
    const p = await fresh(b);
    await edited(p);
    await p.keyboard.press('Control+3');
    await p.waitForTimeout(1200);
    await p.locator('.xterm').first().click().catch(() => {});
    await p.keyboard.type('npm test');
    await p.keyboard.press('Enter');
    await p.waitForTimeout(800);
    return p;
  },
  delete: async (b) => {
    const p = await fresh(b);
    await edited(p);
    const del = p.locator('.tl-del').first();
    await del.locator('xpath=..').hover().catch(() => {});
    await del.evaluate((e) => e.click());
    await p.waitForTimeout(700);
    return p;
  },
  attach: async (b) => {
    const p = await fresh(b);
    await p.setInputFiles('input[type=file]', [path.join(OUT, 'approval.png'), path.join(__dirname, '..', 'package.json')]);
    await ask(p, 'Vì sao nút Gửi bị lệch như trong ảnh?');
    await p.waitForTimeout(4000);
    await p.setInputFiles('input[type=file]', [path.join(OUT, 'skills.png')]);
    await p.locator('textarea').first().fill('Màn này cũng lệch');
    await p.waitForTimeout(400);
    return p;
  },
  'project-settings': async (b) => {
    const p = await fresh(b);
    await btn(p, /^Thiết lập dự án/).click();
    await p.waitForTimeout(800);
    await p.fill('#hk-setup', 'cp "$TG_ROOT_PATH/.env" . && npm ci');
    await p.fill('#hk-check', 'npm test -- --watch=false');
    await p.locator('.hk-head h1').click();
    await p.waitForTimeout(1000);
    return p;
  },
  compare: async (b) => {
    const p = await fresh(b);
    await p.locator('.cx-chip').nth(0).click();
    await p.waitForTimeout(300);
    await p.getByText('Giao cho nhiều agent…').click();
    await p.waitForTimeout(500);
    // Two agents read better than four; Tự làm so neither stops for an approval.
    for (const name of ['Gemini CLI', 'Kiro CLI']) await p.locator('.agent-pop label.opt', { hasText: name }).locator('input').click().catch(() => {});
    await p.keyboard.press('Escape');
    await p.locator('.cx-chip[data-perm]').click();
    await p.locator('.perm-pop .opt').nth(2).click();
    await ask(p, 'Sửa tiêu đề trang chủ');
    await p.waitForTimeout(6000);
    await p.locator('#sp-tab-changes').click();
    await p.waitForTimeout(500);
    await btn(p, /So sánh \d+ bản/).click();
    await p.waitForTimeout(800);
    return p;
  },
  'mission-control': async (b) => {
    const p = await fresh(b);
    await ask(p, 'Thêm nút Mở rộng, giao Codex viết test');
    await p.waitForTimeout(1500);
    await p.keyboard.press('Control+2');
    await p.waitForTimeout(800);
    return p;
  },
  usage: async (b) => {
    const p = await fresh(b);
    await btn(p, 'Sử dụng và chi phí', true).click();
    await p.waitForTimeout(1200);
    return p;
  },
};

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, take] of Object.entries(shots)) {
    if (ONLY && !ONLY.includes(name)) continue;
    try {
      const p = await take(browser);
      await p.screenshot({ path: path.join(OUT, `${name}.png`) });
      await p.close();
      console.log('ok', name);
    } catch (e) {
      failed++;
      console.log('FAIL', name, e.message.split('\n')[0]);
    }
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
