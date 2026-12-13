import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { user, session, verification } from "@/db/auth-schema";

/** Better Auth's installed verification formats have no user FK. Match known
 * owners before rewriting email/deleting sessions; never search secret values
 * for substrings or interpolate an ID/email into a LIKE pattern.
 */
export function userVerificationArtifacts(userId: string | SQL): SQL {
  return sql`${verification.id} in (
    with direct as (
      select artifact.id, artifact.identifier
      from ${verification} as artifact
      left join ${user} as subject on subject.id = ${userId}
      where (
        artifact.value = ${userId} and (
          starts_with(artifact.identifier, 'reset-password:') or
          starts_with(artifact.identifier, 'delete-account-') or
          starts_with(artifact.identifier, 'trust-device-') or
          (starts_with(artifact.identifier, '2fa-') and
            not starts_with(artifact.identifier, '2fa-attempts-') and
            not starts_with(artifact.identifier, '2fa-otp-'))
        )
      ) or artifact.identifier in (
        'sign-in-otp-' || subject.email, 'sign-in-otp-' || lower(subject.email),
        'email-verification-otp-' || subject.email, 'email-verification-otp-' || lower(subject.email),
        'forget-password-otp-' || subject.email, 'forget-password-otp-' || lower(subject.email),
        'change-email-otp-' || subject.email, 'change-email-otp-' || lower(subject.email)
      ) or (
        starts_with(artifact.identifier, 'change-email-otp-' || ${userId} || ':')
        and strpos(substr(artifact.identifier, length('change-email-otp-' || ${userId} || ':') + 1), ':') = 0
      )
      or exists (
        select 1 from ${session} as owned_session
        where owned_session.user_id = ${userId}
          and artifact.identifier = '2fa-otp-' || owned_session.user_id || '!' || owned_session.id
      )
    )
    select id from direct
    union
    select child.id from ${verification} as child
    join direct as parent on child.identifier in (
      '2fa-attempts-' || parent.identifier, '2fa-otp-' || parent.identifier
    )
    where starts_with(parent.identifier, '2fa-')
      and not starts_with(parent.identifier, '2fa-attempts-')
      and not starts_with(parent.identifier, '2fa-otp-')
  )`;
}
