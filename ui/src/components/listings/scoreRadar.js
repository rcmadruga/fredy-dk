/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { CHART_COLORS, withAlpha } from '../cards/chartTheme.js';

/** The marker each spoke gets, so state does not rest on colour alone. */
const POINT_STYLE = { ok: 'circle', missing: 'rectRot', off: 'crossRot' };

/**
 * The colours of the people a score is compared with, in order. `scorePerson--1` and on in the
 * roulette's stylesheet are the same tokens.
 *
 * @returns {string[]}
 */
const otherColors = () => [CHART_COLORS.BLUE, CHART_COLORS.PURPLE, CHART_COLORS.GREEN];

/**
 * chart.js data and options for the radar of a listing score.
 *
 * Colours are read from the theme at the moment this runs (a canvas cannot inherit them), and the
 * layout is remounted on a theme switch, so this is always built in the theme on screen.
 *
 * @param {Array<{id: string, label: string, value: number, state: 'ok'|'missing'|'off'}>} spokes
 * @param {(key: string, vars?: Record<string, string>) => string} t
 * @param {Array<{name: string, spokes: Array<{value: number}>}>} [others] Other people's scores of the
 *   same listing, drawn as thin outlines behind it.
 * @returns {{data: Object, options: Object}}
 */
export function buildRadar(spokes, t, others = []) {
  const accent = CHART_COLORS.ACCENT;
  const fill = (state) => (state === 'ok' ? accent : state === 'missing' ? CHART_COLORS.ELEVATED : 'transparent');
  const data = {
    labels: spokes.map((spoke) => spoke.label),
    datasets: [
      {
        label: t('score.title'),
        data: spokes.map((spoke) => spoke.value),
        borderColor: accent,
        backgroundColor: withAlpha(accent, 0.16),
        borderWidth: 2,
        pointRadius: 4,
        pointHoverRadius: 6,
        pointStyle: spokes.map((spoke) => POINT_STYLE[spoke.state]),
        pointBackgroundColor: spokes.map((spoke) => fill(spoke.state)),
        pointBorderColor: spokes.map((spoke) => (spoke.state === 'off' ? CHART_COLORS.MUTED : accent)),
        pointBorderWidth: 2,
      },
      ...others.map((other, i) => {
        const color = otherColors()[i % otherColors().length];
        return {
          label: other.name,
          data: other.spokes.map((spoke) => spoke.value),
          borderColor: color,
          backgroundColor: withAlpha(color, 0.1),
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointBackgroundColor: color,
        };
      }),
    ],
  };
  const options = {
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      r: {
        min: 0,
        max: 100,
        ticks: { display: false, stepSize: 25 },
        grid: { color: CHART_COLORS.GRID },
        angleLines: { color: CHART_COLORS.GRID },
        pointLabels: {
          color: (context) => (spokes[context.index]?.state === 'off' ? CHART_COLORS.FAINT : CHART_COLORS.TEXT),
          font: { family: CHART_COLORS.FONT_UI, size: 12 },
          padding: 6,
        },
      },
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: CHART_COLORS.ELEVATED,
        borderColor: CHART_COLORS.GRID_BRIGHT,
        borderWidth: 1,
        titleColor: CHART_COLORS.TEXT,
        bodyColor: CHART_COLORS.MUTED,
        displayColors: false,
        callbacks: {
          label: (context) => {
            if (context.datasetIndex > 0) return `${context.dataset.label}: ${Math.round(context.parsed.r)}`;
            const spoke = spokes[context.dataIndex];
            if (spoke?.state === 'off') return t('score.groupOff');
            const value = Math.round(spoke?.value ?? 0);
            return spoke?.state === 'missing' ? `${value} · ${t('score.groupMissing')}` : String(value);
          },
        },
      },
    },
  };
  return { data, options };
}
