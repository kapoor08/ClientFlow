/** Shared by runtime authentication and offline schema generation. No service imports. */
export const authUserOptions = {
  additionalFields: {
    isPlatformAdmin: { type: "boolean", defaultValue: false, input: false },
    isSuspended: { type: "boolean", defaultValue: false, input: false },
  },
} as const;

export const authTwoFactorOptions = { issuer: "ClientFlow" };

export const ssoSessionSchema = {
  session: {
    fields: {
      ssoOrganizationId: { type: "string", required: false, input: false },
      ssoProviderKey: { type: "string", required: false, input: false },
    },
  },
} as const;
