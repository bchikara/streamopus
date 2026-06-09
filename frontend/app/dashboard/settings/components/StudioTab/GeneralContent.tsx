import React from 'react';
import { Pencil, Languages, Smile, Trash2 } from 'lucide-react';
import { Button, Field, Input, Select, Badge } from '@/components/cue';
import { StudioSettings } from '../../types';
import { useLanguage } from '@/contexts/LanguageContext';
import Toggle from '../Toggle';

interface GeneralContentProps {
  settings: StudioSettings;
  updateSettings: (updates: Partial<StudioSettings>) => void;
}

export default function GeneralContent({ settings, updateSettings }: GeneralContentProps) {
  const { t } = useLanguage();

  return (
    <div className="space-y-8">
      {/* Studio Info */}
      <div>
        <h3 className="mb-4 font-display text-lg font-medium tracking-tight text-cue-text">{t.settings.studio.general.studioInfo}</h3>
        <div className="space-y-4">
          <Field
            label={t.settings.studio.general.studioName}
            hint={t.settings.studio.general.studioNameDesc}
          >
            <Input
              type="text"
              value={settings.studioName}
              onChange={(e) => updateSettings({ studioName: e.target.value })}
            />
          </Field>

          <div className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
            <div>
              <h4 className="font-medium text-cue-text">{t.settings.studio.general.lobbyWaitingRoom}</h4>
              <p className="text-sm text-cue-muted">{t.settings.studio.general.lobbyDesc}</p>
            </div>
            <Toggle
              checked={settings.lobbyWaitingRoom}
              onChange={(v) => updateSettings({ lobbyWaitingRoom: v })}
              aria-label={t.settings.studio.general.lobbyWaitingRoom}
            />
          </div>
        </div>
      </div>

      {/* Design */}
      <div>
        <div className="flex items-center justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
              {t.settings.studio.general.design}
              <Badge tone="lime">{t.settings.studio.general.designNew}</Badge>
            </h3>
            <p className="mt-1 text-sm text-cue-muted">{t.settings.studio.general.designDesc}</p>
          </div>
          <Button size="sm">
            <Pencil size={15} />
            {t.settings.studio.general.customize}
          </Button>
        </div>
      </div>

      {/* Language */}
      <div>
        <h3 className="mb-2 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Languages size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.general.language}
        </h3>
        <p className="mb-4 text-sm text-cue-muted">{t.settings.studio.general.languageDesc}</p>

        <Field label={t.settings.studio.general.transcriptLanguage}>
          <Select>
            <option>English</option>
            <option>Spanish</option>
            <option>French</option>
            <option>German</option>
          </Select>
        </Field>
      </div>

      {/* Studio Reactions */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Smile size={20} className="text-cue-lime" strokeWidth={1.75} />
          {t.settings.studio.general.studioReactions}
        </h3>

        <div className="flex items-center justify-between rounded-cue-lg border border-white/[0.08] bg-cue-surface p-4">
          <div>
            <h4 className="font-medium text-cue-text">{t.settings.studio.general.reactionsTitle}</h4>
            <p className="text-sm text-cue-muted">{t.settings.studio.general.reactionsDesc}</p>
          </div>
          <Toggle
            checked={settings.studioReactions}
            onChange={(v) => updateSettings({ studioReactions: v })}
            aria-label={t.settings.studio.general.reactionsTitle}
          />
        </div>
      </div>

      {/* Remove Studio */}
      <div>
        <h3 className="mb-4 flex items-center gap-2 font-display text-lg font-medium tracking-tight text-cue-text">
          <Trash2 size={20} className="text-cue-danger" strokeWidth={1.75} />
          {t.settings.studio.general.removeStudio}
        </h3>

        <div className="rounded-cue-lg border border-cue-danger/20 bg-cue-danger/[0.04] p-4">
          <p className="mb-4 text-cue-muted">{t.settings.studio.general.removeWarning}</p>
          <Button variant="danger" size="sm">
            {t.settings.studio.general.removeButton}
          </Button>
        </div>
      </div>
    </div>
  );
}
