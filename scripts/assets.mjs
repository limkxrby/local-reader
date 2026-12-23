import { writeFile, readFile } from 'node:fs/promises';

let notices='Third-party software distributed with Local Reader\n\n';
for(const name of ['react','react-dom','scheduler','@mozilla/readability','dompurify','idb','pdfjs-dist']) {
  const pkg=JSON.parse(await readFile(`node_modules/${name}/package.json`,'utf8'));
  notices+=`\n=== ${name} ${pkg.version} (${pkg.license}) ===\n`;
  let found=false;
  for(const filename of ['LICENSE','LICENSE.md','LICENSE.txt','LICENSE-MIT','LICENSE-MPL']) {
    try { notices+=await readFile(`node_modules/${name}/${filename}`,'utf8');notices+='\n';found=true; } catch {}
  }
  if(!found)throw new Error(`Missing license text for ${name}`);
}
await writeFile('public/THIRD_PARTY_NOTICES.txt',notices);
