begin;

-- The server-side catalog joins storefronts and approvals through the shop ID.
grant select (id) on public.vendor_shops to service_role;

commit;
