/** The owners of approved apps who have no role in their app yet (GET /api/authz/owner-access), and giving one. */
import { ApiError, getJson, sendJson } from "./http";

export interface OwnerWaiting {
  app: string;
  label: string;
  why: string;
  at: string;
  owner: { user_id: string; name: string; email: string };
  roles: { name: string; label: string }[];
}

export const readOwnersWaiting = () => getJson<{ waiting: OwnerWaiting[]; may: boolean }>("/api/authz/owner-access");
/** `pending`: a second administrator has to approve it. */
export const giveOwnerRole = (app: string, role: string) => sendJson<{ state: string }>("POST", `/api/authz/apps/${encodeURIComponent(app)}/owner-access`, { role });
export const saidWhy = (e: unknown): string => (e instanceof ApiError ? e.text : e instanceof Error ? e.message : "It failed.");
