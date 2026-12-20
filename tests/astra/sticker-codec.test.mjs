import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import {
  stickers,
  stickerToken,
  stickerParts,
  stickerLabelText
} from '../../apps/web/components/stickers/sticker-codec.ts';
import {
  StickerNode,
  inlineDocument,
  inlineExtensions,
  inlineText,
  inlinePaste,
  inlineCompositionResult,
  queueInlineExternal
} from '../../apps/web/components/stickers/inline-document.ts';
import { GUEST_TEXT_ONLY_ERROR } from '../../apps/web/components/guest-contact/text-policy.ts';
import { validateContact } from '../../apps/web/app/preview/contact/preview-contact.ts';

const require = createRequire(new URL('../../apps/web/package.json', import.meta.url));
const { getSchema } = require('@tiptap/react');
const { EditorState, TextSelection } = require('@tiptap/pm/state');
const { history, undo, redo } = require('@tiptap/pm/history');
const schema = getSchema(
  inlineExtensions({ limit: () => 1000, composing: () => false, rejected: assert.fail })
);

test('29 枚贴纸在编辑、存储与文字摘要间往返，紧邻的标记也保持次序', () => {
  const ids = Array.from({ length: 29 }, (_, index) => String(index + 1).padStart(2, '0'));
  assert.deepEqual(stickers.map((item) => item.id).sort(), ids);
  const text = '🐾' + stickers.map(({ id }) => '[rs1:' + id + ']').join('') + '\n尾行';
  assert.deepEqual(stickerParts(text), ['🐾', ...stickers, '\n尾行']);
  assert.equal(
    stickerLabelText(text),
    '🐾' + stickers.map(({ label }) => '[' + label + ']').join('') + '\n尾行'
  );
  assert.equal(inlineText(schema.nodeFromJSON(inlineDocument(text)).toJSON()), text);
});

test('粘贴 HTML 不能创建图片，已有贴纸也只从本站清单取地址与说明', () => {
  assert.deepEqual(StickerNode.config.parseHTML(), []);
  const render = (id) =>
    StickerNode.config.renderHTML({
      node: { attrs: { id, src: 'https://invalid.example/other.png', alt: '替换文字', onerror: 'invalid' } }
    });
  for (const item of stickers) {
    const [tag, attrs] = render(item.id);
    assert.equal(tag, 'img');
    assert.equal(attrs.src, item.url);
    assert.ok(attrs.src.startsWith('/artzoo/optimized/stickers/'));
    assert.equal(attrs.alt, '[' + item.label + ']');
    assert.equal(attrs.draggable, 'false');
    assert.equal(attrs.onerror, undefined);
  }
  assert.deepEqual(render('99'), ['span', {}, '[表情]']);
  const pasted = '<img src="other.png">\r\n[rs1:07]';
  assert.deepEqual(inlinePaste(pasted), [
    { type: 'text', text: '<img src="other.png">' },
    { type: 'hardBreak' },
    { type: 'sticker', attrs: { id: '07' } }
  ]);
});

test('未知或残缺标记保留原文，游客留言只拒绝有效图片标记，QQ 与正文同时校验', () => {
  const text = '🙂[rs1:00][rs1:99][rs1:1][rs2:01][rs1:０１][rs1:';
  assert.equal(stickerToken('99'), null);
  assert.deepEqual(stickerParts(text), [text]);
  assert.equal(stickerLabelText(text), text);
  assert.deepEqual(validateContact({ qq: '123456789012', message: text }), {});
  for (const { id } of stickers) {
    const token = stickerToken(id);
    const errors = validateContact({ qq: '', message: text + token });
    assert.ok(errors.qq);
    assert.equal(errors.message, GUEST_TEXT_ONLY_ERROR);
  }
});

test('现用输入框的贴纸整体替换选区，撤销和重做不破坏前后文字', () => {
  let state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON(inlineDocument('前选后')),
    plugins: [history()]
  });
  const dispatch = (transaction) => {
    state = state.apply(transaction);
  };
  const value = () => inlineText(state.doc.toJSON());
  dispatch(state.tr.setSelection(TextSelection.create(state.doc, 2, 3)));
  dispatch(state.tr.replaceSelectionWith(schema.nodes.sticker.create({ id: '01' })));
  assert.equal(value(), '前[rs1:01]后');
  assert.equal(undo(state, dispatch), true);
  assert.equal(value(), '前选后');
  assert.equal(redo(state, dispatch), true);
  assert.equal(value(), '前[rs1:01]后');
});

test('输入法组合期间忽略延迟回显，超限可回退，外部清空优先于旧草稿', () => {
  const pending = queueInlineExternal('旧', '旧', null);
  assert.equal(pending, null);
  assert.deepEqual(inlineCompositionResult('边界', '旧', pending, 2), { kind: 'accept', value: '边界' });
  assert.deepEqual(inlineCompositionResult('超出字数', '旧', pending, 2), { kind: 'restore', value: '旧' });
  const cleared = queueInlineExternal('', '旧', pending);
  assert.deepEqual(inlineCompositionResult('超出字数', '旧', cleared, 2), { kind: 'external', value: '' });
});
