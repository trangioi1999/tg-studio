// Screens for docs/ui-review/ (img/<id>.webp, 1440×900 at 2×), taken from the mock UI.
// The download site's gallery uses some of them too.
//   npm start -- --port 4321
//   node scripts/capture-ui-review.js [out-dir]        (default docs/ui-review/img)
// Needs Playwright (require('playwright')) and ffmpeg for the WebP files; without ffmpeg
// the PNG files are kept next to where the WebP would go.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const URL = 'http://localhost:4321/';
const out = path.resolve(process.argv[2] ?? 'docs/ui-review/img');

function hasFfmpeg() {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const webp = hasFfmpeg();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  const p = await ctx.newPage();

  const open = async (repo) => {
    await p.evaluate(() => localStorage.clear()).catch(() => {});
    await p.goto(URL);
    await p.evaluate((repo) => {
      localStorage.clear();
      localStorage.setItem('tg.onboarded', '1');
      if (repo) localStorage.setItem('tg.repo', '/Users/you/projects/demo');
    }, repo);
    await p.goto(URL);
    await p.waitForSelector(repo ? 'textarea#prompt' : 'button:has-text("Mở thư mục dự án")');
    await p.waitForTimeout(800);
    // The mock-mode hint is for developers, not for screenshots.
    await p.evaluate(() => { for (const el of document.querySelectorAll('.statusbar .mock')) el.style.visibility = 'hidden'; });
  };
  const fresh = () => open(true);
  const shot = async (id, settle = 400) => {
    await p.waitForTimeout(settle);
    const png = path.join(out, `${id}.png`);
    await p.screenshot({ path: png });
    if (webp) {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', png, '-c:v', 'libwebp', '-quality', '82', path.join(out, `${id}.webp`)]);
      fs.rmSync(png);
    }
    console.log(id);
  };
  const ask = async (text) => {
    await p.fill('textarea#prompt', text);
    await p.press('textarea#prompt', 'Enter');
  };
  // Composer chips: 0 agent, 1 permissions, 2 place.
  const chip = (n) => p.locator('.cx-chip[aria-haspopup="true"]').nth(n).click();
  const done = async () => {
    await p.waitForSelector('.cx-send:not(.stop)', { timeout: 20000 });
    await p.waitForTimeout(2500); // the reply finishes typing out
  };
  const allow = () => p.click('button.permission-allow');
  const settings = async (tab) => {
    if (!(await p.locator('.st-tabs').isVisible())) await p.click('button.sb-nav:has-text("Cài đặt")');
    await p.click(`.st-tabs [role=tab]:has-text("${tab}")`);
    await p.waitForTimeout(900);
  };

  // Bắt đầu
  await open(false);
  await shot('01-welcome');
  await fresh();
  await shot('02-new-chat');

  // Ô chat
  await chip(0);
  await p.waitForSelector('.agent-pop');
  await shot('03-agent-model');
  await p.click('.agent-pop button:has-text("Giao cho nhiều agent…")');
  await shot('04-parallel');

  await fresh();
  await chip(1);
  await p.waitForSelector('.perm-pop');
  await shot('05-permissions');
  await p.click('.perm-pop button:has-text("Tự làm")');
  await shot('12-auto-warning');

  await fresh();
  await chip(2);
  await p.waitForSelector('.place-pop');
  await shot('06-place');

  // Agent làm việc
  await fresh();
  await ask('Sửa tiêu đề trang chủ và chạy test');
  await p.waitForSelector('button.permission-allow');
  await shot('07-approval-status');
  await allow();
  await shot('08-running-status', 300);
  await done();
  await shot('09-done-changes');
  await p.click('button:has-text("Xem thay đổi")');
  await p.waitForSelector('.chg-row');
  await shot('17-changes', 800);

  await p.click('button.term-tab:has-text("Terminal")');
  await p.waitForTimeout(1200);
  await p.keyboard.type('npm test');
  await p.keyboard.press('Enter');
  await shot('20-terminal', 800);

  await fresh();
  await ask('Sửa tiêu đề trang chủ, chia việc viết test cho agent khác');
  await p.waitForSelector('button.permission-allow');
  await allow();
  await done();
  await p.click('.dlg-toggle >> nth=0').catch(() => {});
  await shot('18-delegate');

  // A screenshot of the bug and a log, attached to the request; Tự làm so no card covers it.
  await fresh();
  await chip(1);
  await p.click('.perm-pop button:has-text("Tự làm")');
  await p.keyboard.press('Escape');
  await p.setInputFiles('input[type=file]', [path.join(out, '../../images/approval.png'), path.resolve('package.json')]).catch(() => {});
  await ask('Nút Gửi bị lệch như trong ảnh, sửa giúp');
  await done();
  await p.setInputFiles('input[type=file]', [path.join(out, '../../images/skills.png')]).catch(() => {});
  await p.fill('textarea#prompt', 'Màn này cũng lệch');
  await shot('19-attach');

  // Hỏi đáp
  await fresh();
  await chip(1);
  await p.click('.perm-pop button:has-text("Chỉ hỏi")');
  await p.keyboard.press('Escape');
  await ask('Dự án dùng Angular bản nào?');
  await shot('10-question-typing', 900);
  await done();
  await p.hover('.msg-agent pre, tg-agent-message pre').catch(() => {});
  await shot('11-question-copy');

  // Các màn khác
  await p.click('.tb-views button:has-text("Agent")');
  await shot('13-mission', 900);
  await p.click('button.sb-nav:has-text("Sử dụng và chi phí")');
  await shot('14-usage', 1200);
  await settings('Agent');
  await shot('15-agents');
  await settings('Kết nối');
  await shot('16-integrations');
  await settings('Mạng');
  const ways = p.locator('.nw-way');
  await ways.nth(0).selectOption({ index: 1 });
  await p.waitForTimeout(400);
  await ways.nth(1).selectOption({ label: 'Office proxy' });
  await shot('22-network', 1200);
  await p.click('.qs-trigger');
  await shot('23-quick-switch', 600);
  await p.keyboard.press('Escape');
  await settings('Chung');
  await shot('24-general');

  await fresh();
  await p.click('button[aria-label^="Thiết lập dự án"]');
  await p.fill('.hk-form textarea', 'npm ci').catch(() => {});
  await p.fill('.hk-form input.mono', 'npm test').catch(() => {});
  await shot('21-project-settings', 800);

  await browser.close();
  if (!webp) console.log('Không có ffmpeg: giữ ảnh PNG, hãy đổi sang WebP trước khi commit.');
})().catch((e) => { console.error(e); process.exit(1); });
