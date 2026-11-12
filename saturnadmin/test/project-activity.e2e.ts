import assert from 'node:assert/strict';
import { chromium, webkit } from '@playwright/test';
import { resolve } from 'node:path';
import { test } from 'node:test';
for (const editor of ['../saturnweb/editor/index.html', '../saturnmacos/Resources/editor/index.html']) test(`activity filters and timeline: ${editor}`, async () => {
 const browser = await (process.env.TEST_BROWSER === 'webkit' ? webkit : chromium).launch({ headless: true });
 try {
  const page = await browser.newPage({ viewport: { width:1100, height:800 }, colorScheme: process.env.TEST_THEME === 'dark' ? 'dark' : 'light' });
  page.setDefaultTimeout(5000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('https://avatar.test/**', route => route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')}));
  await page.goto('file://' + resolve(editor));
  await page.evaluate(() => {
   const w = window as any;
   w.SaturnUI.Pages.set([{ id:'overview', project:'a', title:'Overview' }], 'overview');
   w.SaturnUI.Bridge.request = async () => ({ data: { events: [
    { id:1, project:'a', type:'comment', actor:'Анна', actorProfile:{photo:'https://avatar.test/photo.png'}, replyTo:{id:'root',author:'Борис',text:'Тест'}, title:'План проекта', at:Date.now(), page:'doc', preview:'<img src=x onerror=alert(1)> Обсудили план запуска.' },
    { id:2, project:'a', type:'page.created', actor:'Борис', title:'Новая страница', at:Date.now()-1000, page:'doc' },
    { id:3, project:'b', type:'page.created', actor:'Чужой', title:'Секрет', at:Date.now() },
   ] } });
   w.poly = new w.SaturnPolygon.Polygon({ data:{rows:6,widgets:[{id:'feed',kind:'activity',x:0,y:0,w:12,h:6}]}, readOnly:false });
   document.getElementById('editor')!.append(w.poly.render()); w.poly.setEditing(true);
  });
  await page.locator('.wg-event').nth(1).waitFor();
  assert.equal(await page.locator('.wg-event').count(),2);
  assert.equal(await page.locator('.wg-event-avatar img').count(),1);
  assert.equal(await page.locator('.wg-event blockquote img').count(),0);
  assert.equal(await page.locator('.wg-event-action svg').count(),2);
  await page.getByText('В ответ Борис').waitFor();
  assert.equal(await page.locator('.wg-reply-context blockquote').innerText(),'Тест');
  assert.match(await page.locator('.wg-event').first().innerText(), /ответил/);
  if (process.env.ACTIVITY_SCREENSHOT) await page.locator('.wp').screenshot({path: process.env.ACTIVITY_SCREENSHOT});
  const settings = async () => { await page.getByTitle('Настройки', {exact:true}).click(); };
  await settings(); await page.locator('.sp-pop:not(.closing)').getByText('Комментарии', {exact:true}).click();
  await page.waitForFunction(() => document.querySelectorAll('.wg-event').length === 1);
  assert.deepEqual(await page.evaluate(() => (window as any).poly.save().widgets[0].events), ['comment']);
  await settings(); await page.locator('.sp-pop:not(.closing)').getByText('Текст комментариев', {exact:true}).click();
  await page.waitForFunction(() => !document.querySelector('.wg-event blockquote'));
  const saved = await page.evaluate(() => (window as any).poly.save());
  await page.evaluate(data => { const w=window as any; w.poly.destroy(); document.getElementById('editor')!.innerHTML=''; w.poly=new w.SaturnPolygon.Polygon({data,readOnly:true}); document.getElementById('editor')!.append(w.poly.render()); }, saved);
  await page.locator('.wg-event').waitFor();
  assert.equal(await page.locator('.wg-more').count(),0);
  assert.equal(await page.locator('.wg-event blockquote').count(),0);
  await page.evaluate(() => (window as any).SaturnUI.Pages.set([{id:'overview',title:'Outside'}], 'overview'));
  await page.getByText('Лента доступна на страницах проекта').waitFor();
  assert.deepEqual(errors, []);
 } finally { await browser.close(); }
});
