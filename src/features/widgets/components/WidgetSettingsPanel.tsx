import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, Clock3, List, Plus, Type } from 'lucide-react';
import { db } from '../../../infrastructure/local-store/db';
import { saveWidget } from '../../../infrastructure/local-store/writes';
import { useToast } from '../../../shared/components/Toast';
import { Select } from '../../../shared/components/Select';
import { ToggleRow } from '../../../shared/components/ToggleRow';
import { ColorPicker } from '../../../shared/components/ColorPicker';
import { FontSelector } from '../../../shared/components/FontSelector';
import { FONT_FAMILIES } from '../../../shared/constants/config';
import { useSiteConfig } from '../../admin/service';
import type { Widget } from '../../../shared/types/domain';
import {
  compactCalendarConfig,
  compactClockConfig,
  compactListConfig,
  readCalendarConfig,
  readClockConfig,
  readListConfig,
  readWidgetAppearance,
  type CalendarWidgetConfig,
  type ClockWidgetConfig,
  type ListWidgetConfig,
  type WidgetSettingsKind,
} from '../services/widgetConfig';
import type { SettingsFooterAction } from '../../settings/footer';

const COMPACT: Record<WidgetSettingsKind, (config: unknown) => Record<string, unknown>> = {
  clock: compactClockConfig,
  calendar: compactCalendarConfig,
  list: compactListConfig,
};

const META: Record<WidgetSettingsKind, { label: string; icon: typeof Clock3; empty: string }> = {
  clock: {
    label: 'Clock',
    icon: Clock3,
    empty: 'Add a Clock widget from the dashboard to customize it.',
  },
  calendar: {
    label: 'Calendar',
    icon: CalendarDays,
    empty: 'Add a Calendar widget from the dashboard to customize it.',
  },
  list: {
    label: 'List',
    icon: List,
    empty: 'Add a List widget from the dashboard to customize it.',
  },
};

const FONT_SIZE_OPTIONS = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

export function WidgetSettingsPanel({
  widgetType,
  onFooterChange,
}: {
  widgetType: WidgetSettingsKind;
  onFooterChange?: (action: SettingsFooterAction | null) => void;
}) {
  const widgets = useLiveQuery(
    () => db.widgets.filter((w) => !w.deletedAt && w.widgetType === widgetType).sortBy('sortOrder'),
    [widgetType]
  );
  const [selectedId, setSelectedId] = useState('');
  const meta = META[widgetType];

  if (widgets === undefined) {
    return (
      <p className="p-2 text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
        Loading widget…
      </p>
    );
  }
  if (widgets.length === 0) {
    const Icon = meta.icon;
    return (
      <div className="mx-auto max-w-2xl p-2">
        <div className="grid place-items-center gap-3 rounded-xl border border-dashed border-[var(--line)] p-8 text-center text-[calc(13px_*_var(--font-scale,_1))] text-[var(--muted)]">
          <Icon size={22} className="text-[var(--accent)]" />
          {meta.empty}
        </div>
      </div>
    );
  }

  const widget = widgets.find((w) => w.id === selectedId) ?? widgets[0];
  return (
    <div className="mx-auto max-w-2xl p-2">
      {widgets.length > 1 && (
        <div className="settings-section">
          <div className="settings-title">WIDGET</div>
          <Select
            value={widget.id}
            onChange={setSelectedId}
            aria-label={`Choose ${meta.label} widget`}
            options={widgets.map((w, index) => ({
              value: w.id,
              label: `Widget ${index + 1}`,
              description: `Position ${Math.round(w.x)}, ${Math.round(w.y)}`,
            }))}
          />
        </div>
      )}
      <WidgetConfigForm
        key={widget.id}
        widget={widget}
        widgetType={widgetType}
        onFooterChange={onFooterChange}
      />
    </div>
  );
}

function WidgetConfigForm({
  widget,
  widgetType,
  onFooterChange,
}: {
  widget: Widget;
  widgetType: WidgetSettingsKind;
  onFooterChange?: (action: SettingsFooterAction | null) => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<Record<string, unknown>>(() => ({
    ...(widget.config ?? {}),
  }));
  const [busy, setBusy] = useState(false);
  const compact = COMPACT[widgetType];
  const dirty = JSON.stringify(compact(draft)) !== JSON.stringify(compact(widget.config ?? {}));
  const patch = (key: string, value: unknown) => setDraft((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setBusy(true);
    try {
      await saveWidget({ config: compact(draft) }, widget.id);
      toast('success', `${META[widgetType].label} widget updated`);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Could not save widget settings');
    } finally {
      setBusy(false);
    }
  };

  // Report unsaved state to the settings footer; a ref keeps `save` out of
  // the effect deps so reports only fire when dirty/busy actually change.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const discard = useCallback(() => {
    setDraft({ ...(widget.config ?? {}) });
  }, [widget.config]);
  useEffect(() => {
    onFooterChange?.({
      dirty,
      saving: busy,
      onSave: () => void saveRef.current(),
      onCancel: discard,
    });
    return () => onFooterChange?.(null);
  }, [onFooterChange, dirty, busy, discard]);

  return (
    <>
      {widgetType === 'clock' && <ClockFields config={readClockConfig(draft)} onPatch={patch} />}
      {widgetType === 'calendar' && (
        <CalendarFields config={readCalendarConfig(draft)} onPatch={patch} />
      )}
      {widgetType === 'list' && <ListFields config={readListConfig(draft)} onPatch={patch} />}
      <AppearanceFields draft={draft} onPatch={patch} label={META[widgetType].label} />
    </>
  );
}

function ClockFields({
  config,
  onPatch,
}: {
  config: ClockWidgetConfig;
  onPatch: (key: string, value: unknown) => void;
}) {
  return (
    <div className="settings-section">
      <div className="settings-title">CLOCK</div>
      <label className="collection-setting-label">
        Time format
        <Select
          className="mt-2"
          value={config.timeFormat}
          onChange={(v) => onPatch('timeFormat', v)}
          aria-label="Clock time format"
          options={[
            { value: 'system', label: 'System default', description: 'Follows Profile → Region' },
            { value: '12', label: '12-hour', description: '3:45 PM' },
            { value: '24', label: '24-hour', description: '15:45' },
          ]}
        />
      </label>
      <ToggleRow
        icon={Clock3}
        title="Show seconds"
        checked={config.showSeconds}
        onChange={(v) => onPatch('showSeconds', v)}
        description="Adds a live seconds display to the clock."
        className="mt-3"
      />
      <ToggleRow
        icon={CalendarDays}
        title="Show date"
        checked={config.showDate}
        onChange={(v) => onPatch('showDate', v)}
        description="Shows the current weekday and date below the time."
        className="mt-3"
      />
    </div>
  );
}

function CalendarFields({
  config,
  onPatch,
}: {
  config: CalendarWidgetConfig;
  onPatch: (key: string, value: unknown) => void;
}) {
  return (
    <div className="settings-section">
      <div className="settings-title">CALENDAR</div>
      <label className="collection-setting-label">
        Week starts on
        <Select
          className="mt-2"
          value={config.weekStartsOn}
          onChange={(v) => onPatch('weekStartsOn', v)}
          aria-label="Calendar week start"
          options={[
            { value: 'monday', label: 'Monday' },
            { value: 'sunday', label: 'Sunday' },
          ]}
        />
      </label>
      <ToggleRow
        icon={CalendarDays}
        title="Show month title"
        checked={config.showTitle}
        onChange={(v) => onPatch('showTitle', v)}
        description="Displays the month and year above the calendar grid."
        className="mt-3"
      />
      <ToggleRow
        icon={Type}
        title="Show weekday labels"
        checked={config.showWeekdayHeaders}
        onChange={(v) => onPatch('showWeekdayHeaders', v)}
        description="Shows the single-letter weekday row."
        className="mt-3"
      />
      <ToggleRow
        icon={CalendarDays}
        title="Highlight today"
        checked={config.highlightToday}
        onChange={(v) => onPatch('highlightToday', v)}
        description="Marks the current day with the accent color."
        className="mt-3"
      />
    </div>
  );
}

function ListFields({
  config,
  onPatch,
}: {
  config: ListWidgetConfig;
  onPatch: (key: string, value: unknown) => void;
}) {
  return (
    <div className="settings-section">
      <div className="settings-title">LIST</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="collection-setting-label">
          Visible items
          <Select
            className="mt-2"
            value={config.maxItems ? String(config.maxItems) : 'all'}
            onChange={(v) => onPatch('maxItems', v === 'all' ? null : Number(v))}
            aria-label="List visible items"
            options={[
              { value: 'all', label: 'All items' },
              { value: '5', label: '5 items' },
              { value: '8', label: '8 items' },
              { value: '12', label: '12 items' },
            ]}
          />
        </label>
        <label className="collection-setting-label">
          Item order
          <Select
            className="mt-2"
            value={config.sortBy}
            onChange={(v) => onPatch('sortBy', v)}
            aria-label="List item order"
            options={[
              { value: 'manual', label: 'Saved order' },
              { value: 'name', label: 'Name A–Z' },
              { value: 'name-desc', label: 'Name Z–A' },
            ]}
          />
        </label>
      </div>
      <ToggleRow
        icon={Plus}
        title="Show add button"
        checked={config.showAddButton}
        onChange={(v) => onPatch('showAddButton', v)}
        description="Lets you add sites directly from the widget."
        className="mt-3"
      />
    </div>
  );
}

function AppearanceFields({
  draft,
  onPatch,
  label,
}: {
  draft: Record<string, unknown>;
  onPatch: (key: string, value: unknown) => void;
  label: string;
}) {
  const siteConfig = useSiteConfig();
  const appearance = readWidgetAppearance(draft);
  return (
    <div className="settings-section">
      <div className="settings-title">APPEARANCE</div>
      <ColorPicker
        label={`${label} accent color`}
        value={appearance.accentColor ?? ''}
        onChange={(v) => onPatch('accentColor', v || null)}
        systemDefault
        presets={siteConfig.accentPalette.length ? [...siteConfig.accentPalette] : undefined}
      />
      <div className="collection-setting-label mt-3 w-full">
        Font
        <FontSelector
          value={appearance.fontFamily ?? ''}
          options={siteConfig.allowedFonts.length ? siteConfig.allowedFonts : FONT_FAMILIES}
          onChange={(v) => onPatch('fontFamily', v || null)}
          defaultOption={{
            value: '',
            label: 'Default',
            previewFontFamily: `'DM Sans', sans-serif`,
          }}
        />
      </div>
      <label className="collection-setting-label mt-3">
        Text size
        <Select
          className="mt-2"
          value={appearance.fontSize}
          onChange={(v) => onPatch('fontSize', v)}
          aria-label={`${label} text size`}
          options={FONT_SIZE_OPTIONS}
        />
      </label>
      <small className="settings-help mt-3">
        Accent, font, and text size apply only to this {label.toLowerCase()} widget.
      </small>
    </div>
  );
}
