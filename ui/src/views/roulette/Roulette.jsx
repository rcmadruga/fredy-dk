/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Radio, RadioGroup, Spin, Toast } from '@douyinfe/semi-ui-19';
import { Link } from 'react-router';

import Headline from '../../components/headline/Headline.jsx';
import { IconRoulette } from '../../components/icons/StrokeIcons.jsx';
import { IconDislikeThumb, IconLikeThumb } from '@douyinfe/semi-icons';
import SettingsEmptyState from '../../components/settingsShell/SettingsEmptyState.jsx';
import { useLocale, useTranslation } from '../../services/i18n/i18n.jsx';
import { formatDecimal } from '../../services/number/numberService.js';
import { keyAction, swipeAction } from '../../services/roulette/gestures.js';
import { useActions } from '../../services/state/store.js';
import { errorMessage, xhrGet } from '../../services/xhr.js';
import { REASONS } from '../listings/components/ListingFitCard.jsx';
import ListingScoreCard from '../listings/components/ListingScoreCard.jsx';
import CardPhotos from './CardPhotos.jsx';
import './roulette.less';

/**
 * The roulette: one listing, like or not for me, and optionally why. The answers are the same ones
 * the listing page stores, and teach the "fits you" score.
 *
 * Left and right arrow answer, the number keys pick reasons, down puts a listing aside and backspace
 * takes the last answer back; on a phone a swipe answers. Listings put aside come back with the next
 * visit. The "fits you" number itself is not shown here, so it cannot sway the answer.
 *
 * @returns {React.ReactElement}
 */
export default function Roulette() {
  const t = useTranslation();
  const locale = useLocale();
  const actions = useActions();
  const [jobId, setJobId] = useState('');
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [picked, setPicked] = useState([]);
  const [skipped, setSkipped] = useState([]);
  /** The last answers, newest last, to take back: each with its card. */
  const [history, setHistory] = useState([]);
  /** The last answered listing's number, told only now so it could not sway the answer. */
  const [told, setTold] = useState(null);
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
      setPicked([]);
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

  const rate = async (verdict) => {
    if (busy || card == null) return;
    setBusy(true);
    try {
      await actions.listingsData.setListingThumb(card.id, verdict === 'like' ? 1 : -1, picked);
    } catch (error) {
      Toast.error(errorMessage(error, t('fit.toastError')));
      setBusy(false);
      return;
    }
    setTold(card.fit?.score == null ? null : { title: card.title, score: card.fit.score });
    setHistory((previous) => [...previous.slice(-19), { card, picked }]);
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
      await actions.listingsData.setListingThumb(last.card.id, null, []);
    } catch (error) {
      Toast.error(errorMessage(error, t('fit.toastError')));
      setBusy(false);
      return;
    }
    setHistory((previous) => previous.slice(0, -1));
    setData((previous) => ({ ...previous, card: last.card, left: previous.left + 1 }));
    setPicked(last.picked);
    setTold(null);
    setBusy(false);
  };

  const toggleReason = (reason) =>
    setPicked((previous) =>
      previous.includes(reason) ? previous.filter((entry) => entry !== reason) : [...previous, reason],
    );

  // Bound again on every render, so a key always acts on the card on screen.
  useEffect(() => {
    const onKeyDown = (event) => {
      const pressed = keyAction(event, REASONS.length);
      if (pressed == null || card == null) {
        if (pressed?.action === 'undo') undo();
        return;
      }
      event.preventDefault();
      if (pressed.action === 'reason') toggleReason(REASONS[pressed.index]);
      else if (pressed.action === 'skip') skip();
      else if (pressed.action === 'undo') undo();
      else rate(pressed.action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const onTouchStart = (event) => {
    const [finger] = event.touches;
    // Two fingers are a zoom.
    touch.current = event.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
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
          <ul className="rouletteFacts">
            {card.size != null && <li>{formatDecimal(card.size, locale)} m²</li>}
            {card.rooms != null && <li>{t('roulette.rooms', { count: formatDecimal(card.rooms, locale) })}</li>}
          </ul>

          <div role="group" aria-labelledby="roulette-why">
            <div id="roulette-why" className="rouletteCard__why">
              {t('fit.why')}
            </div>
            <div className="rouletteCard__reasons">
              {REASONS.map((reason, i) => (
                <button
                  type="button"
                  key={reason}
                  className={`rouletteReason${picked.includes(reason) ? ' rouletteReason--on' : ''}`}
                  aria-pressed={picked.includes(reason)}
                  onClick={() => toggleReason(reason)}
                >
                  {t(`fit.reason.${reason}`)} <kbd aria-hidden="true">{i + 1}</kbd>
                </button>
              ))}
            </div>
          </div>

          <div className="rouletteCard__verdicts">
            <button type="button" className="rouletteVerdict" disabled={busy} onClick={() => rate('dislike')}>
              <IconDislikeThumb aria-hidden="true" /> {t('fit.dislike')} <kbd aria-hidden="true">←</kbd>
            </button>
            <button
              type="button"
              className="rouletteVerdict rouletteVerdict--yes"
              disabled={busy}
              onClick={() => rate('like')}
            >
              <IconLikeThumb aria-hidden="true" /> {t('fit.like')} <kbd aria-hidden="true">→</kbd>
            </button>
          </div>

          {card.fit != null && card.fit.score == null && (
            <p className="rouletteCard__why">
              {t('fit.progress', { liked: card.fit.liked, disliked: card.fit.disliked })}
            </p>
          )}

          {/* Below the answers, so a card can be judged without scrolling. */}
          <ListingScoreCard listing={card} />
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
      {told != null && (
        <p className="rouletteCard__why" role="status">
          {t('roulette.fitWas', told)}
        </p>
      )}
      {content}
      {data != null && !failed && (
        <div className="roulette__foot">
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
