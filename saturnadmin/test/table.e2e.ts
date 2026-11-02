import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { test } from 'node:test';

declare global { interface Window { testEditor: any; SaturnTable: any } }
declare const EditorJS: any;
declare const SaturnTable: any;

for (const editor of ['../saturnweb/editor/index.html', '../saturnmacos/Resources/editor/index.html']) test(`table merging and numbering: ${editor}`, async () => {
 const browser = await chromium.launch({headless:true}); try { const page = await browser.newPage();
 const errors: string[]=[]; page.on('pageerror', e=>errors.push(e.message));
 await page.goto('file://' + resolve(editor));
 await page.evaluate(async () => {
   window.testEditor = new EditorJS({holder:'editor', tools:{table:{class:window.SaturnTable,config:{rows:3,cols:3,withHeadings:true}}},data:{blocks:[{type:'table',data:{withHeadings:true,content:[['H','H2','H3'],['a','b','c'],['d','e','f']]}}]}});
   await window.testEditor.isReady;
 });
 const cell=(r: number,c: number)=>page.locator('.tc-row').nth(r).locator('.tc-cell').nth(c);
 const openMenu = async () => { await page.getByRole('button', { name: 'Редактировать таблицу' }).click(); };
 const a = await cell(1,0).boundingBox(), b = await cell(2,1).boundingBox();
 if (!a || !b) throw Error('cells have no bounds');
 await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
 await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 }); await page.mouse.up();
 await openMenu(); await page.locator('.sp-pop:not(.closing)').getByText('Объединить ячейки',{exact:true}).click();
 let data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.merges.length!==1 || data.content[1][0]!=='a<br>b<br>d<br>e') throw Error(JSON.stringify(data));
 await openMenu(); await page.locator('.sp-pop:not(.closing)').getByText('Нумерованный столбец',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.numberedColumns[0]!==0 || data.content[2][0]!=='2' || data.merges[0].col!==1) throw Error(JSON.stringify(data));
 await page.evaluate(async data=>{await window.testEditor.render({blocks:[{type:'table',data}]})},data);
 if(await cell(2,1).evaluate(el=>getComputedStyle(el).display)!=='none') throw Error('merge not restored');
 await cell(1,1).click(); await openMenu(); await page.locator('.sp-pop:not(.closing)').getByText('Разделить ячейки',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.merges.length) throw Error('split failed');
 await cell(1,0).click(); await openMenu(); await page.locator('.sp-pop:not(.closing)').getByText('Убрать нумерацию',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.numberedColumns.length) throw Error('numbering not removed');
 await page.getByRole('button', { name: 'Выделить столбец 2' }).click();
 await openMenu(); await page.locator('.sp-pop:not(.closing)').getByText('Объединить ячейки',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.merges[0]?.rows !== 3 || data.merges[0]?.col !== 1) throw Error('column selection failed');
 const structural = await page.evaluate(() => {
  const api={styles:{block:'ce-block__content'}, i18n:{t:(s: string)=>s}};
  const t=new SaturnTable({api,config:{},readOnly:false,block:{},data:{withHeadings:true,content:[['H','N'],['A','1'],['B','2']],merges:[{row:1,col:0,rows:2,cols:1}],numberedColumns:[1]}});
  document.body.append(t.render()); t.table.addRow(2); let a=t.save();
  t.table.deleteRow(3); let b=t.save(); t.table.deleteRow(2); let c=t.save();
  return {a,b,c};
 });
 if(structural.a.merges[0].row!==2 || structural.a.content[3][1]!=='3' || structural.b.merges.length!==0 || structural.b.content[2][0]!=='A' || structural.c.content[1][1]!=='1') throw Error(JSON.stringify(structural));
 if(errors.length) throw Error(errors.join('\n'));
 } finally { await browser.close(); }
});
