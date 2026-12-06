import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile, copyFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const output = resolve('../../outputs/chrome-web-store-kit-1.1.0');
await mkdir(join(output, 'screenshots'), {recursive:true});
await mkdir(join(output, 'raw-screenshots'), {recursive:true});
const profile = await mkdtemp('C:/Users/ako/Documents/Codex/local-reader-preview-');
const context = await chromium.launchPersistentContext(profile, {channel:'chromium',headless:true,args:[`--disable-extensions-except=${resolve('dist')}`,`--load-extension=${resolve('dist')}`]});
try {
  const worker=context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const base=`chrome-extension://${new URL(worker.url()).host}`;
  const page=await context.newPage();
  await page.setViewportSize({width:1280,height:800});
  await page.goto(`${base}/library.html`);
  const evidence='A strong research workflow keeps the original evidence close to the conclusions. Save a readable source, highlight the passage that matters, and write down why it matters. A local copy remains available when a page changes or the network disappears.';
  const items=[['How to build a research library that lasts','research','methods'],['Reading deeply in a distracted world','reading','reading'],['A practical guide to evaluating evidence','evidence','methods'],['Notes that connect ideas across sources','notes','writing']].map(([title,slug,tag],i)=>({url:`https://example.com/${slug}`,title,byline:'Local Reader demo',savedAt:1795000000000-i*86400000,content:`<h2>Keep your sources within reach</h2><p>${evidence}</p><h2>Make room for your own thinking</h2><p>Separate the source from your interpretation. Highlights record the evidence; personal notes record the questions you want to explore next.</p><p>${evidence}</p>`,text:evidence,tags:[tag],favorite:i===0,state:'unread',source:'saved',notes:i===0?'Research question: How can we keep useful evidence accessible?\n\nCompare this approach with the evidence guide. Preserve source links when sharing findings.':'',annotations:i===0?[{id:'demo',quote:'A local copy remains available when a page changes or the network disappears.',prefix:'',suffix:'',note:'This is the key reason to keep an offline research library.',createdAt:1795000000000}]:[],deleted:false}));
  items[0].annotations=[];
  await page.getByLabel('Restore backup file').setInputFiles({name:'demo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({format:'local-reader',version:3,articles:items}))});
  await page.getByRole('button',{name:'Dismiss message'}).click();
  // Keep demo quotations unique so the real highlight renderer can anchor them.
  await page.getByRole('heading',{name:items[0].title,exact:true}).click();
  await page.locator('.reader-content p').first().evaluate(node=>{const range=document.createRange();range.selectNodeContents(node);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);});
  await page.getByLabel('Article text',{exact:true}).dispatchEvent('mouseup');
  await page.getByRole('button',{name:'Save selected highlight',exact:true}).click();
  await page.getByLabel('Highlight note',{exact:true}).fill('Keep the evidence close to the conclusion. Useful for my research workflow.');
  await page.getByRole('button',{name:'Save highlight note',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('fieldset[aria-busy="true"]'));
  await page.getByRole('button',{name:'Dismiss message'}).click();
  await page.getByRole('button',{name:'Back to library'}).click();
  const shots=[];
  async function capture(name,title,subtitle,locator){
    const file=join(output,'raw-screenshots',`${name}.png`);
    if(locator)await locator.screenshot({path:file});else await page.screenshot({path:file});
    shots.push({name,title,subtitle,file});
  }
  await page.evaluate(()=>window.scrollTo(0,260));
  await capture('01-library','Good reads. Yours to keep.','Save articles locally. Find them with search, tags, and favorites.');
  await page.getByRole('heading',{name:items[0].title,exact:true}).click();
  await page.locator('.reader-content').evaluate(node=>window.scrollTo(0,node.getBoundingClientRect().top+window.scrollY-28));
  await capture('02-offline-reader','Read without the noise.','A clean text copy stays on this device for offline reading.');
  await page.locator('.notes').evaluate(node=>window.scrollTo(0,node.getBoundingClientRect().top+window.scrollY-28));
  await capture('03-notes-highlights','Keep the passage. Add your thinking.','Save highlights with personal notes and keep the source link.');
  await page.getByRole('button',{name:'Copy research brief'}).scrollIntoViewIfNeeded();
  await capture('04-research-export','Bring your sources to your next question.','Export Markdown or copy a research brief to paste into an AI assistant.');
  await page.getByRole('button',{name:'Back to library'}).click();
  await page.getByLabel('Choose Pocket CSV').setInputFiles({name:'pocket.csv',mimeType:'text/csv',buffer:Buffer.from('title,url,time_added,tags,status\nA field guide to better questions,https://example.com/questions,1700000000,research,0\nLearning through careful reading,https://example.com/learning,1700000001,reading,0')});
  await page.getByRole('dialog').waitFor();
  await capture('05-import','Bring your reading list with you.','Preview Pocket CSV imports. Omnivore folder import is also included.');
  const design=await context.newPage();
  const copy=[
    {title:'Save it now.<br>Read it later.<br>Even offline.',body:'A quiet home for the articles you want to keep. Your reading library stays on this device.',points:['Offline text copies','Search, tags & favorites','No account required']},
    {title:'Less clutter.<br>More reading.',body:'Return to a clean article view whenever you are ready — including when you are offline.',points:['Readable article text','Editable titles','Original source links']},
    {title:'Keep the idea.<br>Add your<br>perspective.',body:'Highlight the passage that matters, then capture the questions and connections it inspires.',points:['Saved text highlights','Notes for every source','Search your annotations']},
    {title:'Your research.<br>Ready to share.',body:'Take saved sources into your next question with Markdown exports and a copyable research brief.',points:['Export articles as Markdown','Copy briefs for AI assistants','You choose what to share']},
    {title:'A fresh home<br>for your<br>reading list.',body:'Bring your saved links and supported exports into a library that lives on your device.',points:['Pocket CSV import','Omnivore folder import','Preview before importing']},
  ];
  let index=0;
  for(const shot of shots){
    const image=(await readFile(shot.file)).toString('base64');
    await design.setViewportSize({width:1280,height:800});
    const text=copy[index++];
    await design.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#203b30;font-family:Arial,sans-serif}.canvas{position:absolute;inset:28px;background:linear-gradient(145deg,#eef4ef,#dce9e2);border:1px solid #d7e2d9;border-radius:20px;overflow:hidden}.copy{position:absolute;left:48px;top:48px;width:408px}.brand{display:flex;align-items:center;gap:10px;font-size:21px;font-weight:700}.mark{background:#315747;color:#fff8e2;font:32px Georgia;border-radius:9px;padding:0 6px 4px}.pill{display:inline-block;margin-top:40px;border:1px solid #d0dfd4;border-radius:20px;padding:7px 13px;font-size:11px;letter-spacing:1.2px;color:#40765a}h1{font-size:53px;line-height:1.07;letter-spacing:-2px;margin:24px 0 20px;font-weight:750}p{font-size:18px;line-height:1.55;color:#5e7769;margin:0 0 25px;max-width:365px}ul{padding:0;list-style:none;font-size:16px}li{margin:17px 0}li:before{content:'✓';display:inline-flex;justify-content:center;align-items:center;width:20px;height:20px;border-radius:50%;background:#3c805d;color:white;margin-right:12px;font-size:13px}.frame{position:absolute;left:493px;top:96px;width:665px;height:574px;border:1px solid #d5e0d6;border-radius:13px;overflow:hidden;box-shadow:0 18px 40px #254a3330;background:#fbfaf6}.bar{height:38px;background:#fff;display:flex;align-items:center;gap:7px;padding:0 15px;color:#496153;font-size:11px;border-bottom:1px solid #e5e9df}.dot{width:6px;height:6px;border-radius:50%;background:#bdd0c2}.bar b{margin-left:8px}.image{height:536px;overflow:hidden}.image img{display:block;width:900px;max-width:none;transform:translateX(-180px)}.footer{position:absolute;bottom:29px;right:38px;font-size:11px;letter-spacing:.3px;color:#6d8275}</style><div class="canvas"><div class="copy"><div class="brand"><span class="mark">lr.</span> Local Reader</div><span class="pill">LOCAL BY DEFAULT · NO ACCOUNT</span><h1>${text.title}</h1><p>${text.body}</p><ul>${text.points.map(p=>`<li>${p}</li>`).join('')}</ul></div><div class="frame"><div class="bar"><span class="dot"></span><span class="dot"></span><span class="dot"></span><b>Local Reader</b></div><div class="image"><img src="data:image/png;base64,${image}"></div></div><div class="footer">Actual extension UI · demo articles · ${index} / 5</div></div>`);
    await design.screenshot({path:join(output,'screenshots',`${shot.name}.png`)});
  }
  const icon=(await readFile('dist/icons/icon-128.png')).toString('base64');
  for(const [name,w,h] of [['promo-small-440x280',440,280],['promo-marquee-1400x560',1400,560]]){
    await design.setViewportSize({width:w,height:h});
    await design.setContent(`<style>body{margin:0;background:#244c3e;color:#faf6e8;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center}img{width:${w===440?64:110}px}h1{font:${w===440?38:66}px Georgia;margin:10px 0}p{font-size:${w===440?17:26}px;line-height:1.5;margin:8px 0;color:#dce7d3}.line{font-size:${w===440?12:17}px;letter-spacing:2px;color:#c1d6ba;margin-top:17px}</style><main><img src="data:image/png;base64,${icon}"><h1>Local Reader</h1><p>Save locally. Read offline.<br>Keep your sources.</p><div class="line">NO ACCOUNT REQUIRED</div></main>`);
    await design.screenshot({path:join(output,`${name}.png`)});
  }
  await copyFile('dist/icons/icon-128.png',join(output,'store-icon-128.png'));
  console.log(output);
} finally {await context.close();if(!profile.startsWith('C:/Users/ako/Documents/Codex/local-reader-preview-'))throw Error('Unexpected profile');await rm(profile,{recursive:true,force:true});}
