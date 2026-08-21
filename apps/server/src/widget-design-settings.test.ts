import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import { parseWidgetSettingsPatch } from './console-widget-settings.ts';

function pngBytes(width = 256, height = 256, size = 24): Buffer {
  const bytes = Buffer.alloc(size);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

test('widget design settings accept locale and a normalized avatar with a server-owned digest', () => {
  const bytes = pngBytes();
  const parsed = parseWidgetSettingsPatch({
    config: { locale: 'sk', assistant: { avatar: { pngBase64: bytes.toString('base64') } } },
  });

  assert.equal(parsed.status, 'valid');
  if (parsed.status !== 'valid') return;
  assert.equal(parsed.updates.locale, 'sk');
  assert.deepEqual(parsed.updates.assistant_avatar_bytes, bytes);
  assert.equal(parsed.updates.assistant_avatar_sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(parsed.updates.assistant_avatar_updated_at instanceof Date);
});

test('avatar omission preserves storage while null removes every nullable avatar field', () => {
  const omitted = parseWidgetSettingsPatch({ config: { assistant: { displayName: 'Panda' } } });
  assert.equal(omitted.status, 'valid');
  if (omitted.status === 'valid') assert.equal('assistant_avatar_bytes' in omitted.updates, false);

  const removed = parseWidgetSettingsPatch({ config: { assistant: { avatar: null } } });
  assert.equal(removed.status, 'valid');
  if (removed.status !== 'valid') return;
  assert.equal(removed.updates.assistant_avatar_bytes, null);
  assert.equal(removed.updates.assistant_avatar_sha256, null);
  assert.equal(removed.updates.assistant_avatar_updated_at, null);
});

test('avatar validation rejects malformed base64, signature, dimensions, and normalized output size', () => {
  const cases = [
    { input: 'not base64!', reason: 'invalid_assistant_avatar' },
    { input: Buffer.alloc(24).toString('base64'), reason: 'invalid_assistant_avatar' },
    { input: pngBytes(255, 256).toString('base64'), reason: 'invalid_assistant_avatar' },
    { input: pngBytes(256, 256, 320 * 1024 + 1).toString('base64'), reason: 'assistant_avatar_too_large' },
  ];

  for (const avatar of cases) {
    assert.deepEqual(
      parseWidgetSettingsPatch({ config: { assistant: { avatar: { pngBase64: avatar.input } } } }),
      { status: 'invalid', reason: avatar.reason },
    );
  }
});

test('invalid locale or avatar fails the whole settings patch before any partial update is returned', () => {
  assert.deepEqual(parseWidgetSettingsPatch({ name: 'Changed', config: { locale: 'de' } }), {
    status: 'invalid', reason: 'invalid_locale',
  });
  assert.deepEqual(parseWidgetSettingsPatch({ name: 'Changed', config: { assistant: { avatar: { pngBase64: 'bad' } } } }), {
    status: 'invalid', reason: 'invalid_assistant_avatar',
  });
});
