import { removeAddons } from '@/lib/addons/remove';
import { findAddon, requireProjectLead } from '@/lib/addons/server';
import { fail, ok } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

type Params = { params: { projectId: string; addonId: string } };

/** A lead removes one, with its numbers, its history and its sign-in. */
export async function DELETE(_request: Request, { params }: Params) {
  const { response, project } = await requireProjectLead(params.projectId);
  if (response || !project)
    return response ?? fail(401, 'Authentication required.');
  const addon = await findAddon(project.id, params.addonId);
  if (!addon) return fail(404, 'That addon is gone. Refresh and try again.');
  await removeAddons({ id: addon.id });
  return ok({ removed: addon.id });
}
