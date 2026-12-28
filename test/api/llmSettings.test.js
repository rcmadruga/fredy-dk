/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import http from 'node:http';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** What the admin may store as the address of the local LLM, and what the check button answers. */
const root = (await import('node:path')).resolve('.');
let stored = {};
vi.doMock(root + '/lib/services/storage/settingsStorage.js', () => ({
  getSettings: async () => ({ demoMode: false }),
  getPublicSettings: async () => ({}),
  upsertSettings: (values) => Object.assign(stored, values),
}));

let app;
let ollama;
let address;

beforeAll(async () => {
  ollama = http.createServer((_request, response) =>
    response.end(JSON.stringify({ models: [{ name: 'llama3.1:latest' }] })),
  );
  await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));
  address = `http://127.0.0.1:${ollama.address().port}`;

  const plugin = (await import(root + '/lib/api/routes/generalSettingsRoute.js')).default;
  app = Fastify();
  app.addHook('preHandler', async (request) => {
    request.session = { currentUser: 'admin-1' };
    request.currentUser = { id: 'admin-1', isAdmin: true };
  });
  await app.register(plugin);
});

afterAll(async () => {
  await app.close();
  await new Promise((resolve) => ollama.close(resolve));
});

beforeEach(() => {
  stored = {};
});

const save = (payload) => app.inject({ method: 'POST', url: '/', payload });
const check = async (llmModel, llmBaseUrl = address) =>
  (await app.inject({ method: 'POST', url: '/llm-check', payload: { llmBaseUrl, llmModel } })).json();

describe('the local LLM settings', () => {
  it('stores the address without its trailing slash, and an empty one to switch it off', async () => {
    expect((await save({ llmBaseUrl: ' http://10.0.0.5:11434/ ', llmModel: ' llama3.1 ' })).statusCode).toBe(200);
    expect(stored).toMatchObject({ llmBaseUrl: 'http://10.0.0.5:11434', llmModel: 'llama3.1' });
    expect((await save({ llmBaseUrl: '' })).statusCode).toBe(200);
    expect(stored.llmBaseUrl).toBe('');
  });

  it.each(['file:///etc/passwd', 'not a url', 'http://user:secret@10.0.0.5:11434'])(
    'refuses %s',
    async (llmBaseUrl) => {
      expect((await save({ llmBaseUrl })).statusCode).toBe(400);
      expect(stored).not.toHaveProperty('llmBaseUrl');
    },
  );

  it('says whether the server answers and has the model', async () => {
    expect(await check('llama3.1')).toEqual({ reachable: true, modelFound: true, models: ['llama3.1:latest'] });
    expect(await check('mistral')).toMatchObject({ reachable: true, modelFound: false });
    expect(await check('llama3.1', 'http://127.0.0.1:1')).toMatchObject({ reachable: false });
  });
});
