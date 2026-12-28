/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Radio, RadioGroup, Spin, Toast } from '@douyinfe/semi-ui-19';
import { Link, useNavigate } from 'react-router';

import Headline from '../../components/headline/Headline.jsx';
import { IconSuggestions } from '../../components/icons/StrokeIcons.jsx';
import ListingPhoto from '../../components/listings/ListingPhoto.jsx';
import SettingsEmptyState from '../../components/settingsShell/SettingsEmptyState.jsx';
import { useLocale, useTranslation } from '../../services/i18n/i18n.jsx';
import { listingPictureSrc } from '../../services/listings/listingPictures.js';
import { describeSuggestion } from '../../services/roulette/rouletteText.js';
import { useActions } from '../../services/state/store.js';
import { errorMessage, xhrGet, xhrPost } from '../../services/xhr.js';
import './roulette.less';

const STATUSES = ['pending', 'accepted', 'dismissed'];

/**
 * One suggestion: what would change, why, and the two answers.
 *
 * @param {Object} props
 * @param {Object} props.suggestion
 * @param {boolean} props.busy
 * @param {(action: 'accept'|'dismiss') => void} props.onAnswer
 * @returns {React.ReactElement}
 */
function SuggestionCard({ suggestion, busy, onAnswer }) {
  const t = useTranslation();
  const locale = useLocale();
  const { title, tags, source, changes, evidence, people } = describeSuggestion(suggestion, { t, locale });
  const answered = suggestion.decidedAt != null;

  return (
    <li className="suggestion">
      <div className="suggestion__body">
        <div className="suggestion__meta">
          {tags.map((tag) => (
            <span key={tag} className="suggestion__tag">
              {tag}
            </span>
          ))}
          <span>{source}</span>
        </div>
        <h2 className="suggestion__title">{title}</h2>
        <ul className="suggestion__diff">
          {changes.map(({ name, from, to }) => (
            <li key={name}>
              <span>{name}</span>
              {from != null && (
                <>
                  <del>{from}</del>
                  <span aria-hidden="true">→</span>
                </>
              )}
              <ins>{to}</ins>
            </li>
          ))}
        </ul>
        {suggestion.rationale && <p className="suggestion__text">{suggestion.rationale}</p>}
        <p className="suggestion__text">
          {evidence} {people}
        </p>
        {suggestion.listings.length > 0 && (
          <div className="suggestion__photos">
            {suggestion.listings.map((listing) => (
              <Link key={listing.id} to={`/listings/listing/${listing.id}`} aria-label={listing.title}>
                <ListingPhoto src={listingPictureSrc({ id: listing.id, image_url: listing.imageUrl })} />
              </Link>
            ))}
          </div>
        )}
      </div>
      {answered ? (
        <p className="suggestion__decided">
          {t('roulette.decided', {
            name: suggestion.decidedByName ?? '–',
            date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(suggestion.decidedAt),
          })}
        </p>
      ) : (
        <div className="suggestion__actions">
          <Button type="primary" theme="solid" disabled={busy} onClick={() => onAnswer('accept')}>
            {t('roulette.accept')}
          </Button>
          <Button disabled={busy} onClick={() => onAnswer('dismiss')}>
            {t('roulette.dismiss')}
          </Button>
        </div>
      )}
    </li>
  );
}

/**
 * The suggestions learned from the ratings. Nothing changes until somebody accepts one here.
 *
 * @returns {React.ReactElement}
 */
export default function Suggestions() {
  const t = useTranslation();
  const navigate = useNavigate();
  const actions = useActions();
  const [status, setStatus] = useState('pending');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const latestRequest = useRef(0);

  const load = useCallback(
    async (which) => {
      const request = ++latestRequest.current;
      try {
        const { json } = await xhrGet(`/api/roulette/proposals?status=${which}`);
        if (request === latestRequest.current) setData(json);
      } catch (error) {
        if (request !== latestRequest.current) return;
        setData({ proposals: [], llm: false });
        Toast.error(errorMessage(error, t('roulette.loadError')));
      }
    },
    [t],
  );

  useEffect(() => {
    setData(null);
    load(status);
  }, [status]);

  const answer = async (suggestion, action) => {
    setBusy(true);
    try {
      const { json } = await xhrPost(`/api/roulette/proposals/${suggestion.id}/${action}`);
      if (json.jobId != null) {
        Toast.success(t('roulette.jobCreated'));
        await actions.jobsData.getJobs();
        navigate(`/jobs/edit/${json.jobId}`);
        return;
      }
      if (action === 'accept') {
        Toast.success(t('roulette.accepted'));
        // The limits of a job may be what changed, and its form reads them from the store.
        actions.jobsData.getJobs();
      }
    } catch (error) {
      Toast.error(errorMessage(error, t('roulette.saveError')));
    }
    // After a refusal too: it says that the list on screen is out of date.
    await load(status);
    actions.roulette.getCounts();
    setBusy(false);
  };

  const draft = async () => {
    setDrafting(true);
    try {
      const { json } = await xhrPost('/api/roulette/draft-job');
      if (!json.suggested) Toast.info(t('roulette.nothingDrafted'));
      await load(status);
      actions.roulette.getCounts();
    } catch (error) {
      Toast.error(errorMessage(error, t('roulette.saveError')));
    }
    setDrafting(false);
  };

  let content;
  if (data == null) {
    content = <Spin size="large" className="roulette__loading" />;
  } else if (data.proposals.length === 0) {
    content = (
      <SettingsEmptyState
        icon={<IconSuggestions />}
        title={t(`roulette.noSuggestions.${status}`)}
        description={status === 'pending' ? t('roulette.noSuggestionsText') : ''}
        action={status === 'pending' && <Button onClick={() => navigate('/roulette')}>{t('roulette.rateMore')}</Button>}
      />
    );
  } else {
    content = (
      <ul className="suggestions">
        {data.proposals.map((suggestion) => (
          <SuggestionCard
            key={suggestion.id}
            suggestion={suggestion}
            busy={busy}
            onAnswer={(action) => answer(suggestion, action)}
          />
        ))}
      </ul>
    );
  }

  return (
    <div className="roulette">
      <Headline
        text={t('roulette.suggestions')}
        subtitle={t('roulette.suggestionsText')}
        actions={
          <>
            {data?.llm && (
              <Button loading={drafting} onClick={draft}>
                {t('roulette.draftJob')}
              </Button>
            )}
            <RadioGroup
              type="button"
              buttonSize="middle"
              aria-label={t('roulette.suggestions')}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {STATUSES.map((value) => (
                <Radio key={value} value={value}>
                  {t(`roulette.status.${value}`)}
                </Radio>
              ))}
            </RadioGroup>
          </>
        }
      />
      {content}
    </div>
  );
}

Suggestions.displayName = 'Suggestions';
