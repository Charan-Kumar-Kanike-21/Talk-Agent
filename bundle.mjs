import { readFileSync, writeFileSync } from 'node:fs';
const file=name=>new URL('./public/'+name,import.meta.url);
const text=name=>readFileSync(file(name),'utf8');
const data=(name,mime)=>'data:'+mime+';base64,'+readFileSync(file(name)).toString('base64');
const css=text('style.css').replace('manrope-latin-wght-normal.woff2',data('manrope-latin-wght-normal.woff2','font/woff2'));
const js=text('app.js').replaceAll("'sample.wav'","window.sampleClip");
const scripts='window.sampleClip="'+data('sample.wav','audio/wav')+'";\n'+text('sample.js')+'\n'+js;
const apk=readFileSync(new URL('./Relay.apk',import.meta.url)).toString('base64');
const setup=readFileSync(new URL('./Setup.html',import.meta.url),'utf8');
const extra=`
const apkURL=URL.createObjectURL(new Blob([Uint8Array.from(atob("${apk}"),x=>x.charCodeAt(0))],{type:"application/vnd.android.package-archive"}));
document.querySelector('#install').href=apkURL;
const guide=URL.createObjectURL(new Blob([${JSON.stringify(setup).replaceAll('<','\\u003c')}.replace('href="Relay.apk" download','href="'+apkURL+'" download="Relay.apk"')],{type:'text/html'}));
document.addEventListener('click',event=>{const link=event.target.closest('a[href^="Setup.html"]');if(link)link.href=guide+link.hash},true);
`;
const page=text('index.html')
  .replace('<script src="theme.js"></script>',()=>'<script>'+text('theme.js')+'</script>')
  .replace('<link rel="stylesheet" href="style.css">',()=>'<style>'+css+'</style>')
  .replace('<script defer src="sample.js"></script>','')
  .replace('<script defer src="app.js"></script>','')
  .replace('href="Relay.apk" download','href="Relay.apk" download="Relay.apk"')
  .replace('</body>',()=>'<script>'+scripts+'\n'+extra+'</script></body>')
  .replace('</html>',()=>'<!-- '+text('LICENSE').replaceAll('--','—')+' -->\n</html>');
writeFileSync(new URL('./Relay.html',import.meta.url),page);
