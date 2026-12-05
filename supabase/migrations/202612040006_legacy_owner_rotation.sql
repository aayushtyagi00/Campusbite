begin;

-- The owner portal checks owner_email() and a verified Google/TOTP session.
-- Retire the duplicate fixed address on installations from the legacy bootstrap.
alter table public.staff_admins drop constraint if exists campusbite_sole_admin;

commit;
