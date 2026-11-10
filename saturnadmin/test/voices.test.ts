import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignVoices, parseTurns } from '../src/voices.ts';

test('голоса из вывода sherpa-onnx нумеруются по первому появлению', () => {
    const turns = parseTurns('Started\n0.318 -- 6.865 speaker_01\n7.0 -- 9.5 speaker_00\n10 -- 12 speaker_01\n');
    assert.deepEqual(turns, [{ start: 0.318, end: 6.865, voice: 0 }, { start: 7, end: 9.5, voice: 1 }, { start: 10, end: 12, voice: 0 }]);
    const out = assignVoices([{ start: 0.5, end: 6, text: 'а' }, { start: 7.2, end: 9, text: 'в' }, { start: 13, end: 13, text: 'г' }], turns);
    assert.deepEqual(out.map((s) => s.voice), [0, 1, 0]);
});

test('один голос — реплики не делятся', () => {
    const segs = [{ start: 0, end: 1, text: 'а' }];
    assert.deepEqual(assignVoices(segs, parseTurns('0 -- 5 speaker_00')), segs);
});
