import { addonView, findAddon, refreshIfDue } from '@/lib/addons/server';
import { fail, ok, requireProjectPermission } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

type Params = { params: { projectId: string; addonId: string } };

/**
 * Reads an addon's numbers again if they are over an hour old. Anyone who
 * can open the project may ask; asking more often changes nothing.
 */
export async function POST(_request: Request, { params }: Params) {
  const { response, project } = await requireProjectPermission(
    params.projectId,
    'projects:read',
  );
  if (response || !project)
    return response ?? fail(401, 'Authentication required.');
  const addon = await findAddon(project.id, params.addonId);
  const fresh = addon && (await refreshIfDue(addon));
  if (!fresh) return fail(404, 'That addon is gone. Refresh and try again.');
  return ok({ addon: addonView(fresh) });
}
