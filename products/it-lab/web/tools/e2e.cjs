const { chromium } = require('playwright');
// Сквозной тест в Chromium. Запуск: python3 tools/serve.py &  затем  node tools/e2e.cjs
const SHOT = process.env.SHOTS || require('os').tmpdir() + '/itlab-shots';
require('fs').mkdirSync(SHOT, { recursive: true });
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:8765/');
  await page.waitForSelector('#whoForm', { timeout: 15000 });
  await page.screenshot({ path: SHOT + '/01-who.png' });
  await page.fill('#wName', 'Айдана Серикова');
  await page.fill('#wGroup', '7а');
  await page.click('#whoForm button[type=submit]');
  await page.waitForSelector('.continue');
  // ждём Python
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('Python 3'), null, { timeout: 60000 });
  console.log('python ready in', Date.now() - t0, 'ms');
  await page.screenshot({ path: SHOT + '/02-home.png' });
  // открыть первый python-урок модуля 1
  await page.evaluate(() => document.querySelector('[data-act=openMod][data-id=m01]').click());
  await page.waitForTimeout(300);
  await page.screenshot({ path: SHOT + '/03-theory.png' });
  await page.click('.doc-actions .btn.primary');
  await page.waitForTimeout(300);
  // набрать неправильный код и проверить
  const setCode = async (code) => { await page.evaluate((c) => { const v = window.__itlab.editor.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: c } }); }, code); };
  await setCode('pritn("Привет")');
  await page.keyboard.press('F5');
  await page.waitForSelector('.err-card', { timeout: 20000 });
  console.log('error card:', (await page.textContent('.err-card')).slice(0, 160));
  await page.screenshot({ path: SHOT + '/04-error.png' });
  // решение текущей задачи из курса
  const sol = await page.evaluate(async () => { const c = await (await fetch('assets/course.json')).json(); const id = document.querySelector('.tree button.cur')?.dataset.task; for (const m of c.modules) for (const l of m.lessons) for (const t of l.tasks) if (t.id === id) return t.solution; });
  await setCode(sol);
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('.res-head', { timeout: 20000 });
  console.log('check:', await page.textContent('.res-head'));
  await page.screenshot({ path: SHOT + '/05-passed.png' });
  // ввод с клавиатуры + отладчик
  await page.evaluate(() => document.querySelector('[data-act=openMod][data-id=m02]')?.click());
  await page.evaluate(() => { const b = document.querySelector('[data-act=openTask]'); b && b.click(); });
  await page.waitForTimeout(200);
  await setCode('name = input("Как тебя зовут? ")\nprint("Сәлем,", name)\nfor i in range(3):\n    print(i * i)');
  await page.keyboard.press('F5');
  await page.waitForSelector('.term input.in', { timeout: 15000 });
  await page.fill('.term input.in', 'Арман');
  await page.press('.term input.in', 'Enter');
  await page.waitForFunction(() => document.querySelector('.term').textContent.includes('Сәлем, Арман'), null, { timeout: 10000 });
  console.log('terminal:', JSON.stringify(await page.textContent('.term')));
  await setCode('def f(n):\n    s = 0\n    for i in range(n):\n        s += i\n    return s\nnums = [3, 1, 2]\nprint(f(4), sorted(nums))');
  await page.keyboard.press('F10');
  await page.waitForSelector('#stepRange', { timeout: 15000 });
  for (let i = 0; i < 6; i++) await page.click('[data-step=next]');
  console.log('debug pos:', await page.textContent('#stepPos'));
  await page.screenshot({ path: SHOT + '/06-debug.png' });
  // стоп бесконечного цикла
  await setCode('i = 0\nwhile True:\n    i += 1');
  await page.keyboard.press('F5');
  await page.waitForTimeout(800);
  const s0 = Date.now();
  await page.keyboard.press('Shift+F5');
  await page.waitForFunction(() => document.querySelector('.term').textContent.includes('остановлена'), null, { timeout: 10000 });
  console.log('stopped in', Date.now() - s0, 'ms');
  // черепашка
  await page.evaluate(() => { document.querySelector('[data-view=sandbox]').click(); });
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('[data-tpl=star]').click());
  await page.waitForTimeout(200);
  await page.keyboard.press('F5');
  await page.waitForTimeout(3500);
  await page.screenshot({ path: SHOT + '/07-turtle.png' });
  // игра
  await page.evaluate(() => document.querySelector('[data-tpl=pong]').click());
  await page.waitForTimeout(200);
  await page.keyboard.press('F5');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: SHOT + '/08-game.png' });
  await page.keyboard.press('Shift+F5');
  await page.waitForTimeout(800);
  // приложение
  await page.evaluate(() => document.querySelector('[data-tpl=calc]').click());
  await page.waitForTimeout(200);
  await page.keyboard.press('F5');
  await page.waitForSelector('.uiapp input', { timeout: 10000 });
  await page.fill('.uiapp input[data-wid=a]', '12');
  await page.fill('.uiapp input[data-wid=b]', '3');
  await page.click('.uiapp button:has-text("÷")');
  await page.waitForFunction(() => document.querySelector('[data-lid=res]').textContent.includes('4'), null, { timeout: 5000 });
  console.log('ui result:', await page.textContent('[data-lid=res]'));
  await page.screenshot({ path: SHOT + '/09-uiapp.png' });
  await page.keyboard.press('Shift+F5');
  await page.waitForTimeout(500);
  // блоки
  await page.evaluate(() => document.querySelector('[data-view=course]').click());
  await page.click('#brand');
  await page.evaluate(() => document.querySelector('[data-act=openMod][data-id=m00]')?.click());
  await page.evaluate(() => { const b = document.querySelector('[data-act=openTask]'); b && b.click(); });
  await page.waitForSelector('.blocklyToolbox, .blocklyToolboxDiv', { timeout: 15000 });
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const b = window.__itlab.blocks();
    b.load({ blocks: { languageVersion: 0, blocks: [{ type: 'it_print', x: 40, y: 40, inputs: { X: { block: { type: 'text', fields: { TEXT: 'Сәлем, IT Lab!' } } } } }] } });
  });
  await page.waitForTimeout(400);
  console.log('blocks code:', JSON.stringify(await page.evaluate(() => window.__itlab.blocks().code())));
  await page.keyboard.press('Control+Enter');
  await page.waitForSelector('.res-head', { timeout: 15000 });
  console.log('blocks check:', await page.textContent('.res-head'));
  await page.screenshot({ path: SHOT + '/10-blocks.png' });
  // light + kz
  await page.click('[data-act=lang]');
  await page.click('[data-act=theme]');
  await page.waitForTimeout(600);
  await page.screenshot({ path: SHOT + '/11-light-kz.png' });
  // учитель
  await page.click('[data-view=teacher]');
  await page.fill('#pin', '1234');
  await page.press('#pin', 'Enter');
  await page.waitForSelector('.journal', { timeout: 5000 });
  await page.screenshot({ path: SHOT + '/12-teacher.png' });
  await page.keyboard.press('Control+p');
  await page.keyboard.type('цикл');
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT + '/13-palette.png' });
  console.log('errors:', errors.length ? errors.join('\n') : 'none');
  await browser.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
