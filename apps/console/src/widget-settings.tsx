import { type FormEvent, useEffect, useState } from 'react';
import {
  activatePendingPandaMtlsCredential,
  ApiError,
  cancelPendingPandaMtlsCredential,
  createWidgetDomain,
  deleteWidget,
  deleteWidgetDomain,
  disablePandaMtls,
  disconnectPandaWidgetConnection,
  downloadPendingPandaMtlsCa,
  generatePendingPandaMtlsCredential,
  getPandaWidgetConnection,
  getWidgetIdentityProvider,
  getWidgetSettings,
  listWidgetDomains,
  rotatePandaWidgetReplyToken,
  rotateWidgetIdentitySecret,
  savePandaWidgetConnection,
  saveWidgetIdentityProvider,
  testPendingPandaMtlsCredential,
  testPandaWidgetConnection,
  updateWidgetDomain,
  updateWidgetSettings,
  type PandaWidgetConnection,
  type PandaGatewayMtlsCredentialMetadata,
  type ConsoleAllowedDomain,
  type ConsoleWidgetSettings,
  type UpdateWidgetSettingsInput,
  type WidgetIdentityProvider,
} from './console-api';

type WidgetSettingsState =
  | { status: 'loading' }
  | { status: 'ready'; settings: ConsoleWidgetSettings; domains: ConsoleAllowedDomain[] }
  | { status: 'notFound' }
  | { status: 'error' };

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from './console-presentation';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';

type SubmitState = 'idle' | 'submitting' | 'error';

type WidgetSettingsForm = {
  name: string;
  assistantDisplayName: string;
  launcherLabel: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  colorMode: 'light' | 'dark' | 'system';
};

type PandaConnectionDraft = {
  gatewayBaseUrl: string;
  eventType: string;
  clientId: string;
  clientSecret: string;
};

type IdentityDraft = {
  authPolicy: WidgetIdentityProvider['authPolicy'];
  issuer: string;
};

type NavigateHandler = (path: string) => void;

export function WidgetSettingsPage({
  onNavigate,
  siteId,
  widgetId,
}: {
  onNavigate: NavigateHandler;
  siteId: string;
  widgetId: string;
}) {
  const [state, setState] = useState<WidgetSettingsState>({ status: 'loading' });
  const [form, setForm] = useState<WidgetSettingsForm | null>(null);
  const [domainDraft, setDomainDraft] = useState('');
  const [pandaConnection, setPandaConnection] = useState<PandaWidgetConnection | null>(null);
  const [connectionDraft, setConnectionDraft] = useState<PandaConnectionDraft>(emptyConnectionDraft());
  const [oneTimeReplyToken, setOneTimeReplyToken] = useState<string | null>(null);
  const [identityProvider, setIdentityProvider] = useState<WidgetIdentityProvider | null>(null);
  const [identityDraft, setIdentityDraft] = useState<IdentityDraft>({ authPolicy: 'allow-anonymous', issuer: '' });
  const [oneTimeIdentitySecret, setOneTimeIdentitySecret] = useState<string | null>(null);
  const [submitState, setSubmitState] = useState<SubmitState>('idle');
  const [connectionSubmitState, setConnectionSubmitState] = useState<SubmitState>('idle');
  const [identitySubmitState, setIdentitySubmitState] = useState<SubmitState>('idle');
  const [mtlsSubmitState, setMtlsSubmitState] = useState<SubmitState>('idle');
  const [domainSubmitState, setDomainSubmitState] = useState<SubmitState>('idle');
  const [widgetManageState, setWidgetManageState] = useState<SubmitState>('idle');
  const [copiedSnippet, setCopiedSnippet] = useState<string | null>(null);
  const [domainPendingDeleteId, setDomainPendingDeleteId] = useState<string | null>(null);
  const [widgetDeleteOpen, setWidgetDeleteOpen] = useState(false);
  const [mtlsDisableOpen, setMtlsDisableOpen] = useState(false);
  useEffect(() => {
    let isCurrent = true;

    async function loadWidgetSettings() {
      try {
        const [settings, domains, connection, identity] = await Promise.all([
          getWidgetSettings(siteId, widgetId),
          listWidgetDomains(siteId, widgetId),
          getPandaWidgetConnection(siteId, widgetId),
          getWidgetIdentityProvider(siteId, widgetId),
        ]);

        if (isCurrent) {
          setState({ status: 'ready', settings, domains });
          setForm(formFromSettings(settings));
          setPandaConnection(connection);
          setConnectionDraft(connectionDraftFromConnection(connection));
          setOneTimeReplyToken(null);
          setIdentityProvider(identity);
          setIdentityDraft(identityDraftFromProvider(identity));
          setOneTimeIdentitySecret(null);
          setCopiedSnippet(null);
          setDomainPendingDeleteId(null);
        }
      } catch (error) {
        if (!isCurrent) {
          return;
        }

        setState(error instanceof ApiError && error.status === 404 ? { status: 'notFound' } : { status: 'error' });
      }
    }

    setState({ status: 'loading' });
    setForm(null);
    setPandaConnection(null);
    setIdentityProvider(null);
    setConnectionDraft(emptyConnectionDraft());
    void loadWidgetSettings();

    return () => {
      isCurrent = false;
    };
  }, [siteId, widgetId]);

  async function refreshReadyState() {
    const [settings, domains, connection] = await Promise.all([
      getWidgetSettings(siteId, widgetId),
      listWidgetDomains(siteId, widgetId),
      getPandaWidgetConnection(siteId, widgetId),
    ]);
    setState({ status: 'ready', settings, domains });
    setForm(formFromSettings(settings));
    setPandaConnection(connection);
    setConnectionDraft(connectionDraftFromConnection(connection));
    setCopiedSnippet(null);
  }

  async function handleSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form) {
      return;
    }

    setSubmitState('submitting');

    try {
      const input: UpdateWidgetSettingsInput = {
        name: form.name,
        config: {
          assistant: { displayName: form.assistantDisplayName },
          launcher: { label: form.launcherLabel, icon: 'message' },
          welcome: { title: form.welcomeTitle, subtitle: form.welcomeSubtitle },
          theme: { colorMode: form.colorMode, accent: 'blue', radius: 'md' },
        },
      };
      const settings = await updateWidgetSettings(siteId, widgetId, input);
      if (state.status === 'ready') {
        setState({ status: 'ready', settings, domains: state.domains });
      }

      setForm(formFromSettings(settings));
      setSubmitState('idle');
      toast.success('Widget settings saved');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'notFound' });
      } else {
        setSubmitState('error');
      }
    }
  }

  async function handleConnectionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!connectionDraft.gatewayBaseUrl.trim() || !connectionDraft.eventType.trim() || !connectionDraft.clientId.trim()) {
      return;
    }

    setConnectionSubmitState('submitting');

    try {
      const connection = await savePandaWidgetConnection(siteId, widgetId, {
        gatewayBaseUrl: connectionDraft.gatewayBaseUrl,
        eventType: connectionDraft.eventType,
        clientId: connectionDraft.clientId,
        ...(connectionDraft.clientSecret.trim() ? { clientSecret: connectionDraft.clientSecret } : {}),
      });
      setPandaConnection(connection);
      setConnectionDraft(connectionDraftFromConnection(connection));
      setOneTimeReplyToken(connection.replyToken ?? null);
      setConnectionSubmitState('idle');
      toast.success('Panda Gateway connection saved');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'notFound' });
      } else {
        setConnectionSubmitState('error');
      }
    }
  }

  async function handleIdentitySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!identityDraft.issuer.trim()) return;
    setIdentitySubmitState('submitting');
    try {
      const identity = await saveWidgetIdentityProvider(siteId, widgetId, identityDraft);
      setIdentityProvider(identity);
      setIdentityDraft(identityDraftFromProvider(identity));
      setOneTimeIdentitySecret(identity.identitySecret ?? null);
      setIdentitySubmitState('idle');
      toast.success('Identity provider saved');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'notFound' });
      else setIdentitySubmitState('error');
    }
  }

  async function handleIdentitySecretRotate() {
    setIdentitySubmitState('submitting');
    try {
      const identity = await rotateWidgetIdentitySecret(siteId, widgetId);
      setIdentityProvider(identity);
      setOneTimeIdentitySecret(identity.identitySecret ?? null);
      setIdentitySubmitState('idle');
      toast.success('Identity secret rotated');
    } catch {
      setIdentitySubmitState('error');
    }
  }

  async function handleConnectionClear() {
    setConnectionSubmitState('submitting');

    try {
      await disconnectPandaWidgetConnection(siteId, widgetId);
      const connection = await getPandaWidgetConnection(siteId, widgetId);
      setPandaConnection(connection);
      setConnectionDraft(emptyConnectionDraft());
      setOneTimeReplyToken(null);
      setConnectionSubmitState('idle');
      toast.success('Panda Gateway disconnected');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'notFound' });
      } else {
        setConnectionSubmitState('error');
      }
    }
  }

  async function handleDomainSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domain = domainDraft.trim();

    if (!domain) {
      return;
    }

    setDomainSubmitState('submitting');

    try {
      await createWidgetDomain(siteId, widgetId, { domain });
      setDomainDraft('');
      await refreshReadyState();
      setDomainSubmitState('idle');
      toast.success('Allowed domain added');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'notFound' });
      } else {
        setDomainSubmitState('error');
      }
    }
  }

  async function handleDeleteDomain(domainId: string) {
    setDomainSubmitState('submitting');

    try {
      await deleteWidgetDomain(siteId, widgetId, domainId);
      await refreshReadyState();
      setDomainSubmitState('idle');
      setDomainPendingDeleteId(null);
      toast.success('Allowed domain deleted');
    } catch (error) {
      setDomainPendingDeleteId(null);
      if (error instanceof ApiError && error.status === 404) {
        setState({ status: 'notFound' });
      } else {
        setDomainSubmitState('error');
      }
    }
  }

  async function handleToggleDomain(domainId: string, enabled: boolean) {
    setDomainSubmitState('submitting');

    try {
      await updateWidgetDomain(siteId, widgetId, domainId, enabled);
      await refreshReadyState();
      setDomainSubmitState('idle');
      toast.success(enabled ? 'Allowed domain enabled' : 'Allowed domain disabled');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'notFound' });
      else setDomainSubmitState('error');
    }
  }

  async function handleToggleWidget() {
    if (state.status !== 'ready') return;
    setWidgetManageState('submitting');

    try {
      const settings = await updateWidgetSettings(siteId, widgetId, {
        enabled: !state.settings.widget.enabled,
      });
      setState({ ...state, settings });
      setWidgetManageState('idle');
      toast.success(settings.widget.enabled ? 'Widget enabled' : 'Widget disabled');
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ status: 'notFound' });
      else setWidgetManageState('error');
    }
  }

  async function handleDeleteWidget() {
    setWidgetManageState('submitting');

    try {
      await deleteWidget(siteId, widgetId);
      onNavigate(`/console/sites/${siteId}`);
    } catch (error) {
      setWidgetDeleteOpen(false);
      if (error instanceof ApiError && error.status === 404) setState({ status: 'notFound' });
      else setWidgetManageState('error');
    }
  }

  async function copyText(value: string, onCopied: () => void, successMessage: string) {
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      onCopied();
      toast.success(successMessage);
    } catch {
      toast.error('Copy failed. Select the text and copy it manually.');
    }
  }

  function handleCopySnippet(snippet: string) {
    void copyText(snippet, () => setCopiedSnippet(snippet), 'Install snippet copied');
  }

  async function handleConnectionTest() {
    setConnectionSubmitState('submitting');
    try {
      await testPandaWidgetConnection(siteId, widgetId);
      const connection = await getPandaWidgetConnection(siteId, widgetId);
      setPandaConnection(connection);
      setConnectionSubmitState('idle');
      toast.success('Gateway OAuth connection works');
    } catch {
      setPandaConnection(await getPandaWidgetConnection(siteId, widgetId).catch(() => pandaConnection));
      setConnectionSubmitState('error');
    }
  }

  async function handleReplyTokenRotate() {
    setConnectionSubmitState('submitting');
    try {
      const result = await rotatePandaWidgetReplyToken(siteId, widgetId);
      setOneTimeReplyToken(result.replyToken);
      setConnectionSubmitState('idle');
      toast.success('Reply token rotated');
    } catch {
      setConnectionSubmitState('error');
    }
  }

  async function refreshPandaConnection() {
    const connection = await getPandaWidgetConnection(siteId, widgetId);
    setPandaConnection(connection);
    return connection;
  }

  async function handleMtlsGenerate() {
    setMtlsSubmitState('submitting');
    try {
      const isRotation = pandaConnection?.mtls.status === 'active';
      setPandaConnection(await generatePendingPandaMtlsCredential(siteId, widgetId));
      setMtlsSubmitState('idle');
      toast.success(isRotation ? 'Rotation identity generated' : 'mTLS identity generated');
    } catch {
      setMtlsSubmitState('error');
    }
  }

  async function handleMtlsDownload() {
    setMtlsSubmitState('submitting');
    try {
      const blob = await downloadPendingPandaMtlsCa(siteId, widgetId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `panda-widget-${widgetId}-client-ca.pem`;
      link.click();
      URL.revokeObjectURL(url);
      setMtlsSubmitState('idle');
      toast.success('Client CA downloaded');
    } catch {
      setMtlsSubmitState('error');
    }
  }

  async function handleMtlsPendingTest() {
    setMtlsSubmitState('submitting');
    try {
      await testPendingPandaMtlsCredential(siteId, widgetId);
      await refreshPandaConnection();
      setMtlsSubmitState('idle');
      toast.success('Proxy requires and accepts the pending certificate');
    } catch {
      await refreshPandaConnection().catch(() => pandaConnection);
      setMtlsSubmitState('error');
    }
  }

  async function handleMtlsActivate() {
    setMtlsSubmitState('submitting');
    try {
      setPandaConnection(await activatePendingPandaMtlsCredential(siteId, widgetId));
      setMtlsSubmitState('idle');
      toast.success('mTLS identity activated');
    } catch {
      setMtlsSubmitState('error');
    }
  }

  async function handleMtlsCancel() {
    setMtlsSubmitState('submitting');
    try {
      await cancelPendingPandaMtlsCredential(siteId, widgetId);
      await refreshPandaConnection();
      setMtlsSubmitState('idle');
      toast.success('Pending mTLS identity removed');
    } catch {
      setMtlsSubmitState('error');
    }
  }

  async function handleMtlsDisable() {
    setMtlsSubmitState('submitting');
    try {
      await disablePandaMtls(siteId, widgetId);
      await refreshPandaConnection();
      setMtlsDisableOpen(false);
      setMtlsSubmitState('idle');
      toast.success('mTLS disabled');
    } catch {
      setMtlsDisableOpen(false);
      setMtlsSubmitState('error');
    }
  }

  if (state.status === 'loading') {
    return (
      <Card className="w-full max-w-[940px]" role="status" aria-live="polite">
        <CardHeader className="space-y-2">
          <span className="sr-only">Loading widget settings…</span>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
      </Card>
    );
  }

  if (state.status === 'notFound') {
    return (
      <Alert variant="destructive" className="max-w-[940px]">
        <AlertCircle className="size-4" />
        <AlertTitle>Widget not found</AlertTitle>
        <AlertDescription>This widget is not available in the current workspace.</AlertDescription>
      </Alert>
    );
  }

  if (state.status === 'error' || !form || !pandaConnection || !identityProvider) {
    return (
      <Alert variant="destructive" aria-live="assertive" className="max-w-[940px]">
        <AlertCircle className="size-4" />
        <AlertTitle>Widget settings unavailable</AlertTitle>
        <AlertDescription>Refresh the page and try again.</AlertDescription>
      </Alert>
    );
  }

  const snippet = state.settings.install.snippet;
  const hasSnippet = state.settings.install.snippetAvailable && snippet !== null;
  const canSaveSettings = Boolean(
    form.name.trim() &&
    form.assistantDisplayName.trim() &&
    form.launcherLabel.trim() &&
    form.welcomeTitle.trim() &&
    form.welcomeSubtitle.trim(),
  );
  const mtlsOriginWillChange = pandaConnection.mtls.status !== 'disabled' &&
    originsDiffer(pandaConnection.gatewayBaseUrl, connectionDraft.gatewayBaseUrl);

  return (
    <section className="grid min-w-0 w-full gap-6" aria-labelledby="widget-settings-title">
      <PageHeader
        eyebrow="Widget settings"
        title={state.settings.widget.name}
        body="Manage the assistant copy, allowed domains, connection, and install snippet."
        action={<Button variant="ghost" type="button" onClick={() => onNavigate(`/console/sites/${siteId}`)}><ArrowLeft className="size-4" />Back to site</Button>}
        titleId="widget-settings-title"
      />

      <div className="flex min-w-0 flex-col gap-2 rounded-xl border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between" aria-label="Widget public key">
        <div>
          <p className="text-sm font-medium">Public key</p>
          <p className="text-xs text-muted-foreground">Safe to publish through the loader on allowed domains.</p>
        </div>
        <code className="min-w-0 max-w-full rounded-md bg-background px-2.5 py-1.5 text-xs font-mono break-all ring-1 ring-border">{state.settings.widget.publicKey}</code>
      </div>

      <Card className="shadow-none" aria-label="Widget lifecycle">
        <CardHeader className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold leading-none tracking-tight">Widget lifecycle</h3>
            <Badge variant={state.settings.widget.enabled ? 'secondary' : 'outline'}>
              {state.settings.widget.enabled ? 'Enabled' : 'Disabled'}
            </Badge>
          </div>
          <CardDescription>Pause public bootstrap without losing settings, or permanently delete this widget and its data.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" type="button" onClick={() => void handleToggleWidget()} disabled={widgetManageState === 'submitting'}>
              {state.settings.widget.enabled ? 'Disable widget' : 'Enable widget'}
            </Button>
            <Dialog open={widgetDeleteOpen} onOpenChange={setWidgetDeleteOpen}>
              <DialogTrigger asChild><Button variant="destructive" type="button" disabled={widgetManageState === 'submitting'}>Delete widget</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Delete {state.settings.widget.name}?</DialogTitle>
                  <DialogDescription>This permanently deletes its domains, conversations, messages, and delivery records. This cannot be undone.</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <DialogClose asChild><Button variant="outline" type="button" disabled={widgetManageState === 'submitting'}>Cancel</Button></DialogClose>
                  <Button variant="destructive" type="button" onClick={() => void handleDeleteWidget()} disabled={widgetManageState === 'submitting'}>
                    {widgetManageState === 'submitting' ? <><Spinner /> Deleting…</> : 'Delete widget permanently'}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
          <FormStatus id="widget-manage-error" state={widgetManageState} error="Widget could not be updated. Try again." />
        </CardContent>
      </Card>

      <Tabs className="min-w-0" defaultValue="copy">
        <TabsList variant="line" className="h-auto w-full max-w-full justify-start overflow-x-auto border-b" aria-label="Widget settings sections">
          <TabsTrigger className="flex-none px-3" value="copy">Design</TabsTrigger>
          <TabsTrigger className="flex-none px-3" value="connection">Connection</TabsTrigger>
          <TabsTrigger className="flex-none px-3" value="identity">Identity</TabsTrigger>
          <TabsTrigger className="flex-none px-3" value="domains">Domains</TabsTrigger>
          <TabsTrigger className="flex-none px-3" value="install">Install</TabsTrigger>
        </TabsList>

        <TabsContent className="pt-4" value="copy">
          <Card className="shadow-none">
            <form onSubmit={handleSettingsSubmit} aria-busy={submitState === 'submitting'}>
              <CardHeader className="space-y-2">
                <h3 className="font-semibold leading-none tracking-tight">Appearance and welcome copy</h3>
                <CardDescription>Customize the safe text and theme tokens shown to visitors.</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4">
                <FieldGroup className="gap-4 sm:grid sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="widget-settings-name">Widget name</FieldLabel>
                    <Input id="widget-settings-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.currentTarget.value })} disabled={submitState === 'submitting'} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="widget-settings-assistant">Assistant display name</FieldLabel>
                    <Input id="widget-settings-assistant" value={form.assistantDisplayName} onChange={(event) => setForm({ ...form, assistantDisplayName: event.currentTarget.value })} disabled={submitState === 'submitting'} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="widget-settings-launcher">Launcher label</FieldLabel>
                    <Input id="widget-settings-launcher" value={form.launcherLabel} onChange={(event) => setForm({ ...form, launcherLabel: event.currentTarget.value })} disabled={submitState === 'submitting'} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="widget-settings-color-mode">Theme color mode</FieldLabel>
                    <Select value={form.colorMode} onValueChange={(colorMode: WidgetSettingsForm['colorMode']) => setForm({ ...form, colorMode })} disabled={submitState === 'submitting'}>
                      <SelectTrigger id="widget-settings-color-mode" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="system">System</SelectItem>
                        <SelectItem value="light">Light</SelectItem>
                        <SelectItem value="dark">Dark</SelectItem>
                      </SelectContent>
                    </Select>
                    <FieldDescription>Choose whether the widget follows the visitor device or uses a fixed theme.</FieldDescription>
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="widget-settings-title-input">Welcome title</FieldLabel>
                    <Input id="widget-settings-title-input" value={form.welcomeTitle} onChange={(event) => setForm({ ...form, welcomeTitle: event.currentTarget.value })} disabled={submitState === 'submitting'} />
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="widget-settings-subtitle">Welcome subtitle</FieldLabel>
                    <Textarea id="widget-settings-subtitle" value={form.welcomeSubtitle} onChange={(event) => setForm({ ...form, welcomeSubtitle: event.currentTarget.value })} disabled={submitState === 'submitting'} />
                    <FieldDescription>Shown beneath the welcome title before the visitor starts chatting.</FieldDescription>
                  </Field>
                </FieldGroup>
                <FormStatus id="widget-settings-error" state={submitState} error="Settings could not be saved. Check the plain text fields and try again." />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={submitState === 'submitting' || !canSaveSettings}>Save settings</Button>
                </div>
              </CardContent>
            </form>
          </Card>
        </TabsContent>

        <TabsContent className="pt-4" value="identity">
          <Card className="shadow-none" aria-labelledby="identity-provider-title" aria-busy={identitySubmitState === 'submitting'}>
            <CardHeader className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 id="identity-provider-title" className="font-semibold leading-none tracking-tight">Authenticated visitors</h3>
                <Badge variant={identityProvider.secretConfigured ? 'secondary' : 'outline'}>
                  {identityProvider.secretConfigured ? 'Configured' : 'Not configured'}
                </Badge>
              </div>
              <CardDescription>Trust short-lived HS256 identity tokens from an application such as Intelligence Hub.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {!identityProvider.platformConfigured ? (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertTitle>Identity encryption unavailable</AlertTitle>
                  <AlertDescription>Configure PANDA_GATEWAY_CREDENTIALS_MASTER_KEY before saving an identity provider.</AlertDescription>
                </Alert>
              ) : null}
              <form className="grid gap-4" onSubmit={handleIdentitySubmit}>
                <FieldGroup className="gap-4 sm:grid sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="widget-auth-policy">Authentication policy</FieldLabel>
                    <Select value={identityDraft.authPolicy} onValueChange={(authPolicy: IdentityDraft['authPolicy']) => setIdentityDraft({ ...identityDraft, authPolicy })} disabled={identitySubmitState === 'submitting'}>
                      <SelectTrigger id="widget-auth-policy" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="allow-anonymous">Allow anonymous</SelectItem>
                        <SelectItem value="require-authenticated">Require authenticated</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="widget-identity-issuer">Trusted issuer</FieldLabel>
                    <Input id="widget-identity-issuer" autoComplete="off" placeholder="urn:metabase:site-uuid" value={identityDraft.issuer} onChange={(event) => setIdentityDraft({ ...identityDraft, issuer: event.currentTarget.value })} disabled={identitySubmitState === 'submitting'} />
                  </Field>
                </FieldGroup>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={identitySubmitState === 'submitting' || !identityProvider.platformConfigured || !identityDraft.issuer.trim()}>Save identity provider</Button>
                  <Button variant="outline" type="button" onClick={() => void handleIdentitySecretRotate()} disabled={identitySubmitState === 'submitting' || !identityProvider.secretConfigured}>Rotate secret</Button>
                </div>
              </form>
              <FormStatus id="widget-identity-error" state={identitySubmitState} error="Identity provider operation failed. Check the issuer and platform encryption key." />
              {identityProvider.previousSecretValidUntil ? <p className="text-xs text-muted-foreground">Previous secret accepted until {formatDate(identityProvider.previousSecretValidUntil)}.</p> : null}
              {oneTimeIdentitySecret ? (
                <div className="grid gap-3 rounded-xl border bg-muted/20 p-4">
                  <strong className="text-sm">Copy this signing secret now—it will not be shown again.</strong>
                  <Textarea readOnly className="font-mono text-xs" value={oneTimeIdentitySecret} aria-label="One-time identity signing secret" />
                  <Button variant="outline" type="button" onClick={() => void copyText(oneTimeIdentitySecret, () => undefined, 'Identity secret copied')}>Copy secret</Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent className="pt-4" value="connection">
          <Card className="shadow-none" aria-labelledby="panda-connection-title" aria-busy={connectionSubmitState === 'submitting'}>
            <CardHeader className="space-y-2">
              <h3 id="panda-connection-title" className="font-semibold leading-none tracking-tight">Panda connection</h3>
              <CardDescription>Connect this widget to the Panda Gateway owned by this widget’s organization.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{pandaConnection.status === 'configured' ? 'Configured' : 'Not configured'}</Badge>
                {pandaConnection.lastTestStatus ? (
                  <Badge variant={pandaConnection.lastTestStatus === 'success' ? 'secondary' : 'destructive'}>
                    Last test: {pandaConnection.lastTestStatus}
                  </Badge>
                ) : null}
              </div>
              <dl className="grid gap-3 sm:grid-cols-5" aria-label="Gateway delivery summary">
                {Object.entries({
                  Queued: pandaConnection.delivery.queued,
                  'In flight': pandaConnection.delivery.claimed,
                  Sent: pandaConnection.delivery.sent,
                  Replied: pandaConnection.delivery.replied,
                  Failed: pandaConnection.delivery.failed,
                }).map(([label, value]) => (
                  <div className="rounded-xl border bg-background p-3" key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="text-xl font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {pandaConnection.delivery.latestFailure ? (
                <p className="text-xs text-muted-foreground">
                  Latest failure: {pandaConnection.delivery.latestFailure.errorCode ?? 'unknown'}
                  {pandaConnection.delivery.latestFailure.httpStatus ? ` · HTTP ${pandaConnection.delivery.latestFailure.httpStatus}` : ''}
                </p>
              ) : null}
              {!pandaConnection.platformConfigured ? (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" />
                  <AlertTitle>Gateway integration unavailable</AlertTitle>
                  <AlertDescription>The platform encryption key and public application origin must be configured first.</AlertDescription>
                </Alert>
              ) : null}
              <form className="grid gap-4" onSubmit={handleConnectionSubmit}>
                <FieldGroup className="gap-4 sm:grid sm:grid-cols-2">
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="panda-gateway-url">Gateway base URL</FieldLabel>
                    <Input id="panda-gateway-url" type="url" placeholder="https://panda.example.com/gateway" value={connectionDraft.gatewayBaseUrl} onChange={(event) => setConnectionDraft({ ...connectionDraft, gatewayBaseUrl: event.currentTarget.value })} disabled={connectionSubmitState === 'submitting'} />
                    <FieldDescription>Public HTTPS only. A Gateway path prefix is preserved.</FieldDescription>
                    {mtlsOriginWillChange ? (
                      <p className="text-sm text-destructive" role="alert">Saving a different Gateway origin permanently removes its mTLS identities. Set it up again after saving.</p>
                    ) : null}
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="panda-event-type">Gateway event type</FieldLabel>
                    <Input id="panda-event-type" placeholder="chat.widget.message" value={connectionDraft.eventType} onChange={(event) => setConnectionDraft({ ...connectionDraft, eventType: event.currentTarget.value })} disabled={connectionSubmitState === 'submitting'} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="panda-client-id">OAuth client ID</FieldLabel>
                    <Input id="panda-client-id" autoComplete="off" value={connectionDraft.clientId} onChange={(event) => setConnectionDraft({ ...connectionDraft, clientId: event.currentTarget.value })} disabled={connectionSubmitState === 'submitting'} />
                  </Field>
                  <Field className="sm:col-span-2">
                    <FieldLabel htmlFor="panda-client-secret">OAuth client secret</FieldLabel>
                    <Input id="panda-client-secret" type="password" autoComplete="new-password" placeholder={pandaConnection.secretConfigured ? 'Leave blank to keep the current secret' : 'Required'} value={connectionDraft.clientSecret} onChange={(event) => setConnectionDraft({ ...connectionDraft, clientSecret: event.currentTarget.value })} disabled={connectionSubmitState === 'submitting'} />
                  </Field>
                </FieldGroup>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={connectionSubmitState === 'submitting' || !pandaConnection.platformConfigured}>Save connection</Button>
                  <Button variant="outline" type="button" onClick={() => void handleConnectionTest()} disabled={connectionSubmitState === 'submitting' || pandaConnection.status !== 'configured'}>Test OAuth</Button>
                  <Button variant="outline" type="button" onClick={() => void handleReplyTokenRotate()} disabled={connectionSubmitState === 'submitting' || pandaConnection.status !== 'configured'}>Rotate reply token</Button>
                  <Button variant="destructive" type="button" onClick={() => void handleConnectionClear()} disabled={connectionSubmitState === 'submitting' || pandaConnection.status !== 'configured'}>Disconnect</Button>
                </div>
              </form>
              <FormStatus id="widget-connection-error" state={connectionSubmitState} error="Panda connection operation failed. Check the credentials and Gateway URL." />
              <Separator />
              <section className="grid gap-4" aria-labelledby="transport-security-title" aria-busy={mtlsSubmitState === 'submitting'}>
                <div className="grid gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 id="transport-security-title" className="font-semibold">Transport security</h4>
                    <Badge variant={pandaConnection.mtls.status === 'active' || pandaConnection.mtls.status === 'rotation_pending' ? 'secondary' : 'outline'}>
                      {mtlsStatusLabel(pandaConnection.mtls.status)}
                    </Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">mTLS proves this widget server’s identity to your public Gateway proxy. The private key stays encrypted and is never displayed or downloadable.</p>
                </div>

                {pandaConnection.status !== 'configured' ? (
                  <Alert>
                    <AlertCircle className="size-4" />
                    <AlertTitle>Save the connection first</AlertTitle>
                    <AlertDescription>mTLS identities are bound to this widget and its configured Gateway origin.</AlertDescription>
                  </Alert>
                ) : null}

                {pandaConnection.mtls.active ? (
                  <MtlsCredentialCard title="Active identity" credential={pandaConnection.mtls.active} active />
                ) : null}

                {pandaConnection.mtls.pending ? (
                  <>
                    {pandaConnection.mtls.status === 'rotation_pending' ? (
                      <Alert>
                        <AlertCircle className="size-4" />
                        <AlertTitle>Rotation in progress</AlertTitle>
                        <AlertDescription>Trust both CA files at the proxy, test the pending identity, activate it, then remove the old CA. Activation immediately stops using the old client certificate.</AlertDescription>
                      </Alert>
                    ) : null}
                    <MtlsCredentialCard title={pandaConnection.mtls.status === 'rotation_pending' ? 'Pending rotation identity' : 'Pending identity'} credential={pandaConnection.mtls.pending} />
                    <ProxySetupGuide
                      gatewayBaseUrl={pandaConnection.gatewayBaseUrl}
                      onCopy={(value, label) => void copyText(value, () => undefined, `${label} copied`)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button variant="outline" type="button" onClick={() => void handleMtlsDownload()} disabled={mtlsSubmitState === 'submitting'}>Download public CA</Button>
                      <Button variant="outline" type="button" onClick={() => void handleMtlsPendingTest()} disabled={mtlsSubmitState === 'submitting'}>Test certificate</Button>
                      <Button type="button" onClick={() => void handleMtlsActivate()} disabled={mtlsSubmitState === 'submitting' || pandaConnection.mtls.pending.lastTestStatus !== 'success'}>Activate mTLS</Button>
                      <Button variant="ghost" type="button" onClick={() => void handleMtlsCancel()} disabled={mtlsSubmitState === 'submitting'}>Cancel setup</Button>
                    </div>
                  </>
                ) : null}

                {pandaConnection.mtls.status === 'disabled' ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={() => void handleMtlsGenerate()} disabled={mtlsSubmitState === 'submitting' || pandaConnection.status !== 'configured'}>Set up mTLS</Button>
                  </div>
                ) : null}

                {pandaConnection.mtls.active ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" type="button" onClick={() => void handleConnectionTest()} disabled={mtlsSubmitState === 'submitting' || connectionSubmitState === 'submitting'}>Test active mTLS</Button>
                    {!pandaConnection.mtls.pending ? (
                      <Button variant="outline" type="button" onClick={() => void handleMtlsGenerate()} disabled={mtlsSubmitState === 'submitting'}>Rotate certificate</Button>
                    ) : null}
                    <Dialog open={mtlsDisableOpen} onOpenChange={setMtlsDisableOpen}>
                      <DialogTrigger asChild><Button variant="destructive" type="button" disabled={mtlsSubmitState === 'submitting'}>Disable mTLS</Button></DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Disable mTLS?</DialogTitle>
                          <DialogDescription>This permanently deletes every mTLS identity for this widget. Confirm that your proxy accepts OAuth requests without a client certificate first.</DialogDescription>
                        </DialogHeader>
                        <DialogFooter>
                          <DialogClose asChild><Button variant="outline" type="button" disabled={mtlsSubmitState === 'submitting'}>Cancel</Button></DialogClose>
                          <Button variant="destructive" type="button" onClick={() => void handleMtlsDisable()} disabled={mtlsSubmitState === 'submitting'}>Disable mTLS</Button>
                        </DialogFooter>
                      </DialogContent>
                    </Dialog>
                  </div>
                ) : null}
                <FormStatus id="widget-mtls-error" state={mtlsSubmitState} error="mTLS operation failed. Retry the operation; certificate tests also require the proxy to trust the pending CA." />
              </section>
              {pandaConnection.lastTestedAt ? <p className="text-xs text-muted-foreground">Last tested {formatDate(pandaConnection.lastTestedAt)}{pandaConnection.lastTestErrorCode ? ` · ${pandaConnection.lastTestErrorCode}` : ''}</p> : null}
              {oneTimeReplyToken && pandaConnection.replyApiUrl ? (
                <div className="grid gap-3 rounded-xl border bg-muted/20 p-4">
                  <strong className="text-sm">Save this reply token now—it will not be shown again.</strong>
                  <Textarea readOnly className="font-mono text-xs" value={oneTimeReplyToken} aria-label="One-time Panda reply token" />
                  <Textarea readOnly className="min-h-32 font-mono text-xs" value={replyCliSnippet(pandaConnection.replyApiUrl, oneTimeReplyToken)} aria-label="Panda reply CLI setup" />
                  <Button variant="outline" type="button" onClick={() => void copyText(replyCliSnippet(pandaConnection.replyApiUrl!, oneTimeReplyToken), () => undefined, 'CLI setup copied')}>Copy CLI setup</Button>
                  <Textarea readOnly className="min-h-48 font-mono text-xs" value={replyCurlSnippet(pandaConnection.replyApiUrl, oneTimeReplyToken)} aria-label="Panda reply curl example" />
                  <Button variant="outline" type="button" onClick={() => void copyText(replyCurlSnippet(pandaConnection.replyApiUrl!, oneTimeReplyToken), () => undefined, 'curl example copied')}>Copy curl example</Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent className="pt-4" value="domains">
          <Card className="shadow-none" aria-labelledby="allowed-domains-title">
            <CardHeader className="space-y-2">
              <h3 id="allowed-domains-title" className="font-semibold leading-none tracking-tight">Allowed domains</h3>
              <CardDescription>Add each hostname where this widget may bootstrap. Ports are ignored for schemeful origins.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {state.domains.length === 0 ? (
                <Empty>
                  <EmptyTitle>No allowed domains yet</EmptyTitle>
                  <EmptyDescription>Add an allowed domain before installing this widget on a website.</EmptyDescription>
                  <Button variant="secondary" type="button" onClick={() => document.getElementById('widget-domain-input')?.focus()}>Focus domain field</Button>
                </Empty>
              ) : (
                <div className="overflow-hidden rounded-lg border" aria-label="Allowed widget domains">
                  {state.domains.map((domain, i) => (
                    <div className={`flex items-center justify-between gap-4 p-4 min-w-0 ${i < state.domains.length - 1 ? 'border-b' : ''}`} key={domain.id}>
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <strong className="block break-words">{domain.domain}</strong>
                          <Badge variant={domain.enabled ? 'secondary' : 'outline'}>{domain.enabled ? 'Enabled' : 'Disabled'}</Badge>
                        </span>
                        <small className="text-muted-foreground text-xs">Created {formatDate(domain.createdAt)}</small>
                      </span>
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button variant="outline" type="button" onClick={() => void handleToggleDomain(domain.id, !domain.enabled)} disabled={domainSubmitState === 'submitting'}>{domain.enabled ? 'Disable' : 'Enable'}</Button>
                        <Dialog open={domainPendingDeleteId === domain.id} onOpenChange={(open) => setDomainPendingDeleteId(open ? domain.id : null)}>
                          <DialogTrigger asChild>
                            <Button variant="outline" type="button" disabled={domainSubmitState === 'submitting'}>Delete</Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader>
                              <DialogTitle>Delete allowed domain?</DialogTitle>
                              <DialogDescription>Remove {domain.domain} from this widget’s allowed domains. The widget will no longer bootstrap on this hostname.</DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                              <DialogClose asChild><Button variant="outline" type="button" disabled={domainSubmitState === 'submitting'}>Cancel</Button></DialogClose>
                              <Button variant="destructive" type="button" onClick={() => void handleDeleteDomain(domain.id)} disabled={domainSubmitState === 'submitting'}>
                                {domainSubmitState === 'submitting' ? <><Spinner /> Delete domain</> : 'Delete domain'}
                              </Button>
                            </DialogFooter>
                          </DialogContent>
                        </Dialog>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <Separator />
              <form className="flex flex-wrap items-end gap-2" onSubmit={handleDomainSubmit} aria-busy={domainSubmitState === 'submitting'}>
                <div className="grid gap-2 min-w-0 flex-1 basis-56">
                  <Label htmlFor="widget-domain-input">Domain or origin</Label>
                  <Input id="widget-domain-input" placeholder="example.com or https://example.com" value={domainDraft} onChange={(event) => setDomainDraft(event.currentTarget.value)} disabled={domainSubmitState === 'submitting'} />
                </div>
                <Button type="submit" disabled={domainSubmitState === 'submitting' || !domainDraft.trim()}>Add domain</Button>
              </form>
              <FormStatus id="widget-domain-error" state={domainSubmitState} error="Domain could not be updated. Check the hostname and try again." />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent className="pt-4" value="install">
          <Card className="shadow-none" aria-labelledby="install-snippet-title">
            <CardHeader className="space-y-2">
              <h3 id="install-snippet-title" className="font-semibold leading-none tracking-tight">Copy loader snippet</h3>
              <CardDescription>The snippet appears after at least one allowed domain exists.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              {hasSnippet ? (
                <>
                  <Textarea className="min-h-32 font-mono text-xs" readOnly value={snippet} aria-label="Install snippet" />
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" type="button" onClick={() => handleCopySnippet(snippet)}>{copiedSnippet === snippet ? 'Copied' : 'Copy snippet'}</Button>
                  </div>
                </>
              ) : (
                <Alert>
                  <AlertCircle className="size-4" />
                  <AlertTitle>Snippet locked</AlertTitle>
                  <AlertDescription>Add an allowed domain to generate the install snippet.</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </section>
  );
}

function FormStatus({ error, id, state }: { error: string; id: string; state: SubmitState }) {
  if (state === 'submitting') {
    return <p className="min-h-5 text-sm text-muted-foreground" role="status">Working…</p>;
  }

  if (state === 'error') {
    return (
      <Alert id={id} variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>Error</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  return <p className="min-h-5" aria-hidden="true">&nbsp;</p>;
}

function MtlsCredentialCard({
  active = false,
  credential,
  title,
}: {
  active?: boolean;
  credential: PandaGatewayMtlsCredentialMetadata;
  title: string;
}) {
  const expiryState = mtlsExpiryState(credential.notAfter);
  return (
    <div className="grid gap-3 rounded-xl border bg-muted/20 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">{title}</strong>
        {active ? <Badge variant="secondary">mTLS active</Badge> : <Badge variant="outline">Not active</Badge>}
        {credential.lastTestStatus ? (
          <Badge variant={credential.lastTestStatus === 'success' ? 'secondary' : 'destructive'}>Test: {credential.lastTestStatus}</Badge>
        ) : null}
      </div>
      {expiryState ? (
        <Alert variant={expiryState === 'expired' ? 'destructive' : 'default'}>
          <AlertCircle className="size-4" />
          <AlertTitle>{expiryState === 'expired' ? 'Certificate expired' : 'Certificate expires within 30 days'}</AlertTitle>
          <AlertDescription>{expiryState === 'expired' ? 'Gateway delivery is blocked until you rotate or disable mTLS.' : 'Start a rotation now so the proxy can trust both CAs during the cutover.'}</AlertDescription>
        </Alert>
      ) : null}
      <dl className="grid gap-2 text-xs sm:grid-cols-2">
        <div><dt className="text-muted-foreground">Client fingerprint (SHA-256)</dt><dd className="break-all font-mono">{formatFingerprint(credential.clientFingerprintSha256)}</dd></div>
        <div><dt className="text-muted-foreground">CA fingerprint (SHA-256)</dt><dd className="break-all font-mono">{formatFingerprint(credential.caFingerprintSha256)}</dd></div>
        <div><dt className="text-muted-foreground">Valid until</dt><dd>{formatDate(credential.notAfter)}</dd></div>
        <div><dt className="text-muted-foreground">Last tested</dt><dd>{credential.lastTestedAt ? formatDate(credential.lastTestedAt) : 'Not tested'}{credential.lastTestErrorCode ? ` · ${credential.lastTestErrorCode}` : ''}</dd></div>
      </dl>
    </div>
  );
}

function ProxySetupGuide({
  gatewayBaseUrl,
  onCopy,
}: {
  gatewayBaseUrl: string | null;
  onCopy: (value: string, label: string) => void;
}) {
  const snippets = proxySnippets(gatewayBaseUrl);
  return (
    <div className="grid gap-3">
      <div>
        <strong className="text-sm">Install the public CA at your dedicated Gateway hostname</strong>
        <p className="text-xs text-muted-foreground">Keep its publicly trusted server certificate. Only the OAuth and event paths are forwarded through Tailscale.</p>
      </div>
      <Tabs defaultValue="caddy">
        <TabsList>
          <TabsTrigger value="caddy">Caddy</TabsTrigger>
          <TabsTrigger value="nginx">Nginx</TabsTrigger>
        </TabsList>
        <TabsContent className="grid gap-2 pt-3" value="caddy">
          <Textarea className="min-h-64 font-mono text-xs" readOnly value={snippets.caddy} aria-label="Caddy mTLS configuration" />
          <Button className="w-fit" variant="outline" type="button" onClick={() => onCopy(snippets.caddy, 'Caddy configuration')}>Copy Caddy config</Button>
        </TabsContent>
        <TabsContent className="grid gap-2 pt-3" value="nginx">
          <Textarea className="min-h-64 font-mono text-xs" readOnly value={snippets.nginx} aria-label="Nginx mTLS configuration" />
          <Button className="w-fit" variant="outline" type="button" onClick={() => onCopy(snippets.nginx, 'Nginx configuration')}>Copy Nginx config</Button>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function formFromSettings(settings: ConsoleWidgetSettings): WidgetSettingsForm {
  return { name: settings.widget.name, assistantDisplayName: settings.config.assistant.displayName, launcherLabel: settings.config.launcher.label, welcomeTitle: settings.config.welcome.title, welcomeSubtitle: settings.config.welcome.subtitle, colorMode: settings.config.theme.colorMode };
}

function emptyConnectionDraft(): PandaConnectionDraft {
  return { gatewayBaseUrl: '', eventType: '', clientId: '', clientSecret: '' };
}

function identityDraftFromProvider(provider: WidgetIdentityProvider): IdentityDraft {
  return {
    authPolicy: provider.authPolicy,
    issuer: provider.issuer ?? '',
  };
}

function connectionDraftFromConnection(connection: PandaWidgetConnection): PandaConnectionDraft {
  return {
    gatewayBaseUrl: connection.gatewayBaseUrl ?? '',
    eventType: connection.eventType ?? '',
    clientId: connection.clientId ?? '',
    clientSecret: '',
  };
}

function mtlsStatusLabel(status: PandaWidgetConnection['mtls']['status']): string {
  if (status === 'rotation_pending') return 'Rotation pending';
  if (status === 'active') return 'mTLS active';
  if (status === 'pending') return 'Setup pending';
  return 'Disabled';
}

function mtlsExpiryState(notAfter: string): 'expired' | 'expiring' | null {
  const remainingMs = new Date(notAfter).getTime() - Date.now();
  if (remainingMs <= 0) return 'expired';
  return remainingMs <= 30 * 24 * 60 * 60 * 1_000 ? 'expiring' : null;
}

function formatFingerprint(value: string): string {
  return value.toUpperCase().match(/.{1,2}/g)?.join(':') ?? value;
}

function originsDiffer(currentValue: string | null, draftValue: string): boolean {
  if (!currentValue || !draftValue.trim()) return false;
  try {
    return new URL(currentValue).origin !== new URL(draftValue).origin;
  } catch {
    return false;
  }
}

function proxySnippets(gatewayBaseUrl: string | null): { caddy: string; nginx: string } {
  let hostname = 'gateway.example.com';
  let pathPrefix = '';
  if (gatewayBaseUrl) {
    try {
      const parsed = new URL(gatewayBaseUrl);
      hostname = parsed.hostname;
      pathPrefix = parsed.pathname.replace(/\/$/, '');
    } catch {
      // The server validates the saved URL; placeholders keep this guide usable while editing.
    }
  }
  const tokenPath = `${pathPrefix}/oauth/token` || '/oauth/token';
  const eventPath = `${pathPrefix}/v1/events` || '/v1/events';
  const caPath = '/etc/panda-chat-widget/client-ca.pem';
  const upstream = 'https://panda-gateway.your-tailnet.ts.net';
  return {
    caddy: `${hostname} {
  tls {
    client_auth {
      mode require_and_verify
      trust_pool file ${caPath}
    }
  }

  @panda path ${tokenPath} ${eventPath}
  handle @panda {
    reverse_proxy ${upstream}
  }
  respond 404
}`,
    nginx: `server {
  listen 443 ssl;
  server_name ${hostname};

  ssl_certificate /etc/letsencrypt/live/${hostname}/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/${hostname}/privkey.pem;
  ssl_client_certificate ${caPath};
  ssl_verify_client on;

  proxy_ssl_server_name on;
  proxy_ssl_name panda-gateway.your-tailnet.ts.net;
  proxy_ssl_verify on;
  proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;

  location = ${tokenPath} {
    proxy_pass ${upstream};
  }
  location = ${eventPath} {
    proxy_pass ${upstream};
  }
  location / { return 404; }
}`,
  };
}

function replyCliSnippet(replyApiUrl: string, replyToken: string): string {
  return `export PANDA_REPLY_API_URL='${replyApiUrl}'\nexport PANDA_REPLY_API_TOKEN='${replyToken}'\npanda-widget reply --dispatch dispatch.json --text \"Your reply\"`;
}

function replyCurlSnippet(replyApiUrl: string, replyToken: string): string {
  const payload = JSON.stringify({
    version: 1,
    kind: 'panda-chat-widget.reply',
    correlationIds: {
      intentId: '<intentId>',
      widgetId: '<widgetId>',
      conversationId: '<conversationId>',
      visitorSessionId: '<visitorSessionId>',
      visitorMessageId: '<visitorMessageId>',
      clientMessageId: '<clientMessageId>',
    },
    reply: { text: 'Your reply' },
  });
  return `curl --fail-with-body --retry 3 '${replyApiUrl}' \\\n+  -H 'Authorization: Bearer ${replyToken}' \\\n+  -H 'Content-Type: application/json' \\\n+  --data '${payload}'`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
