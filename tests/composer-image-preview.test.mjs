import {test} from 'node:test';
import assert from 'node:assert/strict';

// The composer preview is client-side, so drive createComposer with a small
// DOM stub: typing an uploaded image URL shows a thumbnail, sending clears
// it, and the remove button takes the URL out of the draft.
class Stub {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.dataset = {}; this.style = {};
    this.className = ''; this.hidden = false; this.disabled = false;
    this.value = ''; this.textContent = ''; this.scrollHeight = 0;
    this.selectionStart = 0; this.selectionEnd = 0;
    this._handlers = {};
    this.classList = {toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false};
  }
  addEventListener(type, fn) { (this._handlers[type] ??= []).push(fn); }
  fire(type, event = {}) { for (const fn of this._handlers[type] ?? []) fn(event); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute() {} removeAttribute() {}
  querySelector(sel) { return sel === '[type=submit]' ? this._submit : null; }
  setRangeText() {} setSelectionRange() {} focus() {}
}
globalThis.document = {createElement: (tag) => new Stub(tag), addEventListener: () => {}};
globalThis.matchMedia = () => ({matches: false});

const {createComposer} = await import('../public/chat-composer.js');
const uploaded = 'https://dsxmuse.example.test/api/v1/uploads/11111111-2222-3333-4444-555555555555.png';

function makeComposer() {
  const input = new Stub('textarea');
  const form = new Stub('form');
  form._submit = new Stub('button');
  const preview = new Stub('div');
  const composer = createComposer({
    input, form, popup: new Stub('div'), mentionButton: new Stub('button'),
    replyBar: new Stub('div'), replyName: new Stub('strong'), replyText: new Stub('span'),
    cancelReply: new Stub('button'), feedback: new Stub('span'), counter: new Stub('span'),
    preview, getMembers: () => [], getMe: () => ({id: 'me'}), onSubmit: () => {},
  });
  return {composer, input, preview};
}

test('an uploaded image URL in the draft shows a thumbnail preview', () => {
  const {input, preview} = makeComposer();
  input.value = `看这张图\n${uploaded}`;
  input.fire('input');
  assert.equal(preview.hidden, false);
  const item = preview.children[0];
  assert.equal(item.className, 'image-preview-item');
  assert.equal(item.children[0].src, uploaded);
});

test('sending clears the input and the preview', () => {
  const {composer, input, preview} = makeComposer();
  input.value = uploaded;
  input.fire('input');
  assert.equal(preview.hidden, false);
  composer.sent();
  assert.equal(input.value, '');
  assert.equal(preview.hidden, true);
  assert.equal(preview.children.length, 0);
});

test('the preview remove button takes the URL out of the draft', () => {
  const {input, preview} = makeComposer();
  input.value = `caption\n${uploaded}`;
  input.fire('input');
  assert.equal(preview.children.length, 1);
  preview.children[0].children[1].fire('click');
  assert.doesNotMatch(input.value, /uploads/);
  assert.match(input.value, /caption/);
  assert.equal(preview.hidden, true);
});

test('a non-image URL in the draft shows no preview', () => {
  const {input, preview} = makeComposer();
  input.value = '看看 https://example.test/page.html 好吗';
  input.fire('input');
  assert.equal(preview.hidden, true);
  assert.equal(preview.children.length, 0);
});
