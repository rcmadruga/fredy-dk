/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import fs from 'fs';
import path from 'path';
import Handlebars from 'handlebars';
import { getDirName, normalizeImageUrl } from '../utils.js';

/**
 * Renders a weekly digest for the notification adapters: as a mail, or as text in one of the markups
 * the messengers read, cut into messages of the size a service accepts.
 *
 * The digest arrives in finished words (`services/digest/digestContent.js`), so nothing here knows a
 * language.
 */

/** @import { Digest, DigestItem } from '../services/digest/digestContent.js' */

/**
 * How a service marks up text.
 *
 * @typedef {Object} DigestMarkup
 * @property {(text: string) => string} text Escapes what would otherwise be read as markup.
 * @property {(text: string) => string} bold
 * @property {((text: string, url: string) => string)|null} link Null where a link has to stand on a
 *   line of its own.
 * @property {string} newline
 */

/** @param {string} value */
const escapeHtml = (value) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** @param {string} value */
const escapeMarkdown = (value) => value.replace(/[\\`*_[\]<>#~|]/g, '\\$&');

/** @param {string} value */
const escapeSlack = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A bracket or a space ends a Markdown link early. */
const markdownUrl = (url) =>
  url.replace(/[()<>\s]/g, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`);

/** @type {DigestMarkup} */
export const PLAIN = { text: (value) => value, bold: (value) => value, link: null, newline: '\n' };

/** Telegram's HTML parse mode. @type {DigestMarkup} */
export const TELEGRAM_HTML = {
  text: escapeHtml,
  bold: (value) => `<b>${escapeHtml(value)}</b>`,
  link: (value, url) => `<a href="${escapeHtml(url)}">${escapeHtml(value)}</a>`,
  newline: '\n',
};

/** Discord, Mattermost and Gotify. Two trailing spaces, because plain CommonMark joins lines. @type {DigestMarkup} */
export const MARKDOWN = {
  text: escapeMarkdown,
  bold: (value) => `**${escapeMarkdown(value)}**`,
  link: (value, url) => `[${escapeMarkdown(value)}](${markdownUrl(url)})`,
  newline: '  \n',
};

/** Slack's mrkdwn. @type {DigestMarkup} */
export const SLACK = {
  text: escapeSlack,
  bold: (value) => `*${escapeSlack(value)}*`,
  link: (value, url) => `<${escapeSlack(url).replace(/\|/g, '%7C')}|${escapeSlack(value)}>`,
  newline: '\n',
};

/** @param {string} value @param {number} max */
const clip = (value, max) => (value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`);

/**
 * @param {DigestItem} item
 * @param {DigestMarkup} markup
 * @returns {string}
 */
function itemBlock(item, markup) {
  const title = clip(item.title.replace(/\s+/g, ' ').trim(), 90);
  const facts = item.facts ? markup.text(clip(item.facts, 250)) : null;
  const commute = item.commute ? markup.text(clip(item.commute, 250)) : null;
  if (markup.link == null) {
    return [`• ${title}`, facts, commute, item.link ?? item.fredyUrl].filter(Boolean).join(markup.newline);
  }
  const url = item.link ?? item.fredyUrl;
  const head = url == null ? markup.text(title) : markup.link(title, url);
  const fredy = item.link != null && item.fredyUrl != null ? ` · ${markup.link('Fredy', item.fredyUrl)}` : '';
  return [`• ${head}${fredy}`, facts, commute].filter(Boolean).join(markup.newline);
}

/**
 * The digest as blocks that must not be cut: a heading with its first home, then a home each.
 *
 * @param {Digest} digest
 * @param {DigestMarkup} markup
 * @param {boolean} withTitle
 * @returns {string[]}
 */
function blocks(digest, markup, withTitle) {
  const { newline } = markup;
  const head = [withTitle ? markup.bold(digest.title) : null, ...[digest.period, ...digest.summary].map(markup.text)];
  const out = [head.filter(Boolean).join(newline)];
  if (digest.quiet) out.push(markup.text(digest.quiet));
  for (const section of digest.sections) {
    const items = section.items.map((item) => itemBlock(item, markup));
    // A paragraph break, not `newline`: the gap above a heading is the same in every markup.
    items[0] = `\n${markup.bold(section.title)}${newline}${items[0]}`;
    if (section.more) items.push(markup.text(section.more));
    out.push(...items);
  }
  return out;
}

/**
 * The digest as one or more messages, split between homes and never inside one.
 *
 * @param {Digest} digest
 * @param {DigestMarkup} markup
 * @param {number} maxLength Characters per message.
 * @param {{withTitle?: boolean}} [options] `withTitle: false` where the service has a title of its own.
 * @returns {string[]}
 */
export function digestMessages(digest, markup, maxLength, { withTitle = true } = {}) {
  const messages = [];
  let current = '';
  for (const block of blocks(digest, markup, withTitle)) {
    const joined = current === '' ? block : `${current}${markup.newline}${block}`;
    if (joined.length <= maxLength) {
      current = joined;
      continue;
    }
    if (current !== '') messages.push(current);
    // Longer than a whole message only with an absurdly long url. Left out rather than cut, since
    // half a tag makes a service refuse the message.
    current = block.length <= maxLength ? block.trimStart() : '';
  }
  if (current !== '') messages.push(current);
  return messages;
}

/**
 * The digest as one plain-text message, cut between homes when it does not fit.
 *
 * @param {Digest} digest
 * @param {number} maxBytes The services that take only one message count bytes of UTF-8.
 * @returns {string}
 */
export function digestText(digest, maxBytes = Infinity) {
  let text = '';
  for (const block of blocks(digest, PLAIN, false)) {
    const joined = text === '' ? block : `${text}\n${block}`;
    if (Buffer.byteLength(`${joined}\n…`) > maxBytes) return `${text}\n…`;
    text = joined;
  }
  return text;
}

const template = Handlebars.compile(
  fs.readFileSync(path.resolve(getDirName(), 'notification/emailTemplate/digest.hbs'), 'utf8'),
);

/**
 * The digest as a mail.
 *
 * @param {Digest} digest
 * @returns {{subject: string, html: string, text: string}}
 */
export function digestMail(digest) {
  return {
    subject: digest.title,
    html: template({
      ...digest,
      sections: digest.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => ({
          ...item,
          url: item.link ?? item.fredyUrl,
          image: item.image ? normalizeImageUrl(item.image) : null,
        })),
      })),
    }),
    text: digestText(digest),
  };
}

/**
 * Fail on an HTTP error, which `fetch` reports as a success.
 *
 * The digest is retried when no channel took it, so an adapter has to say when it did not get through.
 *
 * @template {{ok: boolean, status: number}} T
 * @param {T} response
 * @param {string} service
 * @returns {T}
 */
export function assertDelivered(response, service) {
  if (!response.ok) throw new Error(`${service} refused the weekly digest. Status code: ${response.status}`);
  return response;
}
