-- Bhautik 3D Innovations portal schema
-- All data access is routed through Netlify Functions using the service-role key.
-- RLS is enabled with no policies for anon/authenticated (deny by default).

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'customer', 'partner')),
  status text not null default 'approved' check (status in ('approved', 'pending', 'suspended')),
  email text not null unique,
  company text not null default '',
  contact text not null default '',
  phone text not null default '',
  city text not null default '',
  address text not null default '',
  cin text not null default '',
  gst text not null default '',
  machines text not null default '',
  materials text not null default '',
  certs text not null default '',
  bank text not null default '',
  terms_accepted_at timestamptz,
  terms_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_role_status_idx on public.profiles (role, status);
create index if not exists profiles_phone_idx on public.profiles (phone);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.profiles(id) on delete set null,
  customer_email text not null default '',
  customer_ref text not null default '',
  title text not null,
  domain text not null default '',
  process text not null default '',
  material text not null default '',
  qty text not null default '',
  finish text not null default '',
  tolerance text not null default '',
  target_date text not null default '',
  scope text not null default '',
  status text not null default 'RFQ Submitted',
  stage_index integer not null default 0,
  dfm boolean not null default false,
  nda boolean not null default true,
  address text not null default '',
  files jsonb not null default '[]'::jsonb,
  quote jsonb,
  granted_to uuid references public.profiles(id) on delete set null,
  revision text not null default 'Rev A',
  frozen boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_customer_idx on public.projects (customer_id);
create index if not exists projects_granted_to_idx on public.projects (granted_to);
create index if not exists projects_status_idx on public.projects (status);

create table if not exists public.bids (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  partner_id uuid not null references public.profiles(id) on delete cascade,
  price numeric(14, 2) not null default 0,
  tooling numeric(14, 2) not null default 0,
  lead_time text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  unique (project_id, partner_id)
);

create index if not exists bids_project_idx on public.bids (project_id);

create table if not exists public.project_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  audience text not null check (audience in ('customer', 'partner')),
  author_id uuid references public.profiles(id) on delete set null,
  author_role text not null check (author_role in ('admin', 'customer', 'partner')),
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists messages_project_audience_idx on public.project_messages (project_id, audience, created_at);

create table if not exists public.project_docs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  partner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  label text not null default '',
  storage_path text not null,
  published_path text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists docs_project_idx on public.project_docs (project_id);

create table if not exists public.project_progress (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  by_name text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists progress_project_idx on public.project_progress (project_id, created_at);

create table if not exists public.reset_tokens (
  token_hash text primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('customer', 'partner')),
  email text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists reset_tokens_email_idx on public.reset_tokens (email, role);

-- Keep updated_at fresh on edits
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_projects_updated_at on public.projects;
create trigger trg_projects_updated_at before update on public.projects
  for each row execute function public.set_updated_at();

drop trigger if exists trg_docs_updated_at on public.project_docs;
create trigger trg_docs_updated_at before update on public.project_docs
  for each row execute function public.set_updated_at();

-- Deny-by-default RLS: clients never access tables directly.
alter table public.profiles enable row level security;
alter table public.projects enable row level security;
alter table public.bids enable row level security;
alter table public.project_messages enable row level security;
alter table public.project_docs enable row level security;
alter table public.project_progress enable row level security;
alter table public.reset_tokens enable row level security;

-- Least-privilege API access: only the server-side service_role may reach tables
-- through PostgREST. RLS remains enabled; anon/authenticated get no grants.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Private storage buckets (50 MB per file)
insert into storage.buckets (id, name, public, file_size_limit)
values
  ('rfq-files', 'rfq-files', false, 52428800),
  ('qc-docs', 'qc-docs', false, 52428800),
  ('customer-evidence', 'customer-evidence', false, 52428800)
on conflict (id) do nothing;
