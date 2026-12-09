import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// renderText needs a DOM, and the repo has no DOM test harness, so install a
// minimal stub: elements serialize to HTML, text is always escaped, and
// properties (href/src/alt/...) are set as properties, never via innerHTML.
const escapeHtml=(value)=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
class TextNode{constructor(text){this.textContent=String(text);}serialize(){return escapeHtml(this.textContent);}}
class Element{
  constructor(tag){this.tagName=tag;this.className='';this.children=[];}
  append(...nodes){for(const node of nodes)this.children.push(node);}
  set textContent(value){this.children=value?[new TextNode(value)]:[];}
  get textContent(){return this.children.map((child)=>child.textContent??'').join('');}
  serialize(){
    const attrs=[];
    if(this.className)attrs.push(`class="${escapeHtml(this.className)}"`);
    for(const key of ['href','src','alt','target','rel','loading','scope'])if(this[key]!==undefined)attrs.push(`${key}="${escapeHtml(this[key])}"`);
    const inner=this.children.map((child)=>child.serialize?child.serialize():escapeHtml(child.textContent??'')).join('');
    if(this.tagName==='img')return `<img${attrs.length?' '+attrs.join(' '):''}>`;
    return `<${this.tagName}${attrs.length?' '+attrs.join(' '):''}>${inner}</${this.tagName}>`;
  }
}
class Fragment{constructor(){this.children=[];}append(...nodes){for(const node of nodes)this.children.push(node);}serialize(){return this.children.map((child)=>child.serialize()).join('');}}
globalThis.document={createElement:(tag)=>new Element(tag),createTextNode:(text)=>new TextNode(text),createDocumentFragment:()=>new Fragment()};

const {renderText}=await import('../public/chat-content.js');
const html=(text,mentions=[],people=[])=>renderText(text,mentions,people).serialize();
const img='https://muse.ai/files/abc/image-2bc1d0ce.png';

test('bare image URL renders inline as an image wrapped in a link',()=>{
  const out=html(`看这张图 ${img} 就这样`);
  assert.match(out,/ <a class="message-image-link" href="https:\/\/muse\.ai\/files\/abc\/image-2bc1d0ce\.png" target="_blank" rel="noopener noreferrer"><img class="message-image" src="https:\/\/muse\.ai\/files\/abc\/image-2bc1d0ce\.png" alt="" loading="lazy">/);
  assert.match(out,/看这张图/);assert.match(out,/就这样/);assert.doesNotMatch(out,/message-link/);
});

test('bare image URL with a query string still renders as an image',()=>{
  const out=html(`https://example.test/pic.jpg?v=2&x=1`);
  assert.match(out,/<img class="message-image" src="https:\/\/example\.test\/pic\.jpg\?v=2&amp;x=1"/);
});

test('Markdown image renders inline with its alt text',()=>{
  const out=html(`![截图](${img})`);
  assert.match(out,/<img class="message-image" src="https:\/\/muse\.ai\/files\/abc\/image-2bc1d0ce\.png" alt="截图" loading="lazy">/);
  assert.doesNotMatch(out,/!\[截图\]/);
});

test('non-image URL stays a plain link and never becomes an image',()=>{
  const out=html('看看 https://example.test/page.html 好吗');
  assert.match(out,/<a class="message-link" href="https:\/\/example\.test\/page\.html"/);
  assert.doesNotMatch(out,/<img/);
});

test('http image URL stays a link: only https renders as an image',()=>{
  const out=html('http://example.test/pic.png');
  assert.match(out,/message-link/);assert.doesNotMatch(out,/<img/);
});

test('javascript: and other non-URL text stays escaped, never an image or link',()=>{
  const out=html('javascript:alert(1) <script>alert(2)</script>');
  assert.doesNotMatch(out,/<img|<a /);assert.match(out,/&lt;script&gt;/);assert.doesNotMatch(out,/<script>/);
});

test('trailing punctuation after an image URL is kept as text, not part of the image URL',()=>{
  const out=html(`图在这里 ${img}。`);
  assert.match(out,/src="https:\/\/muse\.ai\/files\/abc\/image-2bc1d0ce\.png"/);
  assert.match(out,/<\/a>。/);
});

test('image URL inside a code span stays code, never an image',()=>{
  const out=html(`\`${img}\``);
  assert.match(out,/<code class="inline-code">https:\/\/muse\.ai\/files\/abc\/image-2bc1d0ce\.png<\/code>/);
  assert.doesNotMatch(out,/<img/);
});

test('chat stylesheet defines the inline-image rule',async()=>{
  const css=await readFile(new URL('../public/chat-workspace.css',import.meta.url),'utf8');
  assert.match(css,/\.message-image\s*\{\s*max-width:\s*100%;\s*display:\s*block;\s*margin:\s*6px 0;\s*border-radius:\s*8px;\s*\}/);
});
