import type {
  CollectionQuery,
  OrgCollection,
  OrgDetailTab,
} from "@/schemas/admin/collection-views";
import type { PaginationMeta } from "@/utils/pagination";
/** Reviewed browser contract. Only the selected tab's collection is populated. */
export type AdminOrganizationDetail = {
  tab: OrgDetailTab;
  collection: { key: OrgCollection; query: CollectionQuery; pagination: PaginationMeta } | null;
  org: {
    id: string;
    name: string;
    slug: string;
    isActive: boolean;
    status: string;
    createdAt: Date;
    timezone: string | null;
    currencyCode: string | null;
    suspendedReason: string | null;
  };
  settings: {
    requireEmailVerification: boolean;
    sessionTimeoutHours: number | null;
    ipAllowlist: string[] | null;
    brandColor: string | null;
    hasLogo: boolean;
    onboardingCompletedAt: Date | null;
  } | null;
  members: {
    id: string;
    status: string;
    joinedAt: Date | null;
    roleName: string;
    roleKey: string;
    userName: string;
    userEmail: string;
  }[];
  projects: { id: string; name: string; status: string; createdAt: Date }[];
  clients: { id: string; name: string; status: string; createdAt: Date }[];
  subscription: {
    planName: string;
    status: string;
    billingCycle: string | null;
    currentPeriodEnd: Date | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
  } | null;
};
