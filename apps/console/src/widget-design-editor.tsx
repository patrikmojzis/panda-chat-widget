import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, RotateCcw, Trash2, Upload } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';

import { AssistantAvatarError, normalizeAssistantAvatar } from './assistant-avatar';
import type { ConsoleWidgetSettings, UpdateWidgetSettingsInput } from './console-api';

const DESIGN_PREVIEW_MESSAGE = 'panda-chat-widget:design-preview';
const DESIGN_PREVIEW_READY_MESSAGE = 'panda-chat-widget:design-preview-ready';

export type WidgetDesignDraft = {
  name: string;
  assistantDisplayName: string;
  avatarPreviewUrl: string | null;
  avatarUpdate?: { pngBase64: string } | null;
  launcherLabel: string;
  locale: 'auto' | 'en' | 'sk' | 'cs';
  colorMode: 'light' | 'dark' | 'system';
  welcomeTitle: string;
  welcomeSubtitle: string;
};

export function designDraftFromSettings(settings: ConsoleWidgetSettings): WidgetDesignDraft {
  return {
    name: settings.widget.name,
    assistantDisplayName: settings.config.assistant.displayName,
    avatarPreviewUrl: settings.config.assistant.avatarUrl,
    launcherLabel: settings.config.launcher.label,
    locale: settings.config.locale,
    colorMode: settings.config.theme.colorMode,
    welcomeTitle: settings.config.welcome.title,
    welcomeSubtitle: settings.config.welcome.subtitle,
  };
}

export function designInputFromDraft(draft: WidgetDesignDraft): UpdateWidgetSettingsInput {
  return {
    name: draft.name,
    config: {
      assistant: {
        displayName: draft.assistantDisplayName,
        ...(draft.avatarUpdate !== undefined ? { avatar: draft.avatarUpdate } : {}),
      },
      launcher: { label: draft.launcherLabel, icon: 'message' },
      welcome: { title: draft.welcomeTitle, subtitle: draft.welcomeSubtitle },
      theme: { colorMode: draft.colorMode, accent: 'blue', radius: 'md' },
      locale: draft.locale,
    },
  };
}

export function isDesignDraftDirty(draft: WidgetDesignDraft, settings: ConsoleWidgetSettings): boolean {
  const saved = designDraftFromSettings(settings);
  return draft.avatarUpdate !== undefined
    || draft.name !== saved.name
    || draft.assistantDisplayName !== saved.assistantDisplayName
    || draft.launcherLabel !== saved.launcherLabel
    || draft.locale !== saved.locale
    || draft.colorMode !== saved.colorMode
    || draft.welcomeTitle !== saved.welcomeTitle
    || draft.welcomeSubtitle !== saved.welcomeSubtitle;
}

export function WidgetDesignEditor({
  draft,
  savedSettings,
  submitState,
  onChange,
  onReset,
  onSubmit,
}: {
  draft: WidgetDesignDraft;
  savedSettings: ConsoleWidgetSettings;
  submitState: 'idle' | 'submitting' | 'error';
  onChange(draft: WidgetDesignDraft): void;
  onReset(): void;
  onSubmit(event: FormEvent<HTMLFormElement>): void;
}) {
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const dirty = isDesignDraftDirty(draft, savedSettings);
  const valid = isValidDraft(draft);
  const previewUrl = useMemo(() => {
    const url = new URL(import.meta.env.VITE_WIDGET_PREVIEW_URL ?? '/widget.html', window.location.href);
    url.searchParams.set('designPreview', '1');
    url.searchParams.set('parentOrigin', window.location.origin);
    return url.toString();
  }, []);
  const previewOrigin = useMemo(() => new URL(previewUrl).origin, [previewUrl]);

  const publishPreview = () => {
    iframeRef.current?.contentWindow?.postMessage({
      type: DESIGN_PREVIEW_MESSAGE,
      config: {
        assistant: { displayName: draft.assistantDisplayName || 'Assistant', avatarUrl: draft.avatarPreviewUrl },
        launcher: { label: draft.launcherLabel || 'Open chat', icon: 'message' },
        welcome: { title: draft.welcomeTitle || 'Welcome', subtitle: draft.welcomeSubtitle },
        theme: { colorMode: draft.colorMode, accent: 'blue', radius: 'md' },
        locale: draft.locale,
      },
    }, previewOrigin);
  };

  useEffect(publishPreview, [draft, previewOrigin]);
  useEffect(() => {
    const handlePreviewReady = (event: MessageEvent<unknown>) => {
      if (
        event.source !== iframeRef.current?.contentWindow
        || event.origin !== previewOrigin
        || !isPreviewReadyMessage(event.data)
      ) return;
      publishPreview();
    };
    window.addEventListener('message', handlePreviewReady);
    return () => window.removeEventListener('message', handlePreviewReady);
  }, [draft, previewOrigin]);

  async function handleAvatarFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    setAvatarError(null);
    try {
      const normalized = await normalizeAssistantAvatar(file);
      onChange({
        ...draft,
        avatarPreviewUrl: normalized.previewUrl,
        avatarUpdate: { pngBase64: normalized.pngBase64 },
      });
    } catch (error) {
      setAvatarError(avatarErrorMessage(error));
    }
  }

  return (
    <form className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(360px,460px)]" onSubmit={onSubmit} aria-busy={submitState === 'submitting'}>
      <div className="grid min-w-0 gap-4">
        <SettingsGroup title="General" description="Internal naming and the launcher’s accessible text.">
          <DesignField label="Widget name" htmlFor="widget-settings-name" valueLength={draft.name.length} maxLength={100}>
            <Input id="widget-settings-name" maxLength={100} value={draft.name} onChange={(event) => onChange({ ...draft, name: event.currentTarget.value })} disabled={submitState === 'submitting'} />
          </DesignField>
          <DesignField label="Launcher accessibility label" htmlFor="widget-settings-launcher" valueLength={draft.launcherLabel.length} maxLength={100}>
            <Input id="widget-settings-launcher" maxLength={100} value={draft.launcherLabel} onChange={(event) => onChange({ ...draft, launcherLabel: event.currentTarget.value })} disabled={submitState === 'submitting'} />
            <FieldDescription>The launcher is icon-only. Screen readers announce this label.</FieldDescription>
          </DesignField>
        </SettingsGroup>

        <SettingsGroup title="Assistant branding" description="Shown in the chat header. The avatar is optional.">
          <DesignField label="Assistant display name" htmlFor="widget-settings-assistant" valueLength={draft.assistantDisplayName.length} maxLength={100}>
            <Input id="widget-settings-assistant" maxLength={100} value={draft.assistantDisplayName} onChange={(event) => onChange({ ...draft, assistantDisplayName: event.currentTarget.value })} disabled={submitState === 'submitting'} />
          </DesignField>
          <Field>
            <FieldLabel htmlFor="widget-settings-avatar">Assistant avatar</FieldLabel>
            <div className="flex flex-col gap-3 rounded-xl border bg-muted/20 p-4 sm:flex-row sm:items-center">
              <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl border bg-background text-muted-foreground">
                {draft.avatarPreviewUrl ? <img className="size-full object-cover" src={draft.avatarPreviewUrl} alt="Assistant avatar preview" /> : <ImagePlus className="size-6" aria-hidden="true" />}
              </div>
              <div className="grid min-w-0 gap-2">
                <div className="flex flex-wrap gap-2">
                  <Input ref={uploadRef} id="widget-settings-avatar" className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => void handleAvatarFile(event)} disabled={submitState === 'submitting'} />
                  <Button variant="outline" type="button" onClick={() => uploadRef.current?.click()} disabled={submitState === 'submitting'}><Upload />{draft.avatarPreviewUrl ? 'Replace' : 'Upload'}</Button>
                  {draft.avatarPreviewUrl ? <Button variant="ghost" type="button" onClick={() => { setAvatarError(null); onChange({ ...draft, avatarPreviewUrl: null, avatarUpdate: null }); }} disabled={submitState === 'submitting'}><Trash2 />Remove</Button> : null}
                </div>
                <p className="text-xs text-muted-foreground">PNG, JPEG, or WebP up to 5 MiB. Center-cropped to 256 × 256.</p>
              </div>
            </div>
            {avatarError ? <p className="text-sm text-destructive" role="alert">{avatarError}</p> : null}
          </Field>
        </SettingsGroup>

        <SettingsGroup title="Language" description="Localizes the visitor-facing widget chrome. The Console stays in English.">
          <Field>
            <FieldLabel htmlFor="widget-settings-locale">Visitor widget locale</FieldLabel>
            <Select value={draft.locale} onValueChange={(locale: WidgetDesignDraft['locale']) => onChange({ ...draft, locale })} disabled={submitState === 'submitting'}>
              <SelectTrigger id="widget-settings-locale" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto (visitor browser)</SelectItem>
                <SelectItem value="en">English</SelectItem>
                <SelectItem value="sk">Slovak</SelectItem>
                <SelectItem value="cs">Czech</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>Assistant name and welcome copy remain exactly as authored.</FieldDescription>
          </Field>
          {draft.locale === 'auto' ? <Alert><AlertTitle>Auto affects built-in chrome only</AlertTitle><AlertDescription>Buttons, states, hints, and accessibility labels follow the visitor browser. Your welcome message is not machine-translated.</AlertDescription></Alert> : null}
        </SettingsGroup>

        <SettingsGroup title="Appearance" description="Choose how the visitor widget handles light and dark mode.">
          <Field>
            <FieldLabel htmlFor="widget-settings-color-mode">Theme color mode</FieldLabel>
            <Select value={draft.colorMode} onValueChange={(colorMode: WidgetDesignDraft['colorMode']) => onChange({ ...draft, colorMode })} disabled={submitState === 'submitting'}>
              <SelectTrigger id="widget-settings-color-mode" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="system">System</SelectItem><SelectItem value="light">Light</SelectItem><SelectItem value="dark">Dark</SelectItem></SelectContent>
            </Select>
          </Field>
        </SettingsGroup>

        <SettingsGroup title="Welcome message" description="Owner-authored copy shown before the visitor starts chatting.">
          <DesignField label="Welcome title" htmlFor="widget-settings-title-input" valueLength={draft.welcomeTitle.length} maxLength={120}>
            <Input id="widget-settings-title-input" maxLength={120} value={draft.welcomeTitle} onChange={(event) => onChange({ ...draft, welcomeTitle: event.currentTarget.value })} disabled={submitState === 'submitting'} />
          </DesignField>
          <DesignField label="Welcome subtitle" htmlFor="widget-settings-subtitle" valueLength={draft.welcomeSubtitle.length} maxLength={240}>
            <Textarea id="widget-settings-subtitle" maxLength={240} value={draft.welcomeSubtitle} onChange={(event) => onChange({ ...draft, welcomeSubtitle: event.currentTarget.value })} disabled={submitState === 'submitting'} />
          </DesignField>
        </SettingsGroup>

        {submitState === 'error' ? <Alert variant="destructive" role="alert"><AlertTitle>Settings could not be saved</AlertTitle><AlertDescription>Check the fields and image, then try again.</AlertDescription></Alert> : null}
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
          <Button type="submit" disabled={submitState === 'submitting' || !dirty || !valid}>{submitState === 'submitting' ? <><Spinner />Saving…</> : 'Save changes'}</Button>
          <Button variant="outline" type="button" onClick={() => { setAvatarError(null); onReset(); }} disabled={submitState === 'submitting' || !dirty}><RotateCcw />Reset</Button>
          <span className="ml-auto text-xs text-muted-foreground">{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
        </div>
      </div>

      <aside className="min-w-0 xl:sticky xl:top-6 xl:self-start" aria-label="Live widget preview">
        <Card className="overflow-hidden shadow-none">
          <CardHeader className="border-b bg-muted/20">
            <h3 className="font-semibold leading-none tracking-tight">Live preview</h3>
            <CardDescription>Updates before you save. No visitor session or conversation is created.</CardDescription>
          </CardHeader>
          <CardContent className="p-3 sm:p-4">
            <div className="mx-auto h-[560px] max-h-[70vh] min-h-[480px] w-full overflow-hidden rounded-[24px] border bg-background shadow-sm">
              <iframe ref={iframeRef} className="size-full border-0" src={previewUrl} title="Unsaved widget design preview" onLoad={publishPreview} />
            </div>
          </CardContent>
        </Card>
      </aside>
    </form>
  );
}

function SettingsGroup({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <Card className="shadow-none"><CardHeader><h3 className="font-semibold leading-none tracking-tight">{title}</h3><CardDescription>{description}</CardDescription></CardHeader><CardContent className="grid gap-5">{children}</CardContent></Card>;
}

function DesignField({ label, htmlFor, valueLength, maxLength, children }: { label: string; htmlFor: string; valueLength: number; maxLength: number; children: React.ReactNode }) {
  return <Field><div className="flex items-baseline justify-between gap-3"><FieldLabel htmlFor={htmlFor}>{label}</FieldLabel><span className="text-xs tabular-nums text-muted-foreground">{valueLength}/{maxLength}</span></div>{children}</Field>;
}

function isValidDraft(draft: WidgetDesignDraft): boolean {
  return Boolean(draft.name.trim()
    && draft.assistantDisplayName.trim()
    && draft.launcherLabel.trim()
    && draft.welcomeTitle.trim()
    && draft.welcomeSubtitle.trim());
}

function avatarErrorMessage(error: unknown): string {
  if (!(error instanceof AssistantAvatarError)) return 'The image could not be processed.';
  if (error.code === 'unsupported_type') return 'Choose a PNG, JPEG, or WebP image.';
  if (error.code === 'input_too_large') return 'The source image must be 5 MiB or smaller.';
  if (error.code === 'output_too_large') return 'The normalized PNG is too complex. Choose a simpler image.';
  return 'The image could not be decoded.';
}

function isPreviewReadyMessage(value: unknown): value is { type: typeof DESIGN_PREVIEW_READY_MESSAGE } {
  return typeof value === 'object'
    && value !== null
    && !Array.isArray(value)
    && Reflect.get(value, 'type') === DESIGN_PREVIEW_READY_MESSAGE;
}
