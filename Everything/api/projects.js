import { applyClientIdentity, bodyClientId, findByClientId, findRecordForMutation, hasClientIdColumn, orderNewestFirst, requireHouseholdMembership, requireUser, upsertByClientId } from './lib/auth.js';

const STATUS = ['active', 'paused', 'completed', 'archived'];
const pick = (value, allowed, fallback) => allowed.includes(value) ? value : fallback;
const fail = (res, code, error) => res.status(code).json({ error: error || 'Request failed.' });
const isPrivate = (row) => row?.visibility === 'private' || row?.metadata?.scope === 'private';

async function saveProject(supabase, householdId, userId, body, existing) {
  const clientId = existing?.client_id || bodyClientId(body) || null;
  const supportsClientId = clientId ? await hasClientIdColumn(supabase, 'projects') : false;
  const metadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
    ? body.metadata
    : (existing?.metadata || {});
  const payload = {
    household_id: householdId,
    user_id: existing?.user_id || userId,
    name: body.name !== undefined ? String(body.name || '').trim() : (existing?.name || ''),
    description: body.description !== undefined ? body.description : (existing?.description || ''),
    status: pick(body.status, STATUS, existing?.status || 'active'),
    metadata,
  };
  applyClientIdentity(payload, body, clientId, supportsClientId);
  if (!payload.name) return { error: 'Project name is required.' };
  if (existing) {
    const result = await supabase.from('projects').update(payload).eq('id', existing.id).select().single();
    return { data: result.data, error: result.error };
  }
  const result = await upsertByClientId(supabase, 'projects', householdId, clientId, payload);
  return { data: result.data, error: result.error };
}

export default async function handler(req, res) {
  const auth = await requireUser(req, res);
  if (!auth) return;
  const { supabase, user } = auth;
  const query = req.query || {};
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const householdId = query.household_id || query.householdId || body.household_id || body.householdId;
  const access = await requireHouseholdMembership(supabase, user.id, householdId);
  if (access.error) return fail(res, access.status, access.error);

  if (req.method === 'GET') {
    const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 200);
    let request = supabase.from('projects').select('*').eq('household_id', householdId).limit(limit);
    request = await orderNewestFirst(request, supabase, 'projects');
    const result = await request;
    if (result.error) return fail(res, 500, result.error.message);
    return res.status(200).json({ projects: (result.data || []).filter((row) => !isPrivate(row) || row.user_id === user.id) });
  }

  if (req.method === 'POST' || req.method === 'PUT') {
    let existing = null;
    if (req.method === 'PUT') {
      if (!body.id) return fail(res, 400, 'Project id is required.');
      const found = await findRecordForMutation(supabase, 'projects', householdId, {
        id: body.id,
        clientId: body.client_id || body.clientId,
      });
      if (found.error) return fail(res, 500, found.error.message);
      if (!found.data) return fail(res, 404, 'Project not found.');
      if (isPrivate(found.data) && found.data.user_id !== user.id) return fail(res, 403, 'You do not have access to this project.');
      existing = found.data;
    } else {
      const found = await findByClientId(supabase, 'projects', householdId, bodyClientId(body));
      if (found.error) return fail(res, 500, found.error.message);
      if (found.data && isPrivate(found.data) && found.data.user_id !== user.id) return fail(res, 403, 'You do not have access to this project.');
      existing = found.data;
    }
    const result = await saveProject(supabase, householdId, user.id, body, existing);
    if (result.error) return fail(res, existing ? 500 : 400, result.error.message || result.error);
    return res.status(existing ? 200 : 201).json({ project: result.data });
  }

  if (req.method === 'DELETE') {
    const id = query.id || body.id;
    const clientId = query.client_id || query.clientId || body.client_id || body.clientId;
    if (!id && !clientId) return fail(res, 400, 'Project id or client_id is required.');
    const found = await findRecordForMutation(supabase, 'projects', householdId, { id, clientId });
    if (found.error) return fail(res, 500, found.error.message);
    if (!found.data) return res.status(200).json({ ok: true, missing: true });
    if (isPrivate(found.data) && found.data.user_id !== user.id) return fail(res, 403, 'You do not have access to this project.');
    const deleted = await supabase.from('projects').delete().eq('id', found.data.id).eq('household_id', householdId);
    if (deleted.error) return fail(res, 500, deleted.error.message);
    return res.status(200).json({ ok: true });
  }
  return res.status(405).json({ error: 'Method not allowed' });
}