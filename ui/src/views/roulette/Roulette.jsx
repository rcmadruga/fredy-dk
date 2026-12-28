/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Radio, RadioGroup, Spin, Toast } from '@douyinfe/semi-ui-19';
import { Link } from 'react-router';

import Headline from '../../components/headline/Headline.jsx';
import { IconRoulette } from '../../components/icons/StrokeIcons.jsx';
import SettingsEmptyState from '../../components/settingsShell/SettingsEmptyState.jsx';
import { useTranslation } from '../../services/i18n/i18n.jsx';
import { keyAction, swipeAction } from '../../services/roulette/gestures.js';
import { reasonLabel } from '../../services/roulette/rouletteText.js';
import { useActions, useSelector } from '../../services/state/store.js';
import { errorMessage, xhrDelete, xhrGet, xhrPost } from '../../services/xhr.js';
import { CardPhotos, Facts, HouseholdScore } from './cardParts.jsx';
import './roulette.less';

const MAX_NOTE_LENGTH = 500;

/** Remembers that the hint about reasons was given. It is given once per browser. */
const HINT_KEY = 'fredy:rouletteReasonHint';

/** @returns {boolean} Whether to give it now. Without storage it stays away rather than coming back every time. */
function takeHint() {
  try {
    if (localStorage.getItem(HINT_KEY) != null) return false;
    localStorage.setItem(HINT_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

const NO_ANSWER = { reasons: [], note: '' };

/**
 * The roulette: one listing, two answers, and the reasons for them.
 *
 * Left and right arrow answer, the number keys pick reasons, down puts a listing aside and backspace
 * takes the last answer back; on a phone a swipe answers. Listings put aside come back with the next
 * visit.
 *
 * @returns {React.ReactElement}
 */
export default function Roulette() {
  const t = useTranslation();
  const actions = useActions();
  const counts = useSelector((state) => state.roulette.counts);
  const [jobId, setJobId] = useState('');
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [answer, setAnswer] = useState(NO_ANSWER);
  const [skipped, setSkipped] = useState([]);
  /** The last answers, newest last, to take back: each with its card. */
  const [history, setHistory] = useState([]);
  const latestRequest = useRef(0);
  const touch = useRef(null);

  const load = useCallback(async (job, skip) => {
    const request = ++latestRequest.current;
    setBusy(true);
    try {
      const query = new URLSearchParams({ jobId: job, skip: skip.join(',') });
      const { json } = await xhrGet(`/api/roulette/next?${query}`);
      // Another job was picked while this one loaded.
      if (request !== latestRequest.current) return;
      setData(json);
      setAnswer(NO_ANSWER);
      setFailed(false);
    } catch {
      if (request !== latestRequest.current) return;
      setFailed(true);
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    load(jobId, skipped);
    // `skipped` is passed on by whoever changes it.
  }, [jobId]);

  const card = data?.card ?? null;
  const reasons = data == null ? [] : [...data.reasons, ...data.customReasons];

  const rate = async (verdict) => {
    if (busy || card == null) return;
    setBusy(true);
    try {
      await xhrPost('/api/roulette/ratings', {
        listingId: card.id,
        verdict,
        reasons: answer.reasons,
        note: answer.note,
      });
    } catch (error) {
      Toast.error(errorMessage(error, t('roulette.saveError')));
      setBusy(false);
      return;
    }
    if (verdict === 'pass' && answer.reasons.length === 0 && answer.note.trim() === '' && takeHint()) {
      Toast.info({ content: t('roulette.reasonHint'), duration: 6 });
    }
    setHistory((previous) => [...previous.slice(-19), { card, answer }]);
    actions.roulette.getCounts();
    await load(jobId, skipped);
  };

  const skip = () => {
    if (busy || card == null) return;
    const next = [...skipped, card.id];
    setSkipped(next);
    load(jobId, next);
  };

  const undo = async () => {
    const last = history.at(-1);
    if (busy || last == null) return;
    setBusy(true);
    try {
      await xhrDelete(`/api/roulette/ratings/${encodeURIComponent(last.card.id)}`);
    } catch (error) {
      Toast.error(errorMessage(error, t('roulette.saveError')));
      setBusy(false);
      return;
    }
    setHistory((previous) => previous.slice(0, -1));
    setData((previous) => ({ ...previous, card: last.card, rated: previous.rated - 1, left: previous.left + 1 }));
    setAnswer(last.answer);
    setBusy(false);
    actions.roulette.getCounts();
  };

  const toggleReason = (reason) =>
    setAnswer((previous) => ({
      ...previous,
      reasons: previous.reasons.includes(reason)
        ? previous.reasons.filter((entry) => entry !== reason)
        : [...previous.reasons, reason],
    }));

  // Bound again on every render, so a key always acts on the card on screen.
  useEffect(() => {
    const onKeyDown = (event) => {
      const pressed = keyAction(event, reasons.length);
      if (pressed == null || card == null) {
        if (pressed?.action === 'undo') undo();
        return;
      }
      event.preventDefault();
      if (pressed.action === 'reason') toggleReason(reasons[pressed.index]);
      else if (pressed.action === 'skip') skip();
      else if (pressed.action === 'undo') undo();
      else rate(pressed.action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const onTouchStart = (event) => {
    const [finger] = event.touches;
    // Two fingers are a zoom, and a swipe inside the note moves its cursor.
    touch.current =
      event.touches.length === 1 && event.target.closest('input') == null
        ? { x: finger.clientX, y: finger.clientY }
        : null;
  };
  const onTouchEnd = (event) => {
    const [finger] = event.changedTouches;
    const verdict = touch.current && swipeAction(touch.current, { x: finger.clientX, y: finger.clientY });
    touch.current = null;
    if (verdict) rate(verdict);
  };

  let content;
  if (failed) {
    content = (
      <SettingsEmptyState
        icon={<IconRoulette />}
        title={t('roulette.loadError')}
        description=""
        action={<Button onClick={() => load(jobId, skipped)}>{t('roulette.retry')}</Button>}
      />
    );
  } else if (data != null && card == null) {
    const noJobs = data.jobs.length === 0;
    content = (
      <SettingsEmptyState
        icon={<IconRoulette />}
        title={t(noJobs ? 'roulette.noJobs' : 'roulette.empty')}
        description={t(noJobs ? 'roulette.noJobsText' : 'roulette.emptyText')}
        action={
          skipped.length > 0 && (
            <Button
              onClick={() => {
                setSkipped([]);
                load(jobId, []);
              }}
            >
              {t('roulette.showSkipped')}
            </Button>
          )
        }
      />
    );
  } else if (card != null) {
    content = (
      <section
        className={`rouletteCard${busy ? ' rouletteCard--busy' : ''}`}
        aria-busy={busy}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <CardPhotos key={card.id} card={card} />
        <div className="rouletteCard__info">
          <h2 className="rouletteCard__title">
            <Link to={`/listings/listing/${card.id}`}>{card.title}</Link>
          </h2>
          <Facts listing={card} />
          <HouseholdScore card={card} />
          {card.ratedByOther && <p className="rouletteCard__awaited">{t('roulette.ratedByOther')}</p>}

          <div className="rouletteCard__verdicts">
            <button type="button" className="rouletteVerdict" disabled={busy} onClick={() => rate('pass')}>
              <span aria-hidden="true">✕</span> {t('roulette.pass')} <kbd aria-hidden="true">←</kbd>
            </button>
            <button
              type="button"
              className="rouletteVerdict rouletteVerdict--yes"
              disabled={busy}
              onClick={() => rate('explore')}
            >
              <span aria-hidden="true">★</span> {t('roulette.explore')} <kbd aria-hidden="true">→</kbd>
            </button>
          </div>

          <div role="group" aria-labelledby="roulette-why">
            <div id="roulette-why" className="rouletteCard__why">
              {t('roulette.why')}
            </div>
            <div className="rouletteCard__reasons">
              {reasons.map((reason, i) => (
                <button
                  type="button"
                  key={reason}
                  className={`rouletteReason${answer.reasons.includes(reason) ? ' rouletteReason--on' : ''}`}
                  aria-pressed={answer.reasons.includes(reason)}
                  onClick={() => toggleReason(reason)}
                >
                  {reasonLabel(reason, t)} {i < 9 && <kbd aria-hidden="true">{i + 1}</kbd>}
                </button>
              ))}
            </div>
          </div>
          <Input
            value={answer.note}
            maxLength={MAX_NOTE_LENGTH}
            aria-label={t('roulette.note')}
            placeholder={t('roulette.notePlaceholder')}
            onChange={(note) => setAnswer((previous) => ({ ...previous, note }))}
          />
        </div>
      </section>
    );
  } else {
    content = <Spin size="large" className="roulette__loading" />;
  }

  return (
    <div className="roulette">
      <Headline
        text={t('roulette.title')}
        subtitle={data != null && t('roulette.left', { count: data.left })}
        actions={
          (data?.jobs.length ?? 0) > 1 && (
            <RadioGroup
              type="button"
              buttonSize="middle"
              className="roulette__jobs"
              aria-label={t('roulette.jobs')}
              value={jobId}
              onChange={(event) => {
                setJobId(event.target.value);
                // Picked with a pointer, it must not keep the arrow keys that answer a card.
                const focused = document.activeElement;
                if (!focused?.matches(':focus-visible')) focused?.blur();
              }}
            >
              <Radio value="">{t('roulette.allJobs')}</Radio>
              {data.jobs.map((job) => (
                <Radio key={job.id} value={job.id}>
                  {job.name}
                </Radio>
              ))}
            </RadioGroup>
          )
        }
      />
      {/* On a phone these two sit in the menu, two taps away from where their figures change. */}
      <nav className="roulette__links" aria-label={t('roulette.title')}>
        <Link to="/roulette/suggestions">
          {t('nav.suggestions')} {counts.suggestions > 0 && `· ${counts.suggestions}`}
        </Link>
        <Link to="/roulette/disagreements">
          {t('nav.disagreements')} {counts.disagreements > 0 && `· ${counts.disagreements}`}
        </Link>
      </nav>
      {content}
      {data != null && !failed && (
        <div className="roulette__foot">
          <span>{t('roulette.rated', { count: data.rated })}</span>
          <span>
            <button type="button" disabled={busy || card == null} onClick={skip}>
              {t('roulette.skip')} <kbd aria-hidden="true">↓</kbd>
            </button>
            <button type="button" disabled={busy || history.length === 0} onClick={undo}>
              {t('roulette.undo')} <kbd aria-hidden="true">⌫</kbd>
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

Roulette.displayName = 'Roulette';
