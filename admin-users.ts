// Supabase Edge Function: admin-users
// Lets a signed-in Procurement user create logins and reset passwords.
// Uses the project's own server-side key (injected by Supabase), which never reaches the browser.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const token = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: { user }, error: ue } = await admin.auth.getUser(token);
    if (ue || !user) return json({ error: 'Not signed in' }, 401);
    const { data: me } = await admin.from('profiles').select('role,blocked').eq('id', user.id).maybeSingle();
    if (!me || me.blocked || me.role !== 'procurement') return json({ error: 'Only Procurement can do this' }, 403);

    const b = await req.json();
    const password = String(b.password ?? '');
    if (password.length < 8) return json({ error: 'Password must be at least 8 characters' }, 400);

    if (b.action === 'create') {
      const email = String(b.email ?? '').trim().toLowerCase();
      const name = String(b.full_name ?? '').trim();
      const role = String(b.role ?? '');
      if (!email || !name) return json({ error: 'Name and email are required' }, 400);
      if (!['projects', 'auditor', 'procurement'].includes(role)) return json({ error: 'Invalid role' }, 400);
      const { data, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: name },
      });
      if (error) return json({ error: error.message }, 400);
      // the sign-up trigger creates the profile as 'pending'; give it the chosen role
      const { error: pe } = await admin.from('profiles').update({ role, full_name: name }).eq('id', data.user.id);
      if (pe) return json({ error: pe.message }, 400);
      return json({ ok: true });
    }
    if (b.action === 'set_password') {
      const { error } = await admin.auth.admin.updateUserById(String(b.user_id), { password });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
