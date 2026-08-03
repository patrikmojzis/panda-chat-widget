import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { buildApp } from './app.ts';
import { hashSessionToken } from './auth-session.ts';
import type { DatabaseClient } from './db.ts';
import { createPandaConnectionCrypto } from './panda-connection-crypto.ts';

const NOW = new Date('2026-01-01T00:00:00.000Z');
const EXPIRES_AT = new Date('2030-02-01T00:00:00.000Z');
const TOKEN_A = 'A'.repeat(43);
const TOKEN_B = 'B'.repeat(43);
const USER_A = '10000000-0000-4000-8000-000000000001';
const USER_B = '10000000-0000-4000-8000-000000000002';
const WORKSPACE_A = '20000000-0000-4000-8000-000000000001';
const WORKSPACE_B = '20000000-0000-4000-8000-000000000002';
const SITE_A = '30000000-0000-4000-8000-000000000001';
const SITE_A2 = '30000000-0000-4000-8000-000000000003';
const SITE_B = '30000000-0000-4000-8000-000000000002';
const WIDGET_A = '40000000-0000-4000-8000-000000000001';
const WIDGET_A2 = '40000000-0000-4000-8000-000000000003';
const WIDGET_B = '40000000-0000-4000-8000-000000000002';
const DOMAIN_A = '50000000-0000-4000-8000-000000000001';
const DOMAIN_A2 = '50000000-0000-4000-8000-000000000003';
const DOMAIN_B = '50000000-0000-4000-8000-000000000002';
const CONVERSATION_A = '60000000-0000-4000-8000-000000000001';
const CONVERSATION_A_OTHER = '60000000-0000-4000-8000-000000000011';
const CONVERSATION_A2 = '60000000-0000-4000-8000-000000000003';
const CONVERSATION_B = '60000000-0000-4000-8000-000000000002';

const consoleWidgetSettingsSource = await readFile(new URL('./console-widget-settings.ts', import.meta.url), 'utf8');

type StoredUser = {
  id: string;
  email: string;
  password_hash: string;
  created_at: Date | string;
  updated_at: Date | string;
};

type StoredWorkspace = {
  id: string;
  owner_user_id: string;
  name: string;
  created_at: Date | string;
  updated_at: Date | string;
};

type StoredAuthSession = {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: Date | string;
  last_seen_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
};

type StoredSite = {
  id: string;
  workspace_id: string | null;
  name: string;
  enabled: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

type StoredWidget = {
  id: string;
  site_id: string;
  public_key: string;
  panda_route_handle: string | null;
  name: string;
  assistant_display_name: string;
  launcher_label: string;
  launcher_icon: string;
  welcome_title: string;
  welcome_subtitle: string;
  theme_color_mode: string;
  theme_accent: string;
  theme_radius: string;
  enabled: boolean;
  created_at: Date | string;
  updated_at: Date | string;
};

type StoredDomain = {
  id: string;
  widget_id: string;
  domain: string;
  enabled: boolean;
  created_at: Date | string;
};

type StoredConversation = {
  id: string;
  widget_id: string;
  visitor_session_id: string | null;
  status: string;
  created_at: Date | string;
  updated_at: Date | string;
  closed_at: Date | string | null;
};

type StoredMessage = {
  id: string;
  conversation_id: string;
  seq: number;
  sender: string;
  client_message_id: string | null;
  body: string;
  created_at: Date | string;
};

type StoredPandaDeliveryIntent = {
  id: string;
  widget_id: string;
  conversation_id: string;
  visitor_message_id: string;
  client_message_id: string;
  route_handle_snapshot: string;
  status: string;
  claimed_at: Date | string | null;
  created_at: Date | string;
};

type WhereClause = {
  column: string;
  operator: string;
  value: unknown;
};

type OrderClause = {
  column: string;
  direction: string;
};

type AggregateFilter = {
  column: string;
  operator: string;
  value: unknown;
};

type JoinRefClause = {
  left: string;
  operator: string;
  right: string;
};

type AggregateCountMode = 'string' | 'number' | 'bigint';

type AggregateRowValue = string | number | bigint | Date | null;

type AggregateSelection = {
  functionName: 'count' | 'max';
  targetColumn: string;
  alias: string;
  filters: AggregateFilter[];
};

type SelectLog = {
  table: string;
  joins: string[];
  joinRefs: JoinRefClause[];
  wheres: WhereClause[];
  orders: OrderClause[];
  aggregateSelections: AggregateSelection[];
  mode: 'execute' | 'executeTakeFirst';
};

type UpdateLog = {
  table: string;
  updates: Record<string, unknown>;
  wheres: WhereClause[];
};

type InsertLog = {
  table: string;
  values: Record<string, unknown>;
};

type DeleteLog = {
  table: string;
  wheres: WhereClause[];
};

type FakeConsoleWidgetSettingsDatabase = {
  database: DatabaseClient;
  users: StoredUser[];
  workspaces: StoredWorkspace[];
  authSessions: StoredAuthSession[];
  sites: StoredSite[];
  widgets: StoredWidget[];
  domains: StoredDomain[];
  conversations: StoredConversation[];
  messages: StoredMessage[];
  deliveryIntents: StoredPandaDeliveryIntent[];
  aggregateCountMode: AggregateCountMode;
  selects: SelectLog[];
  updates: UpdateLog[];
  inserts: InsertLog[];
  deletes: DeleteLog[];
};

function createFakeConsoleWidgetSettingsDatabase(): FakeConsoleWidgetSettingsDatabase {
  const fake: FakeConsoleWidgetSettingsDatabase = {
    database: {} as DatabaseClient,
    users: [
      {
        id: USER_A,
        email: 'owner-a@example.test',
        password_hash: 'hash-a',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: USER_B,
        email: 'owner-b@example.test',
        password_hash: 'hash-b',
        created_at: NOW,
        updated_at: NOW,
      },
    ],
    workspaces: [
      {
        id: WORKSPACE_A,
        owner_user_id: USER_A,
        name: 'Workspace A',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: WORKSPACE_B,
        owner_user_id: USER_B,
        name: 'Workspace B',
        created_at: NOW,
        updated_at: NOW,
      },
    ],
    authSessions: [
      {
        id: 'session-a',
        user_id: USER_A,
        token_hash: hashSessionToken(TOKEN_A),
        created_at: NOW,
        last_seen_at: NOW,
        expires_at: EXPIRES_AT,
        revoked_at: null,
      },
      {
        id: 'session-b',
        user_id: USER_B,
        token_hash: hashSessionToken(TOKEN_B),
        created_at: NOW,
        last_seen_at: NOW,
        expires_at: EXPIRES_AT,
        revoked_at: null,
      },
    ],
    sites: [
      siteRow(SITE_A, WORKSPACE_A, 'Alpha Site'),
      siteRow(SITE_A2, WORKSPACE_A, 'Alpha Other Site'),
      siteRow(SITE_B, WORKSPACE_B, 'Beta Site'),
    ],
    widgets: [
      widgetRow(WIDGET_A, SITE_A, 'alpha-widget', 'Alpha Widget'),
      widgetRow(WIDGET_A2, SITE_A2, 'alpha-widget-2', 'Alpha Widget 2'),
      widgetRow(WIDGET_B, SITE_B, 'beta-widget', 'Beta Widget'),
    ],
    domains: [
      domainRow(DOMAIN_A, WIDGET_A, 'alpha.example'),
      domainRow(DOMAIN_A2, WIDGET_A2, 'alpha2.example'),
      domainRow(DOMAIN_B, WIDGET_B, 'beta.example'),
    ],
    conversations: [
      conversationRow(CONVERSATION_A, WIDGET_A),
      conversationRow(CONVERSATION_A_OTHER, WIDGET_A),
      conversationRow(CONVERSATION_A2, WIDGET_A2),
      conversationRow(CONVERSATION_B, WIDGET_B),
    ],
    messages: [],
    deliveryIntents: [],
    aggregateCountMode: 'string',
    selects: [],
    updates: [],
    inserts: [],
    deletes: [],
  };

  fake.database = {
    selectFrom: (table: string) => createSelectQuery(fake, table),
    updateTable: (table: string) => createUpdateQuery(fake, table),
    insertInto: (table: string) => createInsertQuery(fake, table),
    deleteFrom: (table: string) => createDeleteQuery(fake, table),
  } as unknown as DatabaseClient;

  return fake;
}

function siteRow(id: string, workspaceId: string, name: string): StoredSite {
  return {
    id,
    workspace_id: workspaceId,
    name,
    enabled: true,
    created_at: NOW,
    updated_at: NOW,
  };
}

function widgetRow(id: string, siteId: string, publicKey: string, name: string): StoredWidget {
  return {
    id,
    site_id: siteId,
    public_key: publicKey,
    panda_route_handle: null,
    name,
    assistant_display_name: 'Support',
    launcher_label: 'Chat',
    launcher_icon: 'message',
    welcome_title: 'Hi there',
    welcome_subtitle: 'Send us a message and we will reply as soon as we can.',
    theme_color_mode: 'system',
    theme_accent: 'blue',
    theme_radius: 'md',
    enabled: true,
    created_at: NOW,
    updated_at: NOW,
  };
}

function domainRow(id: string, widgetId: string, domain: string): StoredDomain {
  return {
    id,
    widget_id: widgetId,
    domain,
    enabled: true,
    created_at: NOW,
  };
}

function conversationRow(id: string, widgetId: string): StoredConversation {
  return {
    id,
    widget_id: widgetId,
    visitor_session_id: null,
    status: 'open',
    created_at: NOW,
    updated_at: NOW,
    closed_at: null,
  };
}

function messageRow(
  id: string,
  conversationId: string,
  seq: number,
  sender: string,
  clientMessageId: string | null,
  createdAt: Date | string,
): StoredMessage {
  return {
    id,
    conversation_id: conversationId,
    seq,
    sender,
    client_message_id: clientMessageId,
    body: 'Local fake reply diagnostic test row',
    created_at: createdAt,
  };
}

function deliveryIntentRow(
  id: string,
  widgetId: string,
  status: string,
  createdAt: Date | string,
  claimedAt: Date | string | null = null,
  conversationId: string = defaultConversationIdForWidget(widgetId),
): StoredPandaDeliveryIntent {
  return {
    id,
    widget_id: widgetId,
    conversation_id: conversationId,
    visitor_message_id: `visitor-message-${id}`,
    client_message_id: `client-message-${id}`,
    route_handle_snapshot: `panda:local/${widgetId}`,
    status,
    claimed_at: claimedAt,
    created_at: createdAt,
  };
}

function localReplyCandidateSummary(intent: StoredPandaDeliveryIntent) {
  return {
    id: intent.id,
    status: intent.status,
    conversationId: intent.conversation_id,
    visitorMessageId: intent.visitor_message_id,
    clientMessageId: intent.client_message_id,
    createdAt: isoString(intent.created_at),
    claimedAt: intent.claimed_at ? isoString(intent.claimed_at) : null,
  };
}

function isoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function defaultConversationIdForWidget(widgetId: string): string {
  if (widgetId === WIDGET_A) {
    return CONVERSATION_A;
  }

  if (widgetId === WIDGET_A2) {
    return CONVERSATION_A2;
  }

  if (widgetId === WIDGET_B) {
    return CONVERSATION_B;
  }

  return CONVERSATION_A;
}

function createConsoleApp(fake: FakeConsoleWidgetSettingsDatabase) {
  return buildApp({
    database: fake.database,
    auth: {
      now: () => NOW,
    },
  });
}

function createPandaConnectionConsoleApp(fake: FakeConsoleWidgetSettingsDatabase) {
  return buildApp({
    database: fake.database,
    auth: { now: () => NOW },
    pandaGateway: {
      crypto: createPandaConnectionCrypto(Buffer.alloc(32, 9)),
      publicAppOrigin: 'https://chat.example.com',
      gatewayClient: {
        acquireAccessToken: async () => ({ accessToken: 'unused', expiresIn: 300 }),
        sendEvent: async () => ({ eventId: 'unused', replayed: false }),
      },
    },
  });
}

function createSelectQuery(fake: FakeConsoleWidgetSettingsDatabase, table: string) {
  const joins: string[] = [];
  const joinRefs: JoinRefClause[] = [];
  const wheres: WhereClause[] = [];
  const orders: OrderClause[] = [];
  const aggregateSelections: AggregateSelection[] = [];
  let limitCount: number | undefined;

  const query = {
    innerJoin: (joinedTable: string, first?: unknown, operator?: unknown, third?: unknown) => {
      joins.push(joinedTable);

      if (typeof first === 'function') {
        first(createJoinBuilder(joinRefs));
      } else if (typeof first === 'string' && typeof operator === 'string' && typeof third === 'string') {
        joinRefs.push({ left: first, operator, right: third });
      }

      return query;
    },
    select: (selection?: unknown) => {
      if (typeof selection === 'function') {
        selection(createAggregateExpressionBuilder(aggregateSelections));
      }

      return query;
    },
    where: (column: string | ((builder: unknown) => unknown), operator?: string, value?: unknown) => {
      if (typeof column === 'function') {
        const expression = column(createWhereExpressionBuilder());

        if (isWhereExpression(expression)) {
          wheres.push({ column: expression.column, operator: expression.operator, value: expression.value });
        }

        return query;
      }

      if (typeof operator !== 'string') {
        throw new Error(`Unsupported where without operator for ${column}`);
      }

      wheres.push({ column, operator, value });
      return query;
    },
    orderBy: (column: string, direction: string) => {
      orders.push({ column, direction });
      return query;
    },
    limit: (count: number) => {
      limitCount = count;
      return query;
    },
    execute: async () => {
      fake.selects.push(cloneSelectLog(table, joins, joinRefs, wheres, orders, aggregateSelections, 'execute'));
      return selectRows(fake, table, joins, joinRefs, wheres, orders, aggregateSelections, limitCount);
    },
    executeTakeFirst: async () => {
      fake.selects.push(cloneSelectLog(table, joins, joinRefs, wheres, orders, aggregateSelections, 'executeTakeFirst'));
      return selectRows(fake, table, joins, joinRefs, wheres, orders, aggregateSelections, limitCount)[0];
    },
  };

  return query;
}


function createAggregateExpressionBuilder(aggregateSelections: AggregateSelection[]) {
  return {
    fn: {
      count: (targetColumn: string) => createAggregateBuilder(aggregateSelections, 'count', targetColumn),
      max: (targetColumn: string) => createAggregateBuilder(aggregateSelections, 'max', targetColumn),
    },
  };
}

type FakeWhereExpression = {
  column: string;
  operator: string;
  value: unknown;
};

type FakeExistsExpression = {
  kind: 'exists_local_panda_reply';
};

const LOCAL_REPLY_NOT_EXISTS_WHERE = '__local_reply_not_exists__';

function createWhereExpressionBuilder() {
  return {
    not: (expression: unknown): FakeWhereExpression | unknown => isExistsExpression(expression)
      ? { column: LOCAL_REPLY_NOT_EXISTS_WHERE, operator: '=', value: true }
      : expression,
    exists: () => ({ kind: 'exists_local_panda_reply' }),
    selectFrom: () => createSubqueryBuilder(),
  };
}

function createSubqueryBuilder() {
  const query = {
    select: () => query,
    where: () => query,
    whereRef: () => query,
  };

  return query;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isExistsExpression(value: unknown): value is FakeExistsExpression {
  return isRecord(value) && value.kind === 'exists_local_panda_reply';
}

function isWhereExpression(value: unknown): value is FakeWhereExpression {
  return isRecord(value) && typeof value.column === 'string' && typeof value.operator === 'string';
}

function createJoinBuilder(joinRefs: JoinRefClause[]) {
  const builder = {
    onRef: (left: string, operator: string, right: string) => {
      joinRefs.push({ left, operator, right });
      return builder;
    },
  };

  return builder;
}

function createAggregateBuilder(
  aggregateSelections: AggregateSelection[],
  functionName: AggregateSelection['functionName'],
  targetColumn: string,
) {
  const filters: AggregateFilter[] = [];
  const builder = {
    filterWhere: (column: string, operator: string, value: unknown) => {
      filters.push({ column, operator, value });
      return builder;
    },
    as: (alias: string) => {
      aggregateSelections.push({ functionName, targetColumn, alias, filters: filters.map((filter) => ({ ...filter })) });
      return builder;
    },
  };

  return builder;
}

function createUpdateQuery(fake: FakeConsoleWidgetSettingsDatabase, table: string) {
  let updates: Record<string, unknown> = {};
  const wheres: WhereClause[] = [];

  const query = {
    set: (values: Record<string, unknown>) => {
      updates = { ...values };
      return query;
    },
    where: (column: string, operator: string, value: unknown) => {
      wheres.push({ column, operator, value });
      return query;
    },
    returning: () => query,
    execute: async () => {
      fake.updates.push({ table, updates: { ...updates }, wheres: wheres.map((where) => ({ ...where })) });

      if (table === 'auth_sessions') {
        for (const session of fake.authSessions) {
          if (matchesWhereClauses(session, wheres)) {
            Object.assign(session, updates);
          }
        }

        return;
      }

      if (table === 'widgets') {
        for (const widget of fake.widgets) {
          if (matchesWhereClauses(widget, wheres)) {
            Object.assign(widget, updates);
          }
        }

        return;
      }

      throw new Error(`Unexpected update table: ${table}`);
    },
    executeTakeFirst: async () => {
      fake.updates.push({ table, updates: { ...updates }, wheres: wheres.map((where) => ({ ...where })) });

      if (table !== 'allowed_domains') {
        throw new Error(`Unexpected returning update table: ${table}`);
      }

      const domain = fake.domains.find((candidate) => matchesWhereClauses(candidate, wheres));
      if (!domain) return undefined;
      Object.assign(domain, updates);
      return domain;
    },
  };

  return query;
}

function createInsertQuery(fake: FakeConsoleWidgetSettingsDatabase, table: string) {
  let pendingValues: Record<string, unknown> | undefined;

  const query = {
    values: (values: Record<string, unknown>) => {
      pendingValues = { ...values };
      return query;
    },
    onConflict: (handler: (builder: unknown) => unknown) => {
      handler({ columns: () => ({ doUpdateSet: () => undefined }) });
      return query;
    },
    returning: () => query,
    executeTakeFirstOrThrow: async () => {
      if (table !== 'allowed_domains' || !pendingValues) {
        throw new Error(`Unexpected insert table: ${table}`);
      }

      fake.inserts.push({ table, values: { ...pendingValues } });
      const widgetId = String(pendingValues.widget_id);
      const domain = String(pendingValues.domain);
      let row = fake.domains.find((candidate) => candidate.widget_id === widgetId && candidate.domain === domain);

      if (row) {
        row.enabled = true;
      } else {
        row = {
          id: generatedDomainUuid(fake.domains.length + 1),
          widget_id: widgetId,
          domain,
          enabled: true,
          created_at: dateValue(pendingValues.created_at),
        };
        fake.domains.push(row);
      }

      return row;
    },
  };

  return query;
}

function createDeleteQuery(fake: FakeConsoleWidgetSettingsDatabase, table: string) {
  const wheres: WhereClause[] = [];

  const query = {
    where: (column: string, operator: string, value: unknown) => {
      wheres.push({ column, operator, value });
      return query;
    },
    returning: () => query,
    executeTakeFirst: async () => {
      if (table !== 'allowed_domains') {
        throw new Error(`Unexpected delete table: ${table}`);
      }

      fake.deletes.push({ table, wheres: wheres.map((where) => ({ ...where })) });
      const index = fake.domains.findIndex((domain) => matchesWhereClauses(domain, wheres));

      if (index < 0) {
        return undefined;
      }

      const [deleted] = fake.domains.splice(index, 1);

      return deleted ? { id: deleted.id } : undefined;
    },
  };

  return query;
}

function selectRows(
  fake: FakeConsoleWidgetSettingsDatabase,
  table: string,
  joins: string[],
  joinRefs: JoinRefClause[],
  wheres: WhereClause[],
  orders: OrderClause[],
  aggregateSelections: AggregateSelection[],
  limitCount: number | undefined,
): unknown[] {
  let rows: unknown[];

  if (table === 'auth_sessions') {
    const authRow = selectAuthSessionRow(fake, wheres);
    rows = authRow ? [authRow] : [];
  } else if (table === 'widgets') {
    rows = selectOwnedWidgets(fake, wheres);
  } else if (table === 'allowed_domains') {
    rows = sortRows(fake.domains.filter((domain) => matchesWhereClauses(domain, wheres)), orders);
  } else if (table === 'panda_delivery_intents' && aggregateSelections.length > 0 && joins.includes('messages')) {
    rows = [selectAppliedLocalReplyStatusRow(fake, wheres, joinRefs, aggregateSelections)];
  } else if (table === 'panda_delivery_intents' && aggregateSelections.length > 0) {
    rows = [selectLocalDeliveryStatusRow(fake, wheres, aggregateSelections)];
  } else if (table === 'panda_delivery_intents' && joins.includes('conversations')) {
    rows = selectNextLocalReplyCandidateRows(fake, wheres, joinRefs, orders);
  } else {
    throw new Error(`Unexpected select table: ${table}`);
  }

  return typeof limitCount === 'number' ? rows.slice(0, limitCount) : rows;
}

function selectOwnedWidgets(fake: FakeConsoleWidgetSettingsDatabase, wheres: WhereClause[]): StoredWidget[] {
  return fake.widgets.filter((widget) => {
    const site = fake.sites.find((candidate) => candidate.id === widget.site_id);

    if (!site) {
      return false;
    }

    return wheres.every((where) => {
      if (where.column === 'sites.id') {
        return site.id === where.value;
      }

      if (where.column === 'sites.workspace_id') {
        return site.workspace_id === where.value;
      }

      if (where.column === 'widgets.site_id') {
        return widget.site_id === where.value;
      }

      if (where.column === 'widgets.id') {
        return widget.id === where.value;
      }

      return matchesWhereClause(widget, where);
    });
  });
}

function selectLocalDeliveryStatusRow(
  fake: FakeConsoleWidgetSettingsDatabase,
  wheres: WhereClause[],
  aggregateSelections: AggregateSelection[],
): Record<string, AggregateRowValue> {
  const intents = fake.deliveryIntents.filter((intent) => matchesWhereClauses(intent, wheres));
  const row: Record<string, AggregateRowValue> = {};

  for (const selection of aggregateSelections) {
    const filteredIntents = intents.filter((intent) => matchesWhereClauses(intent, selection.filters));

    if (selection.functionName === 'count') {
      row[selection.alias] = aggregateCountValue(fake, filteredIntents.length);
      continue;
    }

    const values = filteredIntents
      .map((intent) => intent[unqualifiedColumn(selection.targetColumn) as keyof StoredPandaDeliveryIntent])
      .filter((value): value is Date | string => value instanceof Date || typeof value === 'string');
    row[selection.alias] = maxDateValue(values);
  }

  return row;
}

function selectAppliedLocalReplyStatusRow(
  fake: FakeConsoleWidgetSettingsDatabase,
  wheres: WhereClause[],
  joinRefs: JoinRefClause[],
  aggregateSelections: AggregateSelection[],
): Record<string, AggregateRowValue> {
  const widgetId = whereValue(wheres, 'panda_delivery_intents.widget_id');
  const senderFilter = whereValue(wheres, 'messages.sender');
  const requiresConversationIntentJoin = hasJoinRef(joinRefs, 'conversations.id', 'panda_delivery_intents.conversation_id');
  const requiresConversationWidgetJoin = hasJoinRef(joinRefs, 'conversations.widget_id', 'panda_delivery_intents.widget_id');
  const requiresMessageIntentConversationJoin = hasJoinRef(
    joinRefs,
    'messages.conversation_id',
    'panda_delivery_intents.conversation_id',
  );
  const requiresClientMessageIdMatch = wheres.some((where) => where.column === 'messages.client_message_id' && where.operator === '=');
  const matchedMessages: StoredMessage[] = [];

  for (const intent of fake.deliveryIntents) {
    if (typeof widgetId === 'string' && intent.widget_id !== widgetId) {
      continue;
    }

    const conversations = requiresConversationIntentJoin
      ? fake.conversations.filter((conversation) => conversation.id === intent.conversation_id)
      : fake.conversations;

    if (
      conversations.length === 0 ||
      (requiresConversationWidgetJoin && !conversations.some((conversation) => conversation.widget_id === intent.widget_id))
    ) {
      continue;
    }

    const messages = requiresMessageIntentConversationJoin
      ? fake.messages.filter((message) => message.conversation_id === intent.conversation_id)
      : fake.messages;

    for (const message of messages) {
      if (typeof senderFilter === 'string' && message.sender !== senderFilter) {
        continue;
      }

      if (requiresClientMessageIdMatch && message.client_message_id !== `local-panda-reply-v1:${intent.id}`) {
        continue;
      }

      matchedMessages.push(message);
    }
  }

  const row: Record<string, AggregateRowValue> = {};

  for (const selection of aggregateSelections) {
    if (selection.functionName === 'count') {
      row[selection.alias] = aggregateCountValue(fake, matchedMessages.length);
      continue;
    }

    const values = matchedMessages
      .map((message) => message[unqualifiedColumn(selection.targetColumn) as keyof StoredMessage])
      .filter((value): value is Date | string => value instanceof Date || typeof value === 'string');
    row[selection.alias] = maxDateValue(values);
  }

  return row;
}

function selectNextLocalReplyCandidateRows(
  fake: FakeConsoleWidgetSettingsDatabase,
  wheres: WhereClause[],
  joinRefs: JoinRefClause[],
  orders: OrderClause[],
): StoredPandaDeliveryIntent[] {
  const widgetId = whereValue(wheres, 'panda_delivery_intents.widget_id');
  const status = whereValue(wheres, 'panda_delivery_intents.status');
  const requiresClaimedAt = wheres.some((where) =>
    where.column === 'panda_delivery_intents.claimed_at' && where.operator === 'is not' && where.value === null,
  );
  const excludesAppliedReply = wheres.some((where) =>
    where.column === LOCAL_REPLY_NOT_EXISTS_WHERE && where.operator === '=' && where.value === true,
  );
  const requiresConversationIntentJoin = hasJoinRef(joinRefs, 'conversations.id', 'panda_delivery_intents.conversation_id');
  const requiresConversationWidgetJoin = hasJoinRef(joinRefs, 'conversations.widget_id', 'panda_delivery_intents.widget_id');

  return sortRows(
    fake.deliveryIntents.filter((intent) => {
      if (typeof widgetId === 'string' && intent.widget_id !== widgetId) {
        return false;
      }

      if (typeof status === 'string' && intent.status !== status) {
        return false;
      }

      if (requiresClaimedAt && intent.claimed_at === null) {
        return false;
      }

      const conversations = requiresConversationIntentJoin
        ? fake.conversations.filter((conversation) => conversation.id === intent.conversation_id)
        : fake.conversations;

      if (
        conversations.length === 0 ||
        (requiresConversationWidgetJoin && !conversations.some((conversation) => conversation.widget_id === intent.widget_id))
      ) {
        return false;
      }

      if (
        excludesAppliedReply &&
        fake.messages.some((message) =>
          message.conversation_id === intent.conversation_id &&
          message.sender === 'agent' &&
          message.client_message_id === `local-panda-reply-v1:${intent.id}`,
        )
      ) {
        return false;
      }

      return true;
    }),
    orders,
  );
}

function selectAuthSessionRow(fake: FakeConsoleWidgetSettingsDatabase, wheres: WhereClause[]): unknown | undefined {
  const tokenHash = whereValue(wheres, 'auth_sessions.token_hash');
  const now = whereValue(wheres, 'auth_sessions.expires_at');
  const session = fake.authSessions.find((candidate) => {
    if (typeof tokenHash === 'string' && candidate.token_hash !== tokenHash) {
      return false;
    }

    if (candidate.revoked_at !== null) {
      return false;
    }

    if (now instanceof Date && !(new Date(candidate.expires_at) > now)) {
      return false;
    }

    return true;
  });
  const user = session ? fake.users.find((candidate) => candidate.id === session.user_id) : undefined;
  const workspace = user
    ? fake.workspaces.find((candidate) => candidate.owner_user_id === user.id)
    : undefined;

  if (!session || !user || !workspace) {
    return undefined;
  }

  return {
    sessionId: session.id,
    userId: user.id,
    email: user.email,
    workspaceId: workspace.id,
    workspaceName: workspace.name,
  };
}

function cloneSelectLog(
  table: string,
  joins: string[],
  joinRefs: JoinRefClause[],
  wheres: WhereClause[],
  orders: OrderClause[],
  aggregateSelections: AggregateSelection[],
  mode: SelectLog['mode'],
): SelectLog {
  return {
    table,
    joins: [...joins],
    joinRefs: joinRefs.map((joinRef) => ({ ...joinRef })),
    wheres: wheres.map((where) => ({ ...where })),
    orders: orders.map((order) => ({ ...order })),
    aggregateSelections: aggregateSelections.map((selection) => ({
      ...selection,
      filters: selection.filters.map((filter) => ({ ...filter })),
    })),
    mode,
  };
}

function matchesWhereClauses(row: Record<string, unknown>, wheres: WhereClause[]): boolean {
  return wheres.every((where) => matchesWhereClause(row, where));
}

function matchesWhereClause(row: Record<string, unknown>, where: WhereClause): boolean {
  const value = row[unqualifiedColumn(where.column)];

  if (where.operator === '=') {
    return value === where.value;
  }

  if (where.operator === 'is') {
    return value === where.value;
  }

  if (where.operator === '>' && where.value instanceof Date) {
    return new Date(String(value)) > where.value;
  }

  throw new Error(`Unsupported where operator ${where.operator}`);
}

function sortRows<T extends Record<string, unknown>>(rows: T[], orders: OrderClause[]): T[] {
  return [...rows].sort((left, right) => {
    for (const order of orders) {
      const column = unqualifiedColumn(order.column);
      const leftValue = comparableValue(left[column]);
      const rightValue = comparableValue(right[column]);

      if (leftValue < rightValue) {
        return order.direction === 'desc' ? 1 : -1;
      }

      if (leftValue > rightValue) {
        return order.direction === 'desc' ? -1 : 1;
      }
    }

    return 0;
  });
}

function aggregateCountValue(fake: FakeConsoleWidgetSettingsDatabase, count: number): string | number | bigint {
  if (fake.aggregateCountMode === 'bigint') {
    return BigInt(count);
  }

  if (fake.aggregateCountMode === 'number') {
    return count;
  }

  return String(count);
}

function maxDateValue(values: Array<Date | string>): Date | string | null {
  let maxValue: Date | string | null = null;

  for (const value of values) {
    if (maxValue === null || comparableValue(value) > comparableValue(maxValue)) {
      maxValue = value;
    }
  }

  return maxValue;
}

function comparableValue(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function whereValue(wheres: WhereClause[], column: string): unknown {
  return wheres.find((where) => where.column === column)?.value;
}

function unqualifiedColumn(column: string): string {
  return column.includes('.') ? column.slice(column.lastIndexOf('.') + 1) : column;
}

function dateValue(value: unknown): Date | string {
  return value instanceof Date || typeof value === 'string' ? value : NOW;
}

function generatedDomainUuid(index: number): string {
  return `50000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function sessionCookie(token: string): string {
  return `pcw_session=${token}`;
}

function csrfHeaders(token: string): Record<string, string> {
  return {
    cookie: sessionCookie(token),
    'x-panda-csrf': '1',
  };
}

function widgetUpdateLogs(fake: FakeConsoleWidgetSettingsDatabase): UpdateLog[] {
  return fake.updates.filter((update) => update.table === 'widgets');
}

function assertNoWidgetDomainWrites(fake: FakeConsoleWidgetSettingsDatabase): void {
  assert.equal(widgetUpdateLogs(fake).length, 0);
  assert.equal(fake.inserts.length, 0);
  assert.equal(fake.deletes.length, 0);
}

function hasWhere(log: SelectLog, column: string, value: unknown): boolean {
  return log.wheres.some((where) => where.column === column && where.operator === '=' && where.value === value);
}

function hasJoinRef(logOrJoinRefs: SelectLog | JoinRefClause[], left: string, right: string): boolean {
  const joinRefs = Array.isArray(logOrJoinRefs) ? logOrJoinRefs : logOrJoinRefs.joinRefs;

  return joinRefs.some((joinRef) =>
    joinRef.operator === '=' &&
    ((joinRef.left === left && joinRef.right === right) || (joinRef.left === right && joinRef.right === left)),
  );
}

function assertLocalDeliveryQuery(fake: FakeConsoleWidgetSettingsDatabase, widgetId: string): void {
  const log = fake.selects.find((select) => select.table === 'panda_delivery_intents' && hasWhere(select, 'widget_id', widgetId));

  assert.ok(log, `expected local delivery status query for widget ${widgetId}`);
  assert.deepEqual(log.wheres, [{ column: 'widget_id', operator: '=', value: widgetId }]);
  assert.deepEqual(log.aggregateSelections, [
    {
      functionName: 'count',
      targetColumn: 'id',
      alias: 'queued_intent_count',
      filters: [{ column: 'status', operator: '=', value: 'queued' }],
    },
    {
      functionName: 'max',
      targetColumn: 'created_at',
      alias: 'last_queued_at',
      filters: [{ column: 'status', operator: '=', value: 'queued' }],
    },
    {
      functionName: 'count',
      targetColumn: 'id',
      alias: 'claimed_intent_count',
      filters: [{ column: 'status', operator: '=', value: 'claimed' }],
    },
    {
      functionName: 'max',
      targetColumn: 'claimed_at',
      alias: 'last_claimed_at',
      filters: [{ column: 'status', operator: '=', value: 'claimed' }],
    },
  ]);
}

function assertAppliedLocalReplyQuery(fake: FakeConsoleWidgetSettingsDatabase, widgetId: string): void {
  const log = fake.selects.find((select) =>
    select.table === 'panda_delivery_intents' &&
    select.joins.includes('conversations') &&
    select.joins.includes('messages') &&
    hasWhere(select, 'panda_delivery_intents.widget_id', widgetId),
  );

  assert.ok(log, `expected applied local fake reply query for widget ${widgetId}`);
  assert.equal(hasWhere(log, 'panda_delivery_intents.widget_id', widgetId), true);
  assert.equal(hasWhere(log, 'messages.sender', 'agent'), true);
  assert.equal(
    log.wheres.some((where) => where.column === 'messages.client_message_id' && where.operator === '='),
    true,
  );
  assert.equal(hasJoinRef(log, 'conversations.id', 'panda_delivery_intents.conversation_id'), true);
  assert.equal(hasJoinRef(log, 'conversations.widget_id', 'panda_delivery_intents.widget_id'), true);
  assert.equal(hasJoinRef(log, 'messages.conversation_id', 'panda_delivery_intents.conversation_id'), true);
  assert.deepEqual(log.aggregateSelections, [
    {
      functionName: 'count',
      targetColumn: 'messages.id',
      alias: 'applied_local_reply_count',
      filters: [],
    },
    {
      functionName: 'max',
      targetColumn: 'messages.created_at',
      alias: 'last_applied_local_reply_at',
      filters: [],
    },
  ]);
}

function assertClaimedLocalReplyCandidateQuery(fake: FakeConsoleWidgetSettingsDatabase, widgetId: string): void {
  const log = localReplyCandidateQuery(fake, widgetId, 'claimed');

  assert.ok(log, `expected claimed local reply candidate query for widget ${widgetId}`);
  assert.equal(hasJoinRef(log, 'conversations.id', 'panda_delivery_intents.conversation_id'), true);
  assert.equal(hasJoinRef(log, 'conversations.widget_id', 'panda_delivery_intents.widget_id'), true);
  assert.equal(hasWhere(log, 'panda_delivery_intents.widget_id', widgetId), true);
  assert.equal(hasWhere(log, 'panda_delivery_intents.status', 'claimed'), true);
  assert.equal(
    log.wheres.some((where) =>
      where.column === 'panda_delivery_intents.claimed_at' && where.operator === 'is not' && where.value === null,
    ),
    true,
  );
  assert.equal(hasWhere(log, LOCAL_REPLY_NOT_EXISTS_WHERE, true), true);
  assert.deepEqual(log.orders, [
    { column: 'panda_delivery_intents.claimed_at', direction: 'asc' },
    { column: 'panda_delivery_intents.created_at', direction: 'asc' },
    { column: 'panda_delivery_intents.id', direction: 'asc' },
  ]);
}

function assertQueuedLocalReplyCandidateQuery(fake: FakeConsoleWidgetSettingsDatabase, widgetId: string): void {
  const log = localReplyCandidateQuery(fake, widgetId, 'queued');

  assert.ok(log, `expected queued local reply candidate query for widget ${widgetId}`);
  assert.equal(hasJoinRef(log, 'conversations.id', 'panda_delivery_intents.conversation_id'), true);
  assert.equal(hasJoinRef(log, 'conversations.widget_id', 'panda_delivery_intents.widget_id'), true);
  assert.equal(hasWhere(log, 'panda_delivery_intents.widget_id', widgetId), true);
  assert.equal(hasWhere(log, 'panda_delivery_intents.status', 'queued'), true);
  assert.deepEqual(log.orders, [
    { column: 'panda_delivery_intents.created_at', direction: 'asc' },
    { column: 'panda_delivery_intents.id', direction: 'asc' },
  ]);
}

function localReplyCandidateQuery(
  fake: FakeConsoleWidgetSettingsDatabase,
  widgetId: string,
  status: string,
): SelectLog | undefined {
  return fake.selects.find((select) =>
    select.table === 'panda_delivery_intents' &&
    select.joins.includes('conversations') &&
    !select.joins.includes('messages') &&
    hasWhere(select, 'panda_delivery_intents.widget_id', widgetId) &&
    hasWhere(select, 'panda_delivery_intents.status', status),
  );
}

function assertSettingsCandidateFields(value: unknown): void {
  assert.ok(isRecord(value));
  assert.deepEqual(Object.keys(value).sort(), [
    'claimedAt',
    'clientMessageId',
    'conversationId',
    'createdAt',
    'id',
    'status',
    'visitorMessageId',
  ]);
}

function assertOwnedWidgetQuery(fake: FakeConsoleWidgetSettingsDatabase, workspaceId: string, siteId: string, widgetId: string): void {
  assert.equal(
    fake.selects.some((log) =>
      log.table === 'widgets' &&
      hasWhere(log, 'sites.workspace_id', workspaceId) &&
      hasWhere(log, 'sites.id', siteId) &&
      hasWhere(log, 'widgets.site_id', siteId) &&
      hasWhere(log, 'widgets.id', widgetId),
    ),
    true,
    `expected owned widget query for workspace ${workspaceId}, site ${siteId}, widget ${widgetId}`,
  );
}

test('console widget settings/domain APIs return JSON 401 without a session', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    for (const route of [
      { method: 'GET', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings` },
      { method: 'PATCH', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`, payload: { name: 'No session' } },
      { method: 'GET', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains` },
      { method: 'POST', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains`, payload: { domain: 'example.com' } },
      { method: 'PATCH', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}`, payload: { enabled: false } },
      { method: 'DELETE', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}` },
    ] as const) {
      const response = await app.inject(route);

      assert.equal(response.statusCode, 401);
      assert.match(response.headers['content-type'] ?? '', /^application\/json/);
      assert.equal(response.headers['cache-control'], 'no-store');
      assert.deepEqual(response.json(), { error: 'unauthenticated' });
    }

    assertNoWidgetDomainWrites(fake);
  } finally {
    await app.close();
  }
});

test('console widget settings/domain writes reject missing CSRF before DB writes', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    for (const route of [
      { method: 'PATCH', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`, payload: { name: 'CSRF' } },
      { method: 'POST', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains`, payload: { domain: 'example.com' } },
      { method: 'PATCH', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}`, payload: { enabled: false } },
      { method: 'DELETE', url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}` },
    ] as const) {
      const response = await app.inject({
        ...route,
        headers: { cookie: sessionCookie(TOKEN_A) },
      });

      assert.equal(response.statusCode, 403);
      assert.deepEqual(response.json(), { error: 'csrf_protection_failed', reason: 'missing_csrf_protection' });
      assert.equal(response.headers['cache-control'], 'no-store');
    }

    assertNoWidgetDomainWrites(fake);
    assert.equal(fake.domains.some((domain) => domain.id === DOMAIN_A), true);
  } finally {
    await app.close();
  }
});

test('Panda connection APIs enforce authentication, CSRF, and workspace ownership', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createPandaConnectionConsoleApp(fake);
  const basePath = `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/panda-connection`;

  try {
    const unauthenticated = await app.inject({ method: 'GET', url: basePath });
    assert.equal(unauthenticated.statusCode, 401);
    assert.deepEqual(unauthenticated.json(), { error: 'unauthenticated' });

    for (const route of [
      { method: 'PUT', url: basePath, payload: {} },
      { method: 'DELETE', url: basePath },
      { method: 'POST', url: `${basePath}/test` },
      { method: 'POST', url: `${basePath}/reply-token/rotate` },
    ] as const) {
      const response = await app.inject({ ...route, headers: { cookie: sessionCookie(TOKEN_A) } });
      assert.equal(response.statusCode, 403);
      assert.deepEqual(response.json(), { error: 'csrf_protection_failed', reason: 'missing_csrf_protection' });
    }

    const crossWorkspace = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_B}/widgets/${WIDGET_B}/panda-connection`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });
    assert.equal(crossWorkspace.statusCode, 404);
    assert.deepEqual(crossWorkspace.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_B, WIDGET_B);
  } finally {
    await app.close();
  }
});

test('console widget settings/domains are scoped through owning workspace, site, and widget', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    const crossWorkspaceRead = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_B}/widgets/${WIDGET_B}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });
    assert.equal(crossWorkspaceRead.statusCode, 404);
    assert.deepEqual(crossWorkspaceRead.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_B, WIDGET_B);

    const crossWorkspacePatch = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_B}/widgets/${WIDGET_B}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { name: 'Wrong workspace' },
    });
    assert.equal(crossWorkspacePatch.statusCode, 404);
    assert.deepEqual(crossWorkspacePatch.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_B, WIDGET_B);

    const wrongSiteCreate = await app.inject({
      method: 'POST',
      url: `/api/console/sites/${SITE_A2}/widgets/${WIDGET_A}/domains`,
      headers: csrfHeaders(TOKEN_A),
      payload: { domain: 'wrong-site.example' },
    });
    assert.equal(wrongSiteCreate.statusCode, 404);
    assert.deepEqual(wrongSiteCreate.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A2, WIDGET_A);

    const wrongSitePatch = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A2}/widgets/${WIDGET_A}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { name: 'Wrong site' },
    });
    assert.equal(wrongSitePatch.statusCode, 404);
    assert.deepEqual(wrongSitePatch.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A2, WIDGET_A);

    const wrongWidgetPatch = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A2}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { name: 'Wrong widget' },
    });
    assert.equal(wrongWidgetPatch.statusCode, 404);
    assert.deepEqual(wrongWidgetPatch.json(), { error: 'widget_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A, WIDGET_A2);

    const otherWidgetDomainDelete = await app.inject({
      method: 'DELETE',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A2}`,
      headers: csrfHeaders(TOKEN_A),
    });
    assert.equal(otherWidgetDomainDelete.statusCode, 404);
    assert.deepEqual(otherWidgetDomainDelete.json(), { error: 'domain_not_found' });
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A, WIDGET_A);

    assert.equal(widgetUpdateLogs(fake).length, 0);
    assert.equal(fake.inserts.length, 0);
    assert.equal(fake.domains.some((domain) => domain.id === DOMAIN_A2), true);
  } finally {
    await app.close();
  }
});

test('console domain create validates and normalizes domains before writes', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    const invalidValues = ['', 'localhost:5173', 'ftp://example.com', 'https://example.com/path', '*.example.com', '<script>'];

    for (const value of invalidValues) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains`,
        headers: csrfHeaders(TOKEN_A),
        payload: { domain: value },
      });

      assert.equal(response.statusCode, 400);
      assert.equal(response.json().error, 'invalid_domain_request');
    }

    assert.equal(fake.inserts.length, 0);

    const created = await app.inject({
      method: 'POST',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains`,
      headers: csrfHeaders(TOKEN_A),
      payload: { domain: ' https://Example.COM:443 ' },
    });

    assert.equal(created.statusCode, 201);
    assert.equal(created.json().domain.domain, 'example.com');
    assert.equal(fake.inserts.at(-1)?.values.domain, 'example.com');
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A, WIDGET_A);
  } finally {
    await app.close();
  }
});

test('console domain PATCH enables and disables only an owned domain', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    for (const payload of [{}, { enabled: 'false' }, { enabled: false, domain: 'other.test' }]) {
      const invalid = await app.inject({
        method: 'PATCH',
        url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}`,
        headers: csrfHeaders(TOKEN_A),
        payload,
      });
      assert.equal(invalid.statusCode, 400);
      assert.equal(invalid.json().error, 'invalid_domain_request');
    }

    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A}`,
      headers: csrfHeaders(TOKEN_A),
      payload: { enabled: false },
    });
    assert.equal(disabled.statusCode, 200);
    assert.equal(disabled.json().domain.enabled, false);
    assert.equal(fake.domains.find((domain) => domain.id === DOMAIN_A)?.enabled, false);

    const otherWidget = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/domains/${DOMAIN_A2}`,
      headers: csrfHeaders(TOKEN_A),
      payload: { enabled: false },
    });
    assert.equal(otherWidget.statusCode, 404);
    assert.deepEqual(otherWidget.json(), { error: 'domain_not_found' });
  } finally {
    await app.close();
  }
});

test('console widget settings PATCH accepts only safe fields and updates timestamps server-side', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    fake.deliveryIntents = [
      deliveryIntentRow('intent-read-only-queued', WIDGET_A, 'queued', '2026-01-01T00:01:00.000Z'),
      deliveryIntentRow(
        'intent-read-only-claimed',
        WIDGET_A,
        'claimed',
        '2026-01-01T00:02:00.000Z',
        '2026-01-01T00:02:30.000Z',
      ),
    ];
    const deliveryIntentSnapshot = fake.deliveryIntents.map((intent) => ({ ...intent }));

    for (const payload of [
      { publicKey: 'client-key' },
      { enabled: 'false' },
      { updatedAt: 'client-time' },
      { config: { theme: { customCss: 'body{}' } } },
      { config: { welcome: { html: '<strong>Hi</strong>' } } },
      { config: { theme: { colorMode: 'sepia' } } },
      { config: { assistant: { displayName: '<b>Bad</b>' } } },
      { connection: { status: 'configured_placeholder' } },
      { connection: { nextLocalReplyCandidate: { id: 'intent-client-choice' } } },
      { connection: { nextLocalReplyTarget: 'intent-client-choice' } },
      {
        connection: {
          localDelivery: {
            queuedIntentCount: 99,
            lastQueuedAt: NOW.toISOString(),
            claimedIntentCount: 99,
            lastClaimedAt: NOW.toISOString(),
            appliedLocalReplyCount: 99,
            lastAppliedLocalReplyAt: NOW.toISOString(),
          },
        },
      },
      { connection: { queuedIntentCount: 99 } },
      { connection: { lastQueuedAt: NOW.toISOString() } },
      { connection: { claimedIntentCount: 99 } },
      { connection: { lastClaimedAt: NOW.toISOString() } },
      { connection: { appliedLocalReplyCount: 99 } },
      { connection: { lastAppliedLocalReplyAt: NOW.toISOString() } },
      { connection: { routeHandle: '   ' } },
      { connection: { routeHandle: '<script>' } },
      { connection: { routeHandle: 'x'.repeat(201) } },
      { connection: { routeHandle: 123 } },
      { name: '   ' },
      {},
    ]) {
      const response = await app.inject({
        method: 'PATCH',
        url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
        headers: csrfHeaders(TOKEN_A),
        payload,
      });

      assert.equal(response.statusCode, 400);
      assert.equal(response.json().error, 'invalid_widget_settings_request');
    }

    assert.equal(widgetUpdateLogs(fake).length, 0);
    assert.deepEqual(fake.deliveryIntents, deliveryIntentSnapshot);

    const response = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: {
        name: '  Updated Widget  ',
        config: {
          assistant: { displayName: '  Help Desk  ' },
          launcher: { label: '  Talk to us  ', icon: 'message' },
          welcome: { title: '  Welcome  ', subtitle: '  We are here.  ' },
          theme: { colorMode: 'dark', accent: 'blue', radius: 'md' },
        },
      },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().widget.name, 'Updated Widget');
    assert.equal(response.json().config.assistant.displayName, 'Help Desk');
    assert.equal(response.json().config.theme.colorMode, 'dark');

    const update = widgetUpdateLogs(fake).at(-1);
    assert.ok(update);
    assert.equal(update.updates.name, 'Updated Widget');
    assert.equal(update.updates.assistant_display_name, 'Help Desk');
    assert.equal(update.updates.updated_at instanceof Date, true);
    assert.equal('publicKey' in update.updates, false);
    assert.equal('public_key' in update.updates, false);
    assert.equal('enabled' in update.updates, false);
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A, WIDGET_A);

    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { enabled: false },
    });
    assert.equal(disabled.statusCode, 200);
    assert.equal(disabled.json().widget.enabled, false);
    assert.equal(widgetUpdateLogs(fake).at(-1)?.updates.enabled, false);
  } finally {
    await app.close();
  }
});


test.skip('obsolete placeholder connection behavior', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const app = createConsoleApp(fake);

  try {
    const initial = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(initial.statusCode, 200);
    assert.equal(initial.headers['cache-control'], 'no-store');
    assert.deepEqual(initial.json().connection, {
      status: 'not_configured',
      routeHandle: null,
      localDelivery: {
        queuedIntentCount: 0,
        lastQueuedAt: null,
        claimedIntentCount: 0,
        lastClaimedAt: null,
        appliedLocalReplyCount: 0,
        lastAppliedLocalReplyAt: null,
        nextLocalReplyCandidate: null,
      },
    });

    const configured = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { connection: { routeHandle: '  panda:workspace/alpha  ' } },
    });

    assert.equal(configured.statusCode, 200);
    assert.equal(configured.headers['cache-control'], 'no-store');
    assert.deepEqual(configured.json().connection, {
      status: 'configured_placeholder',
      routeHandle: 'panda:workspace/alpha',
      localDelivery: {
        queuedIntentCount: 0,
        lastQueuedAt: null,
        claimedIntentCount: 0,
        lastClaimedAt: null,
        appliedLocalReplyCount: 0,
        lastAppliedLocalReplyAt: null,
        nextLocalReplyCandidate: null,
      },
    });

    const configureUpdate = widgetUpdateLogs(fake).at(-1);
    assert.ok(configureUpdate);
    assert.equal(configureUpdate.updates.panda_route_handle, 'panda:workspace/alpha');
    assert.equal(configureUpdate.updates.updated_at instanceof Date, true);
    assert.equal('status' in configureUpdate.updates, false);
    assertOwnedWidgetQuery(fake, WORKSPACE_A, SITE_A, WIDGET_A);

    const cleared = await app.inject({
      method: 'PATCH',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: csrfHeaders(TOKEN_A),
      payload: { connection: { routeHandle: null } },
    });

    assert.equal(cleared.statusCode, 200);
    assert.equal(cleared.headers['cache-control'], 'no-store');
    assert.deepEqual(cleared.json().connection, {
      status: 'not_configured',
      routeHandle: null,
      localDelivery: {
        queuedIntentCount: 0,
        lastQueuedAt: null,
        claimedIntentCount: 0,
        lastClaimedAt: null,
        appliedLocalReplyCount: 0,
        lastAppliedLocalReplyAt: null,
        nextLocalReplyCandidate: null,
      },
    });

    const clearUpdate = widgetUpdateLogs(fake).at(-1);
    assert.ok(clearUpdate);
    assert.equal(clearUpdate.updates.panda_route_handle, null);
    assert.equal(clearUpdate.updates.updated_at instanceof Date, true);
  } finally {
    await app.close();
  }
});

test.skip('obsolete local delivery settings behavior', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  fake.deliveryIntents = [
    deliveryIntentRow('intent-a-1', WIDGET_A, 'queued', '2026-01-01T00:01:00.000Z'),
    deliveryIntentRow('intent-a-2', WIDGET_A, 'queued', new Date('2026-01-01T00:03:00.000Z')),
    deliveryIntentRow(
      'intent-a-claimed-newer',
      WIDGET_A,
      'claimed',
      '2026-01-01T00:04:00.000Z',
      '2026-01-01T00:04:30.000Z',
    ),
    deliveryIntentRow('intent-a-claimed-null', WIDGET_A, 'claimed', '2026-01-01T00:05:00.000Z'),
    deliveryIntentRow('intent-a2-claimed-null', WIDGET_A2, 'claimed', '2026-01-01T00:06:00.000Z'),
    deliveryIntentRow('intent-b', WIDGET_B, 'claimed', '2026-01-01T00:07:00.000Z', '2026-01-01T00:07:30.000Z'),
  ];
  const claimedCandidate = fake.deliveryIntents.find((intent) => intent.id === 'intent-a-claimed-newer');
  assert.ok(claimedCandidate);
  const app = createConsoleApp(fake);

  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json().connection.localDelivery, {
      queuedIntentCount: 2,
      lastQueuedAt: '2026-01-01T00:03:00.000Z',
      claimedIntentCount: 2,
      lastClaimedAt: '2026-01-01T00:04:30.000Z',
      appliedLocalReplyCount: 0,
      lastAppliedLocalReplyAt: null,
      nextLocalReplyCandidate: localReplyCandidateSummary(claimedCandidate),
    });
    assertLocalDeliveryQuery(fake, WIDGET_A);

    const nullClaimedAt = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A2}/widgets/${WIDGET_A2}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(nullClaimedAt.statusCode, 200);
    assert.deepEqual(nullClaimedAt.json().connection.localDelivery, {
      queuedIntentCount: 0,
      lastQueuedAt: null,
      claimedIntentCount: 1,
      lastClaimedAt: null,
      appliedLocalReplyCount: 0,
      lastAppliedLocalReplyAt: null,
      nextLocalReplyCandidate: null,
    });
    assertLocalDeliveryQuery(fake, WIDGET_A2);
  } finally {
    await app.close();
  }
});

test.skip('obsolete local reply candidate behavior', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  const appliedClaimed = deliveryIntentRow(
    'intent-claimed-applied',
    WIDGET_A,
    'claimed',
    '2026-01-01T00:00:30.000Z',
    '2026-01-01T00:00:40.000Z',
    CONVERSATION_A,
  );
  const wrongConversationWidget = deliveryIntentRow(
    'intent-wrong-conversation-widget',
    WIDGET_A,
    'claimed',
    '2026-01-01T00:00:35.000Z',
    '2026-01-01T00:00:45.000Z',
    CONVERSATION_B,
  );
  const queuedForOwnedWidget = deliveryIntentRow(
    'intent-a-queued-oldest',
    WIDGET_A,
    'queued',
    '2026-01-01T00:01:00.000Z',
  );
  const oldestClaimedUnapplied = deliveryIntentRow(
    'intent-claimed-unapplied-oldest',
    WIDGET_A,
    'claimed',
    '2026-01-01T00:02:00.000Z',
    '2026-01-01T00:02:30.000Z',
    CONVERSATION_A,
  );
  const newerClaimedUnapplied = deliveryIntentRow(
    'intent-claimed-unapplied-newer',
    WIDGET_A,
    'claimed',
    '2026-01-01T00:02:10.000Z',
    '2026-01-01T00:03:30.000Z',
    CONVERSATION_A,
  );
  const nullClaimedAt = deliveryIntentRow(
    'intent-claimed-null-at',
    WIDGET_A,
    'claimed',
    '2026-01-01T00:04:00.000Z',
    null,
    CONVERSATION_A,
  );
  const queuedFallbackById = deliveryIntentRow(
    'intent-a2-queued-a',
    WIDGET_A2,
    'queued',
    '2026-01-01T00:05:00.000Z',
    null,
    CONVERSATION_A2,
  );
  const queuedFallbackLaterById = deliveryIntentRow(
    'intent-a2-queued-b',
    WIDGET_A2,
    'queued',
    '2026-01-01T00:05:00.000Z',
    null,
    CONVERSATION_A2,
  );
  fake.deliveryIntents = [
    queuedForOwnedWidget,
    appliedClaimed,
    wrongConversationWidget,
    newerClaimedUnapplied,
    oldestClaimedUnapplied,
    nullClaimedAt,
    deliveryIntentRow('intent-other-widget-claimed', WIDGET_B, 'claimed', '2026-01-01T00:00:01.000Z', '2026-01-01T00:00:02.000Z'),
    queuedFallbackLaterById,
    queuedFallbackById,
  ];
  fake.messages = [
    messageRow(
      'message-applied-claimed',
      CONVERSATION_A,
      1,
      'agent',
      `local-panda-reply-v1:${appliedClaimed.id}`,
      '2026-01-01T00:06:00.000Z',
    ),
  ];
  const app = createConsoleApp(fake);

  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(response.statusCode, 200);
    const candidate = response.json().connection.localDelivery.nextLocalReplyCandidate;

    assert.deepEqual(candidate, localReplyCandidateSummary(oldestClaimedUnapplied));
    assertSettingsCandidateFields(candidate);
    assert.doesNotMatch(JSON.stringify(response.json()), /routeHandleSnapshot|route_handle_snapshot|visitorSessionId|visitor_session_id/);
    assert.doesNotMatch(JSON.stringify(response.json()), /Local fake reply diagnostic test row/);
    assertClaimedLocalReplyCandidateQuery(fake, WIDGET_A);
    assert.equal(localReplyCandidateQuery(fake, WIDGET_A, 'queued'), undefined);

    const queuedFallback = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A2}/widgets/${WIDGET_A2}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(queuedFallback.statusCode, 200);
    assert.deepEqual(
      queuedFallback.json().connection.localDelivery.nextLocalReplyCandidate,
      localReplyCandidateSummary(queuedFallbackById),
    );
    assertSettingsCandidateFields(queuedFallback.json().connection.localDelivery.nextLocalReplyCandidate);
    assertClaimedLocalReplyCandidateQuery(fake, WIDGET_A2);
    assertQueuedLocalReplyCandidateQuery(fake, WIDGET_A2);
  } finally {
    await app.close();
  }
});

test.skip('obsolete local fake reply diagnostics behavior', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  fake.deliveryIntents = [
    deliveryIntentRow('intent-applied-older', WIDGET_A, 'claimed', '2026-01-01T00:01:00.000Z', null, CONVERSATION_A),
    deliveryIntentRow('intent-applied-newer', WIDGET_A, 'claimed', '2026-01-01T00:02:00.000Z', null, CONVERSATION_A),
    deliveryIntentRow('intent-null-client', WIDGET_A, 'claimed', '2026-01-01T00:03:00.000Z', null, CONVERSATION_A),
    deliveryIntentRow('intent-non-agent', WIDGET_A, 'claimed', '2026-01-01T00:04:00.000Z', null, CONVERSATION_A),
    deliveryIntentRow('intent-wrong-conversation', WIDGET_A, 'claimed', '2026-01-01T00:05:00.000Z', null, CONVERSATION_A),
    deliveryIntentRow('intent-wrong-widget', WIDGET_B, 'claimed', '2026-01-01T00:06:00.000Z', null, CONVERSATION_B),
  ];
  fake.messages = [
    messageRow(
      'message-applied-older',
      CONVERSATION_A,
      1,
      'agent',
      'local-panda-reply-v1:intent-applied-older',
      '2026-01-01T00:10:00.000Z',
    ),
    messageRow(
      'message-applied-newer',
      CONVERSATION_A,
      2,
      'agent',
      'local-panda-reply-v1:intent-applied-newer',
      new Date('2026-01-01T00:20:00.000Z'),
    ),
    messageRow('ordinary-fake-reply', CONVERSATION_A, 3, 'agent', null, '2026-01-01T00:30:00.000Z'),
    messageRow(
      'non-agent-idempotency-match',
      CONVERSATION_A,
      4,
      'visitor',
      'local-panda-reply-v1:intent-non-agent',
      '2026-01-01T00:40:00.000Z',
    ),
    messageRow(
      'wrong-conversation-idempotency-match',
      CONVERSATION_A_OTHER,
      1,
      'agent',
      'local-panda-reply-v1:intent-wrong-conversation',
      '2026-01-01T00:50:00.000Z',
    ),
    messageRow(
      'wrong-widget-idempotency-match',
      CONVERSATION_B,
      1,
      'agent',
      'local-panda-reply-v1:intent-wrong-widget',
      '2026-01-01T00:59:00.000Z',
    ),
  ];
  const app = createConsoleApp(fake);

  try {
    const response = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(response.statusCode, 200);
    assert.equal(response.json().connection.localDelivery.appliedLocalReplyCount, 2);
    assert.equal(response.json().connection.localDelivery.lastAppliedLocalReplyAt, '2026-01-01T00:20:00.000Z');
    assertAppliedLocalReplyQuery(fake, WIDGET_A);
  } finally {
    await app.close();
  }
});

test.skip('obsolete local aggregate behavior', async () => {
  for (const aggregateCountMode of ['number', 'bigint'] as const) {
    const fake = createFakeConsoleWidgetSettingsDatabase();
    fake.aggregateCountMode = aggregateCountMode;
    fake.deliveryIntents = [
      deliveryIntentRow('intent-applied-count-mode', WIDGET_A, 'claimed', '2026-01-01T00:01:00.000Z', NOW, CONVERSATION_A),
    ];
    fake.messages = [
      messageRow(
        'message-applied-count-mode',
        CONVERSATION_A,
        1,
        'agent',
        'local-panda-reply-v1:intent-applied-count-mode',
        '2026-01-01T00:02:00.000Z',
      ),
    ];
    const app = createConsoleApp(fake);

    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
        headers: { cookie: sessionCookie(TOKEN_A) },
      });

      assert.equal(response.statusCode, 200);
      assert.equal(response.json().connection.localDelivery.claimedIntentCount, 1);
      assert.equal(response.json().connection.localDelivery.appliedLocalReplyCount, 1);
    } finally {
      await app.close();
    }
  }
});

test('console widget settings no longer exposes local fake reply diagnostics', () => {
  assert.doesNotMatch(consoleWidgetSettingsSource, /local-panda-reply-v1|readConsoleWidgetLocalDelivery/);
});

test('console widget settings exposes gated, escaped public-key-only install snippets', async () => {
  const fake = createFakeConsoleWidgetSettingsDatabase();
  fake.domains = [];
  const app = createConsoleApp(fake);

  try {
    const withoutDomain = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(withoutDomain.statusCode, 200);
    assert.equal(withoutDomain.headers['cache-control'], 'no-store');
    assert.deepEqual(withoutDomain.json().install, { snippetAvailable: false, snippet: null });

    fake.widgets.find((widget) => widget.id === WIDGET_A)!.public_key = 'bad" onload="alert(1)<script>';
    fake.domains.push(domainRow(DOMAIN_A, WIDGET_A, 'alpha.example'));

    const withDomain = await app.inject({
      method: 'GET',
      url: `/api/console/sites/${SITE_A}/widgets/${WIDGET_A}/settings`,
      headers: { cookie: sessionCookie(TOKEN_A) },
    });

    assert.equal(withDomain.statusCode, 200);
    const snippet = withDomain.json().install.snippet;

    assert.equal(withDomain.json().install.snippetAvailable, true);
    assert.match(snippet, /^<script src="\/vendor\/panda-chat-widget-loader\.js" data-public-key="/);
    assert.match(snippet, /bad&quot; onload=&quot;alert\(1\)&lt;script&gt;/);
    assert.doesNotMatch(snippet, /onload="|<script>.*<script/i);
    assert.doesNotMatch(snippet, new RegExp(WORKSPACE_A));
    assert.doesNotMatch(snippet, new RegExp(SITE_A));
    assert.doesNotMatch(snippet, new RegExp(WIDGET_A));
    assert.equal((snippet.match(/data-public-key=/g) ?? []).length, 1);
  } finally {
    await app.close();
  }
});
