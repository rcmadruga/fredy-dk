/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getSettings } from '../../storage/settingsStorage.js';

/**
 * A local LLM behind Ollama's HTTP API, on a machine the admin names (`llmBaseUrl`, `llmModel`). Without
 * both settings there is no LLM and nothing here is called.
 *
 * What it answers is never trusted: it is held to a schema, checked again by the caller, and can only
 * ever become a suggestion.
 *
 * API: https://github.com/ollama/ollama/blob/main/docs/api.md
 */

/** A small machine loading a model first needs a while. Nobody waits for the answer on screen. */
const CHAT_TIMEOUT_MS = 3 * 60 * 1000;
const CHECK_TIMEOUT_MS = 5000;

/** @returns {Promise<{llmBaseUrl: string, llmModel: string}|null>} */
export async function getLlmSettings() {
  const { llmBaseUrl, llmModel } = await getSettings();
  return llmBaseUrl && llmModel ? { llmBaseUrl, llmModel } : null;
}

const endpoint = (llmBaseUrl, path) => `${String(llmBaseUrl).trim().replace(/\/+$/, '')}${path}`;

/**
 * Ask for an answer in the shape of a JSON schema.
 *
 * @param {{llmBaseUrl: string, llmModel: string}} settings
 * @param {{system: string, user: string, schema: Object}} request
 * @returns {Promise<any>} The parsed answer. The schema shaped it; checking its values is up to the caller.
 * @throws When the server does not answer, or answers something that is not JSON.
 */
export async function askForJson({ llmBaseUrl, llmModel }, { system, user, schema }) {
  const response = await fetch(endpoint(llmBaseUrl, '/api/chat'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: llmModel,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      stream: false,
      format: schema,
      options: { temperature: 0 },
    }),
    // An address on the local network has no business sending listings elsewhere.
    redirect: 'error',
    signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The LLM answered with status ${response.status}`);
  return JSON.parse((await response.json()).message.content);
}

/**
 * Whether the server answers and has the model.
 *
 * @param {{llmBaseUrl?: string, llmModel?: string}} settings
 * @returns {Promise<{reachable: boolean, modelFound: boolean, models: string[]}>}
 */
export async function checkOllama({ llmBaseUrl, llmModel }) {
  try {
    const response = await fetch(endpoint(llmBaseUrl, '/api/tags'), {
      redirect: 'error',
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const models = (await response.json()).models.map((model) => String(model.name));
    // "llama3.1" is how "llama3.1:latest" is usually written.
    const modelFound = models.some((name) => name === llmModel || name === `${llmModel}:latest`);
    return { reachable: true, modelFound, models };
  } catch {
    return { reachable: false, modelFound: false, models: [] };
  }
}
