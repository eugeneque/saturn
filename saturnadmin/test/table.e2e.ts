import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { test } from 'node:test';

declare global { interface Window { testEditor: any; SaturnTable: any } }
declare const EditorJS: any;
declare const SaturnTable: any;

for (const editor of ['../saturnweb/editor/index.html', '../saturnmacos/Resources/editor/index.html']) test(`table merging and numbering: ${editor}`, async () => {
 const browser = await chromium.launch({headless:true}); const page = await browser.newPage();
 const errors: string[]=[]; page.on('pageerror', e=>errors.push(e.message));
 await page.goto('file://' + resolve(editor));
 await page.evaluate(async () => {
   window.testEditor = new EditorJS({holder:'editor', tools:{table:{class:window.SaturnTable,config:{rows:3,cols:3,withHeadings:true}}},data:{blocks:[{type:'table',data:{withHeadings:true,content:[['H','H2','H3'],['a','b','c'],['d','e','f']]}}]}});
   await window.testEditor.isReady;
 });
 const cell=(r: number,c: number)=>page.locator('.tc-row').nth(r).locator('.tc-cell').nth(c);
 await cell(1,0).click(); await cell(2,1).click({modifiers:['Shift']});
 await page.getByText('Объединить',{exact:true}).click();
 let data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.merges.length!==1 || data.content[1][0]!=='a<br>b<br>d<br>e') throw Error(JSON.stringify(data));
 await page.getByText('Нумерованный столбец',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.numberedColumns[0]!==3 || data.content[2][3]!=='2') throw Error(JSON.stringify(data));
 await page.evaluate(async data=>{await window.testEditor.render({blocks:[{type:'table',data}]})},data);
 if(await cell(2,0).evaluate(el=>getComputedStyle(el).display)!=='none') throw Error('merge not restored');
 await cell(1,0).click(); await page.getByText('Разделить',{exact:true}).click();
 data=await page.evaluate(async()=> (await window.testEditor.save()).blocks[0].data);
 if(data.merges.length) throw Error('split failed');
 const structural = await page.evaluate(() => {
  const api={styles:{block:'ce-block__content'}, i18n:{t:(s: string)=>s}};
  const t=new SaturnTable({api,config:{},readOnly:false,block:{},data:{withHeadings:true,content:[['H','N'],['A','1'],['B','2']],merges:[{row:1,col:0,rows:2,cols:1}],numberedColumns:[1]}});
  document.body.append(t.render()); t.table.addRow(2); let a=t.save();
  t.table.deleteRow(3); let b=t.save(); t.table.deleteRow(2); let c=t.save();
  return {a,b,c};
 });
 if(structural.a.merges[0].row!==2 || structural.a.content[3][1]!=='3' || structural.b.merges.length!==0 || structural.b.content[2][0]!=='A' || structural.c.content[1][1]!=='1') throw Error(JSON.stringify(structural));
 if(errors.length) throw Error(errors.join('\n'));
 console.log('merge, numbering, save, reload and split passed'); await browser.close();
});
