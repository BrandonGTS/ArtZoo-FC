import assert from 'node:assert/strict';
import test from 'node:test';
import { mainlandPhoneDigits, mainlandPhoneMessage } from '../../apps/web/components/account/phone-input.ts';
import { normalizePhone } from '../../apps/web/server/astra/auth/password.ts';

test('本地、区号和带分隔符的输入与 Astra 注册、登录使用同一个手机号', () => {
  for (const second of '3456789') {
    const digits = '1' + second + '0'.repeat(9);
    const split = digits.slice(0, 3) + ' 0000-0000';
    for (const value of [
      digits,
      '+86' + digits,
      '0086' + digits,
      ' ' + split + ' ',
      '+86 ' + split,
      '0086-' + split
    ]) {
      const national = mainlandPhoneDigits(value);
      assert.equal(national, digits);
      assert.equal(normalizePhone(value), '+86' + national);
      assert.equal(normalizePhone(national), normalizePhone(value));
    }
  }
});

test('未完成的输入、境外区号、座机、全角或夹杂隐藏字符的号码不能通过表单', () => {
  const digits = '13' + '0'.repeat(9);
  for (const input of [
    '',
    '   ',
    '+86',
    '138',
    digits.slice(1),
    digits + '0',
    '86' + digits,
    '+860086' + digits,
    '+852' + '0'.repeat(8),
    '+886' + '0'.repeat(9),
    '+1' + digits,
    '010' + '0'.repeat(8),
    '12' + '0'.repeat(9),
    digits + 'x',
    '１３' + '０'.repeat(9),
    '13\t' + '0'.repeat(9),
    '13\u200b' + '0'.repeat(9)
  ]) {
    assert.equal(mainlandPhoneDigits(input), null);
    assert.throws(
      () => normalizePhone(input),
      (error) => error.code === 'VALIDATION_ERROR' && !!error.fieldErrors?.phone
    );
  }
  assert.match(mainlandPhoneMessage, /11位.*大陆手机号/);
});
