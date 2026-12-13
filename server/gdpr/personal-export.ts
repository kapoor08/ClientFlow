import { DomainError } from "@/server/domain-errors";
import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user, session, account } from "@/db/auth-schema";
import { organizationMemberships, apiKeys } from "@/db/schemas/access";
import { taskComments, taskAssignees, timeEntries, clientNotes } from "@/db/schemas/work";
import { supportTickets, supportTicketMessages } from "@/db/schemas/support";
import {
  auditLogs,
  notifications,
  notificationPreferences,
  pushSubscriptions,
  emailSuppressions,
  emailCategoryPreferences,
} from "@/db/schemas/platform";

/**
 * Versioned, allowlisted personal-data export. This is not a database dump
 * or a legal-compliance certification. See docs/PERSONAL_DATA_EXPORT.md for
 * ownership rules, category inventory and deliberate exclusions. New columns
 * must be reviewed before inclusion; never replace projections with select().
 */

export const PERSONAL_EXPORT_SCOPE = {
  included: [
    "account.user",
    "account.sessions",
    "account.connectedAccounts",
    "account.organizationMemberships",
    "preferences.notificationPreferences",
    "preferences.pushSubscriptions",
    "preferences.emailSuppression",
    "preferences.emailCategoryPreferences",
    "activity.notifications",
    "activity.auditLogEntries",
    "activity.apiKeys",
    "work.taskAssignments",
    "work.taskComments",
    "work.timeEntries",
    "work.clientNotes",
    "support.tickets",
    "support.messages",
  ],
  excluded: [
    "Authentication tokens, passwords/hashes, verification artifacts, factor secrets and push endpoints/encryption keys.",
    "Unstructured audit/notification/suppression metadata and internal support messages, including those authored by the requester.",
    "Other users' rows and whole shared business records merely referenced by or created by the requester; project/file/upload metadata, invitation history, platform administration and delivery/event records.",
    "Independent public status/contact submissions, old-email records, provider copies, file binaries, operational logs and backups; request a scoped support review.",
  ],
} as const;

export type PersonalDataExport = {
  exportInfo: {
    version: 2;
    generatedAt: string;
    userId: string;
    note: string;
    scope: typeof PERSONAL_EXPORT_SCOPE;
  };
  account: {
    user: unknown;
    sessions: unknown[];
    connectedAccounts: unknown[];
    organizationMemberships: unknown[];
    twoFactorEnabled: boolean;
  };
  preferences: {
    notificationPreferences: unknown[];
    pushSubscriptions: unknown[];
    emailSuppression: unknown | null;
    emailCategoryPreferences: unknown | null;
  };
  activity: {
    notifications: unknown[];
    auditLogEntries: unknown[];
    apiKeys: unknown[];
  };
  work: {
    taskAssignments: unknown[];
    taskComments: unknown[];
    timeEntries: unknown[];
    clientNotes: unknown[];
  };
  support: { tickets: unknown[]; messages: unknown[] };
};

export async function buildPersonalDataExport(userId: string): Promise<PersonalDataExport> {
  const [userRow] = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      image: user.image,
      twoFactorEnabled: user.twoFactorEnabled,
      isPlatformAdmin: user.isPlatformAdmin,
      isSuspended: user.isSuspended,
      lastLoginAt: user.lastLoginAt,
      deletionScheduledAt: user.deletionScheduledAt,
      deletedAt: user.deletedAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })
    .from(user)
    .where(eq(user.id, userId));
  if (!userRow) {
    throw DomainError.notFound("User not found.");
  }

  const [
    sessions,
    connectedAccounts,
    memberships,
    userNotificationPrefs,
    userPushSubs,
    suppressionRows,
    userNotifications,
    userAuditLogs,
    userApiKeys,
    assignments,
    comments,
    timeRows,
    categoryRows,
    notes,
    tickets,
    messages,
  ] = await Promise.all([
    db
      .select({
        id: session.id,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        expiresAt: session.expiresAt,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
      })
      .from(session)
      .where(eq(session.userId, userId)),
    db
      .select({
        id: account.id,
        providerId: account.providerId,
        accountId: account.accountId,
        scope: account.scope,
        createdAt: account.createdAt,
        updatedAt: account.updatedAt,
        accessTokenExpiresAt: account.accessTokenExpiresAt,
        refreshTokenExpiresAt: account.refreshTokenExpiresAt,
      })
      .from(account)
      .where(eq(account.userId, userId)),
    db
      .select({
        id: organizationMemberships.id,
        organizationId: organizationMemberships.organizationId,
        userId: organizationMemberships.userId,
        roleId: organizationMemberships.roleId,
        status: organizationMemberships.status,
        joinedAt: organizationMemberships.joinedAt,
        createdAt: organizationMemberships.createdAt,
        updatedAt: organizationMemberships.updatedAt,
      })
      .from(organizationMemberships)
      .where(eq(organizationMemberships.userId, userId)),
    db
      .select({
        id: notificationPreferences.id,
        organizationId: notificationPreferences.organizationId,
        eventKey: notificationPreferences.eventKey,
        inAppEnabled: notificationPreferences.inAppEnabled,
        emailEnabled: notificationPreferences.emailEnabled,
        createdAt: notificationPreferences.createdAt,
        updatedAt: notificationPreferences.updatedAt,
      })
      .from(notificationPreferences)
      .where(eq(notificationPreferences.userId, userId)),
    db
      .select({
        id: pushSubscriptions.id,
        organizationId: pushSubscriptions.organizationId,
        createdAt: pushSubscriptions.createdAt,
      })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, userId)),
    db
      .select({
        email: emailSuppressions.email,
        reason: emailSuppressions.reason,
        source: emailSuppressions.source,
        createdAt: emailSuppressions.createdAt,
      })
      .from(emailSuppressions)
      .where(
        and(
          eq(emailSuppressions.email, userRow.email.toLowerCase()),
          sql`${userRow.emailVerified} = true`,
        ),
      )
      .limit(1),
    db
      .select({
        id: notifications.id,
        organizationId: notifications.organizationId,
        type: notifications.type,
        title: notifications.title,
        body: notifications.body,
        isRead: notifications.isRead,
        readAt: notifications.readAt,
        createdAt: notifications.createdAt,
      })
      .from(notifications)
      .where(eq(notifications.userId, userId)),
    db
      .select({
        id: auditLogs.id,
        organizationId: auditLogs.organizationId,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        ipAddress: auditLogs.ipAddress,
        userAgent: auditLogs.userAgent,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.actorUserId, userId)),
    db
      .select({
        id: apiKeys.id,
        organizationId: apiKeys.organizationId,
        name: apiKeys.name,
        keyPrefix: apiKeys.keyPrefix,
        lastUsedAt: apiKeys.lastUsedAt,
        expiresAt: apiKeys.expiresAt,
        revokedAt: apiKeys.revokedAt,
        createdAt: apiKeys.createdAt,
        updatedAt: apiKeys.updatedAt,
      })
      .from(apiKeys)
      .where(eq(apiKeys.createdByUserId, userId)),
    db
      .select({
        id: taskAssignees.id,
        taskId: taskAssignees.taskId,
        userId: taskAssignees.userId,
        assignedAt: taskAssignees.assignedAt,
      })
      .from(taskAssignees)
      .where(eq(taskAssignees.userId, userId)),
    db
      .select({
        id: taskComments.id,
        organizationId: taskComments.organizationId,
        taskId: taskComments.taskId,
        body: taskComments.body,
        isInternal: taskComments.isInternal,
        createdAt: taskComments.createdAt,
        updatedAt: taskComments.updatedAt,
        deletedAt: taskComments.deletedAt,
      })
      .from(taskComments)
      .where(eq(taskComments.authorUserId, userId)),
    db
      .select({
        id: timeEntries.id,
        organizationId: timeEntries.organizationId,
        projectId: timeEntries.projectId,
        taskId: timeEntries.taskId,
        minutes: timeEntries.minutes,
        description: timeEntries.description,
        loggedAt: timeEntries.loggedAt,
        createdAt: timeEntries.createdAt,
        updatedAt: timeEntries.updatedAt,
      })
      .from(timeEntries)
      .where(eq(timeEntries.userId, userId)),
    db
      .select({
        email: emailCategoryPreferences.email,
        productOptIn: emailCategoryPreferences.productOptIn,
        billingOptIn: emailCategoryPreferences.billingOptIn,
        marketingOptIn: emailCategoryPreferences.marketingOptIn,
        updatedAt: emailCategoryPreferences.updatedAt,
      })
      .from(emailCategoryPreferences)
      .where(
        and(
          eq(emailCategoryPreferences.email, userRow.email.toLowerCase()),
          sql`${userRow.emailVerified} = true`,
        ),
      )
      .limit(1),
    db
      .select({
        id: clientNotes.id,
        organizationId: clientNotes.organizationId,
        clientId: clientNotes.clientId,
        type: clientNotes.type,
        content: clientNotes.content,
        createdAt: clientNotes.createdAt,
        updatedAt: clientNotes.updatedAt,
      })
      .from(clientNotes)
      .where(eq(clientNotes.createdByUserId, userId)),
    db
      .select({
        id: supportTickets.id,
        organizationId: supportTickets.organizationId,
        subject: supportTickets.subject,
        description: supportTickets.description,
        category: supportTickets.category,
        priority: supportTickets.priority,
        status: supportTickets.status,
        createdAt: supportTickets.createdAt,
        updatedAt: supportTickets.updatedAt,
      })
      .from(supportTickets)
      .where(eq(supportTickets.createdByUserId, userId)),
    db
      .select({
        id: supportTicketMessages.id,
        ticketId: supportTicketMessages.ticketId,
        body: supportTicketMessages.body,
        createdAt: supportTicketMessages.createdAt,
        updatedAt: supportTicketMessages.updatedAt,
      })
      .from(supportTicketMessages)
      .where(
        and(
          eq(supportTicketMessages.authorUserId, userId),
          eq(supportTicketMessages.isInternal, false),
        ),
      ),
  ]);

  return {
    exportInfo: {
      version: 2,
      generatedAt: new Date().toISOString(),
      userId,
      note: "Selected account, preference, activity and authored-content fields only. See scope for exclusions. Stored text is included as authored and may contain personal data; protect this download. Contact support for a scoped review of excluded categories, never for credential disclosure.",
      scope: PERSONAL_EXPORT_SCOPE,
    },
    account: {
      user: userRow,
      sessions,
      connectedAccounts,
      organizationMemberships: memberships,
      twoFactorEnabled: Boolean(userRow.twoFactorEnabled),
    },
    preferences: {
      notificationPreferences: userNotificationPrefs,
      pushSubscriptions: userPushSubs,
      emailSuppression: suppressionRows[0] ?? null,
      emailCategoryPreferences: categoryRows[0] ?? null,
    },
    activity: {
      notifications: userNotifications,
      auditLogEntries: userAuditLogs,
      apiKeys: userApiKeys,
    },
    work: {
      taskAssignments: assignments,
      taskComments: comments,
      timeEntries: timeRows,
      clientNotes: notes,
    },
    support: { tickets, messages },
  };
}
