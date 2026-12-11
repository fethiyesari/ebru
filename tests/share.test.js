import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { shareSheet, shareStory, shareMessage, networkLink } from '../js/share.js';

const STUDIO = 'https://example.com/ebru/';
const sheet = () => ({
  image: new Blob(['jpeg'], { type: 'image/jpeg' }),
  png: () => Promise.resolve(new Blob(['png'], { type: 'image/png' })),
  fileName: 'ebru-test',
  url: STUDIO,
});

const stubbed = [];
function stub(target, name, value) {
  stubbed.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
  Object.defineProperty(target, name, { value, configurable: true, writable: true });
}

afterEach(() => {
  for (const [target, name, original] of stubbed.reverse()) {
    if (original) Object.defineProperty(target, name, original);
    else delete target[name];
  }
  stubbed.length = 0;
});

test('the message invites people to try the studio', () => {
  assert.match(shareMessage(STUDIO), /Try it yourself: https:\/\/example\.com\/ebru\/$/);
});

test('the print goes to the share sheet as a JPEG file with the message', async () => {
  let shared = null;
  stub(navigator, 'canShare', ({ files }) => files.every((file) => file.type === 'image/jpeg'));
  stub(navigator, 'share', async (data) => {
    shared = data;
  });
  assert.equal(await shareSheet(sheet()), 'shared');
  assert.equal(shared.files[0].name, 'ebru-test.jpg');
  assert.equal(shared.text, shareMessage(STUDIO));
});

test('closing the share sheet is reported as an abort', async () => {
  stub(navigator, 'canShare', () => true);
  stub(navigator, 'share', async () => {
    throw new DOMException('closed', 'AbortError');
  });
  await assert.rejects(shareSheet(sheet()), { name: 'AbortError' });
});

test('without file sharing the picture and the message are copied', async () => {
  let written = null;
  stub(navigator, 'clipboard', { write: async (items) => (written = items) });
  stub(globalThis, 'window', globalThis);
  stub(globalThis, 'ClipboardItem', class {
    constructor(types) {
      this.types = types;
    }
  });
  assert.equal(await shareSheet(sheet()), 'copied-image');
  const { types } = written[0];
  assert.equal((await types['image/png']).type, 'image/png');
  assert.equal(await types['text/plain'].text(), shareMessage(STUDIO));
});

test('a clipboard that refuses pictures still gets the message', async () => {
  let copied = null;
  stub(console, 'warn', () => {});
  stub(navigator, 'clipboard', {
    write: async () => {
      throw new Error('images not allowed');
    },
    writeText: async (text) => (copied = text),
  });
  stub(globalThis, 'window', globalThis);
  stub(globalThis, 'ClipboardItem', class {});
  assert.equal(await shareSheet(sheet()), 'copied-link');
  assert.equal(copied, shareMessage(STUDIO));
});

test('each network opens a post that carries the studio link', () => {
  const whatsapp = new URL(networkLink('whatsapp', STUDIO));
  assert.equal(whatsapp.host, 'wa.me');
  assert.equal(whatsapp.searchParams.get('text'), shareMessage(STUDIO));

  const x = new URL(networkLink('x', STUDIO));
  assert.equal(x.host, 'x.com');
  assert.equal(x.searchParams.get('url'), STUDIO);
  assert.match(x.searchParams.get('text'), /Try it yourself/);

  const facebook = new URL(networkLink('facebook', STUDIO));
  assert.equal(facebook.host, 'www.facebook.com');
  assert.equal(facebook.searchParams.get('u'), STUDIO);

  assert.throws(() => networkLink('myspace', STUDIO));
});

test('a story picture goes to the share sheet on its own', async () => {
  let shared = null;
  stub(navigator, 'canShare', () => true);
  stub(navigator, 'share', async (data) => {
    shared = data;
  });
  const story = new Blob(['jpeg'], { type: 'image/jpeg' });
  assert.equal(await shareStory({ story, fileName: 'ebru-test' }), 'shared');
  assert.deepEqual(Object.keys(shared), ['files']);
  assert.equal(shared.files[0].name, 'ebru-test-story.jpg');
});
