-- =====================================================================
-- Transcripteur IA : espaces collaboratifs (Supabase)
-- À coller une fois dans Supabase → SQL Editor → New query → Run.
-- Ré-exécutable sans danger (crée seulement ce qui manque, remplace les règles).
-- =====================================================================

-- Espaces
create table if not exists public.spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

-- Photo de l'espace (petite image carrée en texte, ajoutée après coup : ré-exécutable)
alter table public.spaces add column if not exists photo text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'spaces_photo_ok') then
    alter table public.spaces add constraint spaces_photo_ok check (photo is null or (photo like 'data:image/%' and char_length(photo) <= 150000));
  end if;
end $$;

-- Membres (par adresse e-mail : une personne invitée voit l'espace dès sa première connexion)
create table if not exists public.space_members (
  space_id uuid not null references public.spaces on delete cascade,
  email text not null check (email = lower(email)),
  role text not null default 'member' check (role in ('owner', 'member')),
  added_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (space_id, email)
);

-- Transcriptions partagées (le texte complet, et le chemin de l'audio compressé s'il y en a un)
create table if not exists public.space_docs (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces on delete cascade,
  title text not null,
  doc jsonb not null,
  duration_s real,
  audio_path text,
  audio_bytes integer,
  created_by uuid not null default auth.uid() references auth.users on delete cascade,
  author_name text,
  author_email text,
  created_at timestamptz not null default now()
);
create index if not exists space_docs_space on public.space_docs (space_id, created_at desc);

-- Conversation de l'espace (messages entre membres, en direct)
create table if not exists public.space_messages (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces on delete cascade,
  author uuid not null default auth.uid() references auth.users on delete cascade,
  author_name text,
  author_email text,
  body text not null check (char_length(body) between 1 and 4000),
  doc_id uuid references public.space_docs on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists space_messages_space on public.space_messages (space_id, created_at desc);

-- Adresse e-mail de la personne connectée (en minuscules), seulement si elle vient de Google (adresse vérifiée).
-- Sécurité : un compte « e-mail + mot de passe » créé avec l'adresse de quelqu'un d'autre ne donne accès à rien.
create or replace function public.my_email() returns text
language sql stable as $$
  select case
    when coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '') = 'google'
      or coalesce(auth.jwt() -> 'app_metadata' -> 'providers', '[]'::jsonb) ? 'google'
    then lower(coalesce(auth.jwt() ->> 'email', ''))
    else '' end
$$;

-- Est-ce que je suis membre de cet espace ? (security definer : évite la récursion des règles)
create or replace function public.is_member(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.space_members m where m.space_id = s and m.email = public.my_email())
$$;

create or replace function public.is_owner(s uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.spaces x where x.id = s and x.owner = auth.uid())
$$;

-- Photos de profil Google des membres d'un espace. Lues dans les comptes déjà connectés à l'appli : rien n'est copié.
-- Sécurité : réservé aux membres de l'espace ; la photo vient de Google (auth.identities), pas du profil que chacun peut modifier.
create or replace function public.member_photos(s uuid) returns table (email text, photo text)
language sql stable security definer set search_path = '' as $$
  select distinct on (m.email) m.email, p.photo
  from public.space_members m
  join auth.identities i on i.provider = 'google' and lower(i.identity_data ->> 'email') = m.email
  cross join lateral (select coalesce(i.identity_data ->> 'avatar_url', i.identity_data ->> 'picture') as photo) p
  where m.space_id = s and public.is_member(s) and p.photo ~ '^https://[a-z0-9-]+\.googleusercontent\.com/'
  order by m.email, i.last_sign_in_at desc nulls last
$$;
revoke all on function public.member_photos(uuid) from public, anon;

-- Le créateur d'un espace en devient automatiquement membre (propriétaire)
create or replace function public.add_owner_member() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.space_members (space_id, email, role, added_by)
  values (new.id, public.my_email(), 'owner', new.owner)
  on conflict do nothing;
  return new;
end $$;
drop trigger if exists spaces_add_owner on public.spaces;
create trigger spaces_add_owner after insert on public.spaces for each row execute function public.add_owner_member();

-- Sécurité : l'auteur, son adresse, son nom et la date sont fixés par le serveur, pas par l'appli
-- (un membre ne peut pas publier au nom d'un autre ni antidater).
create or replace function public.stamp_author() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'spaces' then
    new.owner := auth.uid();
    new.created_at := now();
    return new;
  end if;
  if tg_table_name = 'space_docs' then new.created_by := auth.uid();
  elsif tg_table_name = 'space_messages' then new.author := auth.uid();
  end if;
  new.author_email := nullif(public.my_email(), '');
  new.author_name := left(coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', auth.jwt() -> 'user_metadata' ->> 'name', new.author_email), 120);
  new.created_at := now();
  return new;
end $$;
drop trigger if exists spaces_stamp on public.spaces;
create trigger spaces_stamp before insert on public.spaces for each row execute function public.stamp_author();
drop trigger if exists space_docs_stamp on public.space_docs;
create trigger space_docs_stamp before insert on public.space_docs for each row execute function public.stamp_author();
drop trigger if exists space_messages_stamp on public.space_messages;
create trigger space_messages_stamp before insert on public.space_messages for each row execute function public.stamp_author();

-- Sécurité : tailles raisonnables (une réunion de plusieurs heures tient largement dans 20 Mo)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'space_docs_doc_size') then
    alter table public.space_docs add constraint space_docs_doc_size check (pg_column_size(doc) <= 20 * 1024 * 1024 and char_length(title) <= 300) not valid;
  end if;
end $$;

-- Droits d'accès des utilisateurs connectés (les projets Supabase récents ne les donnent plus d'office
-- aux tables créées par script). Les règles ci-dessous (RLS) restent le vrai contrôle.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.spaces, public.space_members, public.space_docs, public.space_messages to authenticated;
grant execute on function public.my_email(), public.is_member(uuid), public.is_owner(uuid), public.member_photos(uuid) to authenticated;

-- Règles d'accès (Row Level Security)
alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
alter table public.space_docs enable row level security;
alter table public.space_messages enable row level security;

drop policy if exists "espaces : lecture membres" on public.spaces;
create policy "espaces : lecture membres" on public.spaces for select using (public.is_member(id) or owner = auth.uid());
drop policy if exists "espaces : création" on public.spaces;
create policy "espaces : création" on public.spaces for insert with check (owner = auth.uid() and public.my_email() <> '');
drop policy if exists "espaces : propriétaire modifie" on public.spaces;
create policy "espaces : propriétaire modifie" on public.spaces for update using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists "espaces : propriétaire supprime" on public.spaces;
create policy "espaces : propriétaire supprime" on public.spaces for delete using (owner = auth.uid());

drop policy if exists "membres : lecture" on public.space_members;
create policy "membres : lecture" on public.space_members for select using (public.is_member(space_id));
drop policy if exists "membres : le propriétaire invite" on public.space_members;
create policy "membres : le propriétaire invite" on public.space_members for insert with check (public.is_owner(space_id) and role = 'member');
drop policy if exists "membres : retrait" on public.space_members;
create policy "membres : retrait" on public.space_members for delete
  using ((public.is_owner(space_id) and role = 'member') or (email = public.my_email() and role = 'member'));

drop policy if exists "transcriptions : lecture membres" on public.space_docs;
create policy "transcriptions : lecture membres" on public.space_docs for select using (public.is_member(space_id));
drop policy if exists "transcriptions : ajout membres" on public.space_docs;
create policy "transcriptions : ajout membres" on public.space_docs for insert with check (public.is_member(space_id) and created_by = auth.uid());
drop policy if exists "transcriptions : auteur ou propriétaire supprime" on public.space_docs;
create policy "transcriptions : auteur ou propriétaire supprime" on public.space_docs for delete using (created_by = auth.uid() or public.is_owner(space_id));

drop policy if exists "messages : lecture membres" on public.space_messages;
create policy "messages : lecture membres" on public.space_messages for select using (public.is_member(space_id));
drop policy if exists "messages : envoi membres" on public.space_messages;
create policy "messages : envoi membres" on public.space_messages for insert with check (
  public.is_member(space_id) and author = auth.uid()
  -- une réunion jointe doit appartenir au même espace
  and (doc_id is null or exists (select 1 from public.space_docs d where d.id = doc_id and d.space_id = space_messages.space_id))
);
drop policy if exists "messages : auteur ou propriétaire supprime" on public.space_messages;
create policy "messages : auteur ou propriétaire supprime" on public.space_messages for delete using (author = auth.uid() or public.is_owner(space_id));

-- =====================================================================
-- Annonces (onglet « Annonces ») : lues par tout le monde, publiées seulement par les personnes ci-dessous
-- =====================================================================

-- Qui peut publier : personne n'y a accès depuis l'appli (aucun droit, aucune règle), on l'ajoute ici, dans le SQL Editor :
--   insert into public.publishers (email, name) values ('ton.adresse@gmail.com', 'Ton prénom') on conflict (email) do update set name = excluded.name;
create table if not exists public.publishers (
  email text primary key check (email = lower(email)),
  name text not null check (char_length(name) between 1 and 60)
);
alter table public.publishers enable row level security;
revoke all on public.publishers from public, anon, authenticated;

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'new' check (kind in ('new', 'soon')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  icon text not null default 'spark' check (icon ~ '^[a-z]{1,20}$'),
  image text check (image is null or (image ~ '^data:image/(webp|jpeg|png);base64,' and char_length(image) <= 400000)),
  has_image boolean generated always as (image is not null) stored,
  author_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists announcements_recent on public.announcements (created_at desc);

-- Est-ce que j'ai le droit de publier ? (adresse vérifiée par Google : voir my_email)
create or replace function public.is_publisher() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.publishers p where p.email = public.my_email())
$$;
revoke all on function public.is_publisher() from public, anon;
grant execute on function public.is_publisher() to authenticated;

-- Le nom affiché vient de la liste ci-dessus (jamais l'adresse e-mail) ; pas de date dans le futur
create or replace function public.stamp_announcement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.author_name := (select p.name from public.publishers p where p.email = public.my_email());
  new.created_at := least(coalesce(new.created_at, now()), now());
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.stamp_announcement() from public, anon, authenticated;
drop trigger if exists announcements_stamp on public.announcements;
create trigger announcements_stamp before insert or update on public.announcements for each row execute function public.stamp_announcement();

grant usage on schema public to anon;
revoke all on public.announcements from public, anon, authenticated;
grant select on public.announcements to anon, authenticated;
grant insert, update, delete on public.announcements to authenticated;
alter table public.announcements enable row level security;
drop policy if exists "annonces : lecture par tous" on public.announcements;
create policy "annonces : lecture par tous" on public.announcements for select to anon, authenticated using (true);
drop policy if exists "annonces : publication" on public.announcements;
create policy "annonces : publication" on public.announcements for insert to authenticated with check (public.is_publisher());
drop policy if exists "annonces : modification" on public.announcements;
create policy "annonces : modification" on public.announcements for update to authenticated using (public.is_publisher()) with check (public.is_publisher());
drop policy if exists "annonces : suppression" on public.announcements;
create policy "annonces : suppression" on public.announcements for delete to authenticated using (public.is_publisher());

-- Messages en direct (Realtime) : la table est ajoutée à la publication de Supabase si besoin
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'space_messages') then
    alter publication supabase_realtime add table public.space_messages;
  end if;
end $$;

-- Audio : seau privé « space-audio », un dossier par espace (space-audio/<id de l'espace>/…)
insert into storage.buckets (id, name, public, file_size_limit)
values ('space-audio', 'space-audio', false, 50 * 1024 * 1024)
on conflict (id) do nothing;
-- Sécurité : seau privé, fichiers audio seulement (pas de page HTML ou de script hébergé ici), 50 Mo au plus
update storage.buckets set public = false, file_size_limit = 50 * 1024 * 1024,
  allowed_mime_types = array['audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4']
where id = 'space-audio';

drop policy if exists "audio : lecture membres" on storage.objects;
create policy "audio : lecture membres" on storage.objects for select
  using (bucket_id = 'space-audio' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "audio : envoi membres" on storage.objects;
create policy "audio : envoi membres" on storage.objects for insert
  with check (bucket_id = 'space-audio' and public.is_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "audio : suppression auteur ou propriétaire" on storage.objects;
create policy "audio : suppression auteur ou propriétaire" on storage.objects for delete
  using (bucket_id = 'space-audio' and (owner = auth.uid() or public.is_owner(((storage.foldername(name))[1])::uuid)));
