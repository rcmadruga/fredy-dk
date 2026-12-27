/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), feed: vi.fn(), slack: vi.fn(), sendGrid: vi.fn(), sse: vi.fn() }));
vi.mock('node-fetch', () => ({ default: mocks.fetch }));
vi.mock('p-throttle', () => ({ default: () => (fn) => fn }));
vi.mock('slack', () => ({ default: { chat: { postMessage: mocks.slack } } }));
vi.mock('@sendgrid/mail', () => ({ default: { setApiKey: () => {}, send: mocks.sendGrid } }));
vi.mock('nodemailer', async (importOriginal) => {
  const { default: nodemailer } = await importOriginal();
  return { default: { createTransport: () => nodemailer.createTransport({ jsonTransport: true }) } };
});
vi.mock('../../lib/services/storage/jobStorage.js', () => ({ getJob: async (id) => ({ id, userId: 'u1' }) }));
vi.mock('../../lib/services/sse/sse-broker.js', () => ({ sendToUser: mocks.sse }));
vi.mock('../../lib/services/push/webPushService.js', () => ({ sendPushToUser: async () => {} }));
vi.mock('../../lib/services/storage/notificationFeedStorage.js', () => ({
  FEED_ADAPTER_ID: 'rss',
  getFeedChannel: async () => ({ id: 'feed' }),
  addFeedItems: mocks.feed,
}));

const { digestMail, digestMessages, digestText, MARKDOWN, PLAIN, SLACK, TELEGRAM_HTML } =
  await import('../../lib/notification/digestMessage.js');
const adapter = (name) => import(`../../lib/notification/adapter/${name}.js`);

const item = (n, over = {}) => ({
  id: `l${n}`,
  title: `Home ${n}`,
  link: `https://example.com/${n}`,
  fredyUrl: `https://fredy.example/#/listings/listing/l${n}`,
  image: null,
  facts: '2.450.000 kr. · 80 m²',
  commute: null,
  ...over,
});
const digestOf = (items) => ({
  title: 'Weekly digest: Odense',
  jobName: 'Odense',
  period: '20 Dec – 27 Dec',
  summary: ['1 new, 4 on the market'],
  sections: [{ kind: 'new', title: `New this week (${items.length})`, items, more: null }],
  quiet: null,
});
const digest = digestOf([item(1)]);
const long = digestOf(Array.from({ length: 60 }, (_, i) => item(i, { facts: 'x'.repeat(200) })));
const nasty = digestOf([
  item(1, { title: '<b>5* [nice] & "big"</b> | flat', link: 'https://example.com/a(1)?x=1&y=2' }),
]);

const send = async (name, fields, over = {}) => {
  const { config, sendDigest } = await adapter(name);
  return sendDigest({
    digest,
    notificationConfig: [{ id: config.id, fields }],
    jobKey: 'j1',
    baseUrl: 'https://fredy.example',
    ...over,
  });
};
const bodies = () => mocks.fetch.mock.calls.map(([, options]) => JSON.parse(options.body));

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.fetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({}), text: async () => '' });
});

describe('digestMessages', () => {
  it('writes one message when it fits', () => {
    expect(digestMessages(digest, PLAIN, 4096)).toEqual([
      [
        'Weekly digest: Odense',
        '20 Dec – 27 Dec',
        '1 new, 4 on the market',
        '',
        'New this week (1)',
        '• Home 1',
        '2.450.000 kr. · 80 m²',
        'https://example.com/1',
      ].join('\n'),
    ]);
  });

  it('splits a long digest between homes, losing none', () => {
    const messages = digestMessages(long, TELEGRAM_HTML, 4096);
    expect(messages.length).toBeGreaterThan(1);
    for (const message of messages) {
      expect(message.length).toBeLessThanOrEqual(4096);
      expect(message.match(/<a /g)?.length).toBe(message.match(/<\/a>/g)?.length);
    }
    for (let i = 0; i < 60; i += 1) expect(messages.join('\n')).toContain(`>Home ${i}<`);
  });

  it('escapes a title for each markup', () => {
    expect(digestMessages(nasty, TELEGRAM_HTML, 4096)[0]).toContain(
      '<a href="https://example.com/a(1)?x=1&amp;y=2">&lt;b&gt;5* [nice] &amp; &quot;big&quot;&lt;/b&gt; | flat</a>',
    );
    expect(digestMessages(nasty, MARKDOWN, 4096)[0]).toContain('\\[nice\\]');
    expect(digestMessages(nasty, MARKDOWN, 4096)[0]).toContain('(https://example.com/a%281%29?x=1&y=2)');
    expect(digestMessages(nasty, SLACK, 4096)[0]).toContain('&lt;b&gt;5* [nice] &amp; "big"&lt;/b&gt;');
  });
});

describe('digestText', () => {
  it('stops between homes when the service counts bytes', () => {
    const text = digestText(long, 1000);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(1000);
    expect(text.endsWith('\n…')).toBe(true);
  });
});

describe('digestMail', () => {
  it('escapes what comes from an advert and links both the advert and Fredy', () => {
    const { subject, html, text } = digestMail(nasty);
    expect(subject).toBe('Weekly digest: Odense');
    expect(html).not.toContain('<b>5*');
    expect(html).toContain('New this week (1)');
    expect(html).toContain('https://fredy.example/#/listings/listing/l1');
    expect(text).toContain('New this week (1)');
  });
});

describe('sendDigest per adapter', () => {
  const mail = { host: 'h', port: '25', receiver: 'a@example.com, b@example.com', from: 'me@example.com' };

  it('smtp sends one mail', async () => {
    const info = await send('smtp', mail);
    expect(info.envelope.to).toEqual(['a@example.com', 'b@example.com']);
    expect(JSON.parse(info.message)).toMatchObject({ subject: 'Weekly digest: Odense' });
  });

  it('sendGrid sends the mail itself, not the listings template', async () => {
    await send('sendGrid', { ...mail, templateId: 't' });
    expect(mocks.sendGrid.mock.calls[0][0]).toMatchObject({ subject: 'Weekly digest: Odense' });
    expect(mocks.sendGrid.mock.calls[0][0]).not.toHaveProperty('templateId');
  });

  it('telegram sends to every chat, in the topic, and as plain text when asked', async () => {
    await send('telegram', { token: 't', chatId: '1, 2', messageThreadId: '7' });
    expect(bodies().map((body) => body.chat_id)).toEqual(['1', '2']);
    expect(bodies()[0]).toMatchObject({ parse_mode: 'HTML', message_thread_id: 7 });
    mocks.fetch.mockClear();
    await send('telegram', { token: 't', chatId: '1', plainText: true });
    expect(bodies()[0]).not.toHaveProperty('parse_mode');
  });

  it('discord sends embeds within its limit, the title once', async () => {
    await send('discord_webhook', { webhookUrl: 'https://d' }, { digest: long });
    const embeds = bodies().map((body) => body.embeds[0]);
    expect(embeds.length).toBeGreaterThan(1);
    expect(embeds.every((embed) => embed.description.length <= 4096)).toBe(true);
    expect(embeds.filter((embed) => embed.title)).toHaveLength(1);
  });

  it('ntfy stays under the size it would turn into an attachment', async () => {
    await send('ntfy', { server: 'https://n', topic: 't', priority: 3 }, { digest: long });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(Buffer.byteLength(mocks.fetch.mock.calls[0][1].body)).toBeLessThanOrEqual(4096);
  });

  it('slack, rss, http and browser each say it their way', async () => {
    await send('slack', { token: 't', channel: 'c' });
    expect(mocks.slack.mock.calls[0][0].text).toContain('*Weekly digest: Odense*');
    await send('rss', { token: 't' });
    expect(mocks.feed.mock.calls[0][1]).toMatchObject([{ kind: 'digest', title: 'Weekly digest: Odense' }]);
    await send('http', { endpointUrl: 'https://e' });
    expect(bodies()[0]).toMatchObject({ event: 'digest', jobId: 'j1', digest });
    await send('browser', {});
    expect(mocks.sse.mock.calls[0]).toMatchObject(['u1', 'notification:browser', { title: 'Weekly digest: Odense' }]);
  });

  it.each([
    ['telegram', { token: 't', chatId: '1' }],
    ['discord_webhook', { webhookUrl: 'https://d' }],
    ['slack_with_webhooks', { webhookUrl: 'https://s' }],
    ['mattermost', { webhook: 'https://m' }],
    ['ntfy', { server: 'https://n', topic: 't' }],
    ['apprise', { server: 'https://a' }],
    ['pushover', { token: 't', user: 'u' }],
    ['gotify', { server: 'https://g', token: 't' }],
    ['http', { endpointUrl: 'https://e' }],
  ])('%s fails when the service refuses, so the digest is tried again', async (name, fields) => {
    await send(name, fields);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    mocks.fetch.mockResolvedValue({ ok: false, status: 400, json: async () => ({}), text: async () => 'no' });
    await expect(send(name, fields)).rejects.toThrow();
  });
});
