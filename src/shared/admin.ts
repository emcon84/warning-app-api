export function isAdmin(clerkUserId: string | null): boolean {
  if (!clerkUserId) return false;
  const ids = (process.env.ADMIN_CLERK_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return ids.includes(clerkUserId);
}
