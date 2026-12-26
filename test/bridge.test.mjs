import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createBridge } from '../bridge.mjs';

class Peer extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(value) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(value));
  }
  receive(event) { this.emit('message', Buffer.from(JSON.stringify(event))); }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
  ping() { this.emit('pong'); }
  of(name) { return this.sent.filter(e => (e.type || e.event) === name); }
}

function fixture(t) {
  const sockets = [], events = [], phone = new Peer();
  const bridge = createBridge({
    apiKey: 'test', owner: 'Alex', voice: 'cedar',
    onReady() { events.push('connected'); },
    onMessage(message) { events.push(message); },
    onEnd(reason) { events.push(reason); }
  }, class extends Peer {
    constructor() { super(); sockets.push(this); }
  });
  t.after(() => bridge.close());
  const attach = () => bridge.attach(phone, { streamSid: 'MZ1', callSid: 'CA1' });
  const configure = () => {
    sockets.at(-1).receive({ type: 'session.created' });
    sockets.at(-1).receive({ type: 'session.updated' });
  };
  return { phone, ai: sockets[0], sockets, bridge, events, attach, configure };
}

const sample = ms => Buffer.alloc(ms * 8, 0xa1).toString('base64');

test('early speech survives startup and out of order transcripts retain caller timestamps', t => {
  const { phone, ai, events, attach, configure } = fixture(t);
  attach();
  phone.receive({ event: 'media', media: { payload: sample(20) } });
  assert.deepEqual(ai.sent, []);
  assert.deepEqual(events, []);
  configure();
  ai.receive({ type: 'session.updated' });
  assert.deepEqual(events, ['connected']);
  assert.equal(ai.of('response.create').length, 1);
  const session = ai.of('session.update')[0].session;
  assert.equal(session.audio.input.format.type, 'audio/pcmu');
  assert.equal(session.audio.output.format.type, 'audio/pcmu');
  assert.equal(session.audio.output.voice, 'cedar');
  assert.equal(ai.of('input_audio_buffer.append')[0].audio, sample(20));
  for (const [id, time] of [['a', 0], ['b', 1270]]) {
    ai.receive({ type: 'input_audio_buffer.speech_started', item_id: id, audio_start_ms: time });
  }
  for (const id of ['b', 'a']) {
    ai.receive({ type: 'conversation.item.input_audio_transcription.completed', item_id: id, transcript: id });
  }
  assert.deepEqual(events.slice(1), [
    { role: 'caller', text: 'b', id: 'b', at: 1250 },
    { role: 'caller', text: 'a', id: 'a', at: 0 }
  ]);
});

test('prewarming cannot start speech before attachment, transcript waits for real playback', t => {
  const { phone, ai, events, attach, configure } = fixture(t);
  configure();
  assert.deepEqual(ai.of('response.create'), []);
  attach();
  const id = { item_id: 'hello' };
  ai.receive({ ...id, type: 'response.output_audio.delta', delta: sample(900) });
  ai.receive({ ...id, type: 'response.output_audio.done' });
  ai.receive({ ...id, type: 'response.output_audio_transcript.done', transcript: 'Hello' });
  assert.deepEqual(events, ['connected']);
  assert.ok(phone.of('media').length < 9);
  // The peer echoes a mark only after playing all preceding bytes.
  for (let i = 0; i < 9; ++i) phone.receive(phone.of('mark')[i]);
  const played = Buffer.concat(phone.of('media').map(e => Buffer.from(e.media.payload, 'base64')));
  assert.equal(played.toString('base64'), sample(900));
  assert.equal(events[1].role, 'agent');
  assert.equal(events[1].text, 'Hello');
  assert.equal(events[1].id, 'hello');
});

test('barge-in clears Twilio and discards stale chunks and acknowledgements', t => {
  const { phone, ai, events, attach, configure } = fixture(t);
  configure();
  attach();
  const id = { item_id: 'first', response_id: 'r1' };
  ai.receive({ type: 'response.created', response: { id: 'r1' } });
  ai.receive({ ...id, type: 'response.output_audio.delta', delta: sample(1000) });
  ai.receive({ ...id, type: 'response.output_audio_transcript.done', transcript: 'Hi there' });
  const marks = phone.of('mark');
  phone.receive(marks[0]);
  ai.receive({ type: 'input_audio_buffer.speech_started', item_id: 'q', audio_start_ms: 105 });
  assert.equal(phone.of('clear').length, 1);
  assert.deepEqual(ai.of('conversation.item.truncate'), [
    { type: 'conversation.item.truncate', item_id: 'first', content_index: 0, audio_end_ms: 100 }
  ]);
  assert.match(events[1].text, /Interrupted/);
  const count = phone.sent.length;
  ai.receive({ ...id, type: 'response.output_audio.delta', delta: sample(100) });
  for (const mark of marks.slice(1)) phone.receive(mark);
  assert.equal(phone.sent.length, count);
  ai.receive({ type: 'response.output_audio.delta', item_id: 'another', response_id: 'r2', delta: sample(20) });
  assert.equal(phone.of('media').at(-1).media.payload, sample(20));
});

test('caller stop tears down both sockets once, without restarting a live call', t => {
  const { phone, ai, events, attach, configure, bridge } = fixture(t);
  configure();
  attach();
  phone.receive({ event: 'stop' });
  phone.emit('close');
  ai.emit('error', new Error('late failure'));
  bridge.close();
  assert.deepEqual(events, ['connected', 'remote_end']);
  assert.equal(ai.readyState, 3);
  assert.equal(phone.readyState, 3);
});

test('an owner disconnect during startup cannot revive or double-end the call', t => {
  const { phone, ai, events, bridge, attach, configure } = fixture(t);
  bridge.close();
  assert.equal(attach(), false);
  configure();
  assert.equal(phone.readyState, 3);
  assert.equal(ai.readyState, 3);
  assert.deepEqual(events, []);
});

test('retry one dropped handshake, then never replay an established call', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { phone, ai, sockets, attach, configure, events } = fixture(t);
  attach();
  ai.close();
  t.mock.timers.tick(250);
  assert.equal(sockets.length, 2);
  configure();
  sockets[1].close();
  t.mock.timers.tick(500);
  assert.deepEqual(events, ['connected', 'ai_disconnected']);
  assert.equal(phone.readyState, 3);
  assert.equal(sockets.length, 2);
});

test('a silent startup times out, freeing the phone even if OpenAI never responds', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { phone, ai, attach, events } = fixture(t);
  attach();
  t.mock.timers.tick(12_100);
  assert.deepEqual(events, ['connect_timeout']);
  assert.equal(phone.readyState, 3);
  assert.equal(ai.readyState, 3);
});

test('transcription failure does not stop audio and immediate hangup retains partial words', t => {
  const { phone, ai, attach, configure, events } = fixture(t);
  attach();
  configure();
  ai.receive({ type: 'input_audio_buffer.speech_started', item_id: 'a', audio_start_ms: 10 });
  ai.receive({ type: 'conversation.item.input_audio_transcription.failed', item_id: 'a' });
  assert.equal(events[1].text, '[Transcription unavailable]');
  phone.receive({ event: 'media', media: { payload: sample(40) } });
  assert.equal(ai.of('input_audio_buffer.append').at(-1).audio, sample(40));
  ai.receive({ type: 'input_audio_buffer.speech_started', item_id: 'b', audio_start_ms: 520 });
  ai.receive({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'b', delta: 'Bye' });
  phone.receive({ event: 'stop' });
  assert.deepEqual(events[2], { id: 'b', role: 'caller', at: 520, text: 'Bye [partial]' });
  assert.equal(events.at(-1), 'remote_end');
});
