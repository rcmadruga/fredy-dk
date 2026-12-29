/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useEffect, useState } from 'react';

import { fetchKommuneOutlines } from '../services/regionalData/regionalData.js';

/**
 * The outlines of some kommunes, for a map to draw.
 *
 * @param {string|null|undefined} names `|`-joined, as the page URL writes them.
 * @returns {{outlines: Object, labels: Object}|null} Null while loading, or with nothing named.
 */
export function useKommuneOutlines(names) {
  const [data, setData] = useState(null);
  useEffect(() => {
    setData(null);
    if (!names) return undefined;
    let stale = false;
    fetchKommuneOutlines(names)
      .then((answer) => !stale && setData(answer))
      .catch((error) => console.error('Error fetching the kommune outlines', error));
    return () => {
      stale = true;
    };
  }, [names]);
  return data;
}
