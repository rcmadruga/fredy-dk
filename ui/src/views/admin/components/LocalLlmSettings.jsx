/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useState } from 'react';
import { Banner, Button, Input } from '@douyinfe/semi-ui-19';

import { SegmentPart } from '../../../components/segment/SegmentPart';
import { useTranslation } from '../../../services/i18n/i18n.jsx';
import { errorMessage, xhrPost } from '../../../services/xhr';
import AdminField from './AdminField.jsx';

/**
 * The local LLM the roulette may use, with a check of what is typed before it is saved.
 *
 * @param {Object} props
 * @param {{llmBaseUrl: string, llmModel: string}} props.form
 * @param {(name: string, value: string) => void} props.setField
 * @returns {React.ReactElement}
 */
export default function LocalLlmSettings({ form, setField }) {
  const t = useTranslation();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null);

  const edit = (name, value) => {
    setResult(null);
    setField(name, value);
  };

  const check = async () => {
    setChecking(true);
    try {
      const { json } = await xhrPost('/api/admin/generalSettings/llm-check', {
        llmBaseUrl: form.llmBaseUrl.trim(),
        llmModel: form.llmModel.trim(),
      });
      if (!json.reachable) setResult({ type: 'danger', text: t('settings.llmUnreachable') });
      else if (json.modelFound) setResult({ type: 'success', text: t('settings.llmReady') });
      else {
        const models = json.models.join(', ') || '–';
        setResult({ type: 'warning', text: t('settings.llmModelMissing', { models }) });
      }
    } catch (error) {
      setResult({ type: 'danger', text: errorMessage(error, t('settings.llmUnreachable')) });
    }
    setChecking(false);
  };

  return (
    <SegmentPart name={t('settings.llm')} helpText={t('settings.llmHelp')} helpMode="popover">
      <AdminField wide label={t('settings.llmBaseUrl')} help={t('settings.llmBaseUrlHelp')} htmlFor="llmBaseUrl">
        <Input
          id="llmBaseUrl"
          value={form.llmBaseUrl}
          placeholder="http://192.168.1.20:11434"
          onChange={(value) => edit('llmBaseUrl', value)}
        />
      </AdminField>
      <AdminField wide label={t('settings.llmModel')} help={t('settings.llmModelHelp')} htmlFor="llmModel">
        <Input
          id="llmModel"
          value={form.llmModel}
          placeholder="llama3.1"
          onChange={(value) => edit('llmModel', value)}
        />
      </AdminField>
      <Button loading={checking} disabled={form.llmBaseUrl.trim() === ''} onClick={check}>
        {t('settings.llmCheck')}
      </Button>
      {result != null && <Banner type={result.type} closeIcon={null} fullMode={false} description={result.text} />}
    </SegmentPart>
  );
}

LocalLlmSettings.displayName = 'LocalLlmSettings';
