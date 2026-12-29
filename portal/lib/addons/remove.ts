import { db } from '@/lib/mongodb/db-client';

/**
 * Removes boxes with everything kept for them: numbers, history and
 * sign-ins. Server only. On its own here, so what deletes a whole company
 * does not have to load the code that reads YouTube, GitHub and Instagram.
 */
export async function removeAddons(
  where: { id: string } | { companyId: string },
) {
  const addons: { id: string }[] = await db.projectAddon.findMany({
    where,
    select: { id: true },
  });
  const ids = addons.map((a) => a.id);
  await db.projectAddon.deleteMany({ where: { id: { in: ids } } });
  await db.addonReading.deleteMany({ where: { addonId: { in: ids } } });
}
