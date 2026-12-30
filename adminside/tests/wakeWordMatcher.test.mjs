import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWakeWordTranscript,
  isSleepCommand,
  parseVoiceConfirmationCommand,
} from '../src/components/ai/wakeWordMatcher.js';

test('parseWakeWordTranscript matches Hello/Hey RizeWorld and STT variants', () => {
  const cases = [
    'Hello RizeWorld',
    'hey rizeworld',
    'Hello Rize World!',
    'Hey Rise World',
    'hey rize work',
    'hello rice world',
    'Hello Rize-World',
    'hey reyz world',
    'hello ryze word',
    'hi riz wall',
  ];

  for (const phrase of cases) {
    const res = parseWakeWordTranscript(phrase);
    assert.equal(res.matched, true, `Expected "${phrase}" to match wake word`);
    assert.equal(res.trailingQuery, '');
  }
});

test('parseWakeWordTranscript extracts trailing command if spoken together', () => {
  const res = parseWakeWordTranscript('Hey RizeWorld show today revenue');
  assert.equal(res.matched, true);
  assert.equal(res.trailingQuery, 'show today revenue');
});

test('parseWakeWordTranscript ignores normal conversation without wake phrase', () => {
  const res = parseWakeWordTranscript('show me pending client payments');
  assert.equal(res.matched, false);
  assert.equal(res.trailingQuery, 'show me pending client payments');
});

test('isSleepCommand detects exit phrases', () => {
  assert.equal(isSleepCommand('bye'), true);
  assert.equal(isSleepCommand('stop listening'), true);
  assert.equal(isSleepCommand('band karo'), true);
  assert.equal(isSleepCommand('show revenue'), false);
});

test('parseVoiceConfirmationCommand detects confirm and cancel phrases', () => {
  assert.equal(parseVoiceConfirmationCommand('yes'), 'confirm');
  assert.equal(parseVoiceConfirmationCommand('Haan kar do'), 'confirm');
  assert.equal(parseVoiceConfirmationCommand('confirm please'), 'confirm');
  assert.equal(parseVoiceConfirmationCommand('nahi'), 'cancel');
  assert.equal(parseVoiceConfirmationCommand('cancel karo'), 'cancel');
  assert.equal(parseVoiceConfirmationCommand('show revenue'), null);
});
