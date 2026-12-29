import {
  addAddon,
  AddonInputError,
  addonView,
  projectAddons,
  requireProjectLead,
} from '@/lib/addons/server';
import { fail, ok, requireProjectPermission } from '@/lib/workspace/server';

export const dynamic = 'force-dynamic';

type Params = { params: { projectId: string } };

/**
 * The addons on the project's KPI tab, in the order they were added, with
 * the numbers read last. Those marked `due` can be read again with
 * `/addons/<id>/refresh`.
 */
export async function GET(_request: Request, { params }: Params) {
  const { response, project } = await requireProjectPermission(
    params.projectId,
    'projects:read',
  );
  if (response || !project)
    return response ?? fail(401, 'Authentication required.');
  const addons = await projectAddons(project.id);
  return ok({ addons: addons.map(addonView) });
}

/** A lead adds one: `{ type, link, label? }`. */
export async function POST(request: Request, { params }: Params) {
  const { response, project, user } = await requireProjectLead(
    params.projectId,
  );
  if (response || !project || !user)
    return response ?? fail(401, 'Authentication required.');
  const body = await request.json().catch(() => ({}));
  try {
    const addon = await addAddon(project, body ?? {}, user.id);
    return ok({ addon: addonView(addon) }, { status: 201 });
  } catch (error) {
    if (error instanceof AddonInputError)
      return fail(error.status, error.message);
    throw error;
  }
}
