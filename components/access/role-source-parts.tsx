"use client";

import { Card, Chip } from "../kit/primitives";
import { sentenceOf, type Read, type RoleSource } from "@/lib/api/access-ui";
import { IAM_GRANTS_LINE, ignoredLine, readStatus } from "./role-source";

/** A link to Google Cloud's IAM page, in a new tab: the console never writes IAM. */
export function GoogleCloudLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-[12px] text-fg underline decoration-[var(--ar-line-strong)] underline-offset-2 hover:decoration-[var(--ar-text)]">
      {children}
    </a>
  );
}

/** The failure of the role-source read, in one line; nothing while it is reading or when it answered. */
export function RoleSourceProblem({ read }: { read: Read<unknown> | null }) {
  if (!read || read.state === "ok") return null;
  return (
    <p role="alert" className={`m-0 text-[12px] ${read.state === "unavailable" ? "text-faint" : "text-err"}`} data-role-source-failed="">
      Where roles come from could not be read: {sentenceOf(read)}
    </p>
  );
}

/**
 * Under ROLE_SOURCE=iam, one block over the People list: the project, how the last read of its IAM policy went, the
 * conditional bindings ignored, and Google Cloud's IAM page. Nothing under the role map alone or Entra sign-in; the read's
 * failure in its place.
 */
export function RoleSourceBlock({ read }: { read: Read<RoleSource> | null }) {
  if (!read) return null;
  if (read.state !== "ok") return <RoleSourceProblem read={read} />;
  const iam = read.data.mode === "iam" ? read.data.iam : null;
  if (!iam) return null;
  const st = readStatus(iam);
  const ignored = ignoredLine(iam.ignoredConditional);
  return (
    <Card data-role-source="iam">
      <div className="flex flex-col gap-1.5 px-4 py-3">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[13px] font-semibold text-fg">Roles from Google Cloud IAM</span>
          <span className="text-[12px] text-dim">Project {iam.project}</span>
          <Chip tone={st.tone}>{st.label}</Chip>
          <span className="grow" />
          {iam.changeUrl && <GoogleCloudLink href={iam.changeUrl}>Change roles in Google Cloud IAM</GoogleCloudLink>}
        </span>
        <p className="m-0 text-[12px] text-dim">{IAM_GRANTS_LINE}</p>
        <p className={`m-0 text-[12px] ${st.tone === "ok" ? "text-dim" : st.tone === "warn" ? "text-warn" : "text-err"}`}>{st.line}</p>
        {ignored && <p className="m-0 text-[12px] text-warn">{ignored}</p>}
      </div>
    </Card>
  );
}
