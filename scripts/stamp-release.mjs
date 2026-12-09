import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('../public/',import.meta.url);
const files=(await readdir(root)).filter(name=>/\.(js|css)$/.test(name)).sort();
const versions={};
for(const name of files) {
  const data=await readFile(new URL(name,root));
  versions[name]=createHash('sha256').update(data).digest('hex').slice(0,12);
}
const imports=Object.fromEntries(files.filter(name=>name.endsWith('.js')).map(name=>['./'+name,'./'+name+'?v='+versions[name]]));
const index=new URL('index.html',root);
const before=await readFile(index,'utf8');
const map='<!-- release-map -->\n<script type="importmap">'+JSON.stringify({imports},null,2)+'</script>\n<!-- /release-map -->';
const html=before.replace(/<!-- release-map -->[\s\S]*?<!-- \/release-map -->/,map)
  .replace(/(href|src)="\.\/([a-z-]+\.(?:js|css))(?:\?v=[a-z0-9]+)?"/g,(match,attr,name)=>attr+'="./'+name+'?v='+versions[name]+'"');
if(!html.includes(map))throw Error('Missing release map in index.html');
if(process.argv.includes('--check')){
  if(before!==html)throw Error('Refresh browser module versions with npm run prepare-release');
}else if(before!==html)await writeFile(index,html);
