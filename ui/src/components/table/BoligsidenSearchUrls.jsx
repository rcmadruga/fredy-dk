/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { siteSearchToApi } from '../../services/jobs/boligsidenSearch.js';
import { useTranslation } from '../../services/i18n/i18n.jsx';

import './BoligsidenSearchUrls.less';

/**
 * A Boligsiden website search next to the API query Fredy runs for it. Nothing for any other URL.
 */
export default function BoligsidenSearchUrls({ url }) {
  const t = useTranslation();
  const apiUrl = siteSearchToApi(url)?.apiUrl;
  if (apiUrl == null) return null;
  const original = /^https?:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  return (
    <dl className="boligsidenSearchUrls">
      {[
        ['provider.boligsidenOriginal', original],
        ['provider.boligsidenApi', apiUrl],
      ].map(([label, href]) => (
        <div key={label}>
          <dt>{t(label)}</dt>
          <dd>
            <a href={href} target="_blank" rel="noopener noreferrer">
              {href}
            </a>
          </dd>
        </div>
      ))}
    </dl>
  );
}
