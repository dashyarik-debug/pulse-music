/** Supabase session mode uses the existing DB role and a project-qualified user name. */
export function databaseConnection(original?: string, pooler?: string, poolUser?: string) {
  if (!original || !pooler?.trim()) return original;
  const host = pooler.trim().toLowerCase();
  if (!/^aws-\d+-[a-z]{2}(?:-[a-z]+)+-\d+\.pooler\.supabase\.com$/.test(host)) {
    throw new Error('Invalid Supabase session pooler hostname');
  }
  const url = new URL(original);
  const project = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(url.hostname)?.[1];
  if (!project || !['postgres:', 'postgresql:'].includes(url.protocol)) return original;
  if (!url.username || !url.password) throw new Error('Incomplete database configuration');
  const role = poolUser?.trim();
  if (role) {
    if (!/^[a-zA-Z0-9_]+\.[a-z0-9]{20}$/.test(role) || !role.endsWith('.' + project)) {
      throw new Error('Pooler user does not match the database project');
    }
    url.username = role;
    url.searchParams.delete('user');
    url.searchParams.delete('host');
    url.searchParams.delete('port');
    url.searchParams.delete('dbname');
    url.pathname = '/postgres';
  } else if (!url.username.endsWith('.' + project)) {
    url.username += '.' + project;
  }
  url.hostname = host;
  url.port = '5432';
  url.searchParams.set('sslmode', 'verify-full');
  url.searchParams.set('sslrootcert', 'certs/prod-ca-2021.crt');
  return url.href;
}
