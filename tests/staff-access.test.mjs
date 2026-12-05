import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const ids = {
  admin: "10000000-0000-0000-0000-000000000001",
  owner: "10000000-0000-0000-0000-000000000002",
  manager: "10000000-0000-0000-0000-000000000003",
  staff: "10000000-0000-0000-0000-000000000004",
  stranger: "10000000-0000-0000-0000-000000000005",
  unverified: "10000000-0000-0000-0000-000000000006",
};

const authSchema = `
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role supabase_auth_admin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `;

test("the catalog can find verified vendors before the optional pickup policy is installed", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(authSchema);
  for (const file of ["202611180001_staff_access", "202612040004_catalog_shop_grant"]) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${file}.sql`, import.meta.url), "utf8"));
  }
  // Reproduce the catalog relations from before holding_minutes was added.
  await db.exec(`
    alter table public.vendor_applications drop constraint vendor_applications_status_check,
      add column shop_id uuid unique references public.vendor_shops(id),
      add column applicant_id uuid, add column verified_at timestamptz;
    create table public.commerce_stalls (
      slug text primary key, shop_id uuid unique references public.vendor_shops(id),
      published boolean not null, standing text not null
    );
    alter table public.commerce_stalls enable row level security;
    grant select on public.commerce_stalls, public.vendor_applications to service_role;
    insert into public.vendor_shops(name) values ('Verified vendor'), ('Legacy vendor');
    insert into public.commerce_stalls(slug,shop_id,published,standing)
      select case when name='Verified vendor' then 'verified-vendor' else 'legacy-vendor' end, id, true, 'approved'
      from public.vendor_shops;
    insert into public.vendor_applications(shop_name,contact_name,email,phone,location,status,shop_id,applicant_id,verified_at)
      select name,'Fixture Contact','vendor@example.test','12345678','Campus','approved',id,gen_random_uuid(),
        case when name='Verified vendor' then now() end from public.vendor_shops;
  `);
  await db.transaction(async tx => {
    await tx.exec("set local role service_role");
    const { rows } = await tx.query(`select s.slug from public.commerce_stalls s
      join public.vendor_shops v on v.id=s.shop_id
      join public.vendor_applications a on a.shop_id=v.id
      where s.published and s.standing='approved' and a.status='approved'
        and a.applicant_id is not null and a.verified_at is not null`);
    assert.deepEqual(rows, [{ slug: "verified-vendor" }]);
  });
  const { rows: [grants] } = await db.query(`select
    has_column_privilege('service_role', 'public.vendor_shops', 'name', 'select') as service_shop_name,
    has_column_privilege('anon', 'public.vendor_shops', 'id', 'select') as public_shop_id`);
  assert.deepEqual(grants, { service_shop_name: false, public_shop_id: false });
});

test("push workers lease eligible jobs even when the oldest jobs are ineligible", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(authSchema);
  const migrate = async file => db.exec(await readFile(new URL(`../supabase/migrations/${file}.sql`, import.meta.url), "utf8"));
  await migrate("202611180001_staff_access");
  // The notification queue shares a historical migration with the payment worker.
  // Model the queue, Auth, and order columns it depends on without the payment worker.
  await db.exec(`
    create table auth.sessions (id uuid primary key, user_id uuid);
    create table auth.identities (user_id uuid, provider text, provider_id text, identity_data jsonb);
    create table auth.mfa_factors (user_id uuid, factor_type text, status text);
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table public.commerce_orders (
      id uuid primary key, student_id uuid, shop_id uuid, status text, accept_until timestamptz
    );
    create table public.push_subscriptions (
      endpoint text primary key, keys jsonb not null, audience text not null,
      order_alerts boolean not null default true, refund_alerts boolean not null default true,
      student_id uuid, email text, shop_id uuid
    );
    create table campusbite_private.push_jobs (
      id bigint generated always as identity primary key,
      endpoint text references public.push_subscriptions on delete cascade,
      order_id uuid not null references public.commerce_orders,
      topic text not null, body text not null, due timestamptz not null default now(),
      attempts integer not null default 0, lease uuid, finished_at timestamptz
    );
  `);
  await migrate("202611230007_admin_mfa");
  await migrate("202611240004_vendor_access");
  await migrate("202611240005_owner_admin");
  const order = "10000000-0000-0000-0001-000000000001";
  await db.query("insert into public.commerce_orders(id,student_id) values ($1,$2)", [order, ids.owner]);
  await db.query(`insert into public.push_subscriptions(endpoint,keys,audience,student_id,order_alerts) values
    ('opted-out','{}','student',$1,false),('active','{}','student',$1,true),('other-student','{}','student',$2,true)`,
  [ids.owner, ids.stranger]);
  await db.query(`insert into campusbite_private.push_jobs(endpoint,order_id,topic,body,due)
    select 'opted-out',$1,'order','Earlier update',now()-interval '5 minutes' from generate_series(1,40)`, [order]);
  await db.query(`insert into campusbite_private.push_jobs(endpoint,order_id,topic,body) values
    ('active',$1,'order','Current update'),('other-student',$1,'order','Other account')`, [order]);
  await migrate("202612040005_eligible_push_jobs");

  const claim = () => db.transaction(async tx => {
    await tx.exec("set local role service_role");
    return (await tx.query("select endpoint,body,audience,lease from public.claim_order_push()")).rows;
  });
  const jobs = await claim();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].endpoint, "active");
  assert.equal(jobs[0].body, "Current update");
  assert.equal(jobs[0].audience, "student");
  assert.ok(jobs[0].lease);
  const { rows: [queue] } = await db.query(`select count(*) filter (where lease is not null)::int as leased,
    sum(attempts)::int as attempts from campusbite_private.push_jobs`);
  assert.deepEqual(queue, { leased: 40, attempts: 40 });
  assert.deepEqual(await claim(), []);
  const { rows: [grants] } = await db.query(`select
    has_function_privilege('authenticated', 'public.claim_order_push()', 'execute') as user_claim,
    has_function_privilege('anon', 'public.claim_order_push()', 'execute') as public_claim`);
  assert.deepEqual(grants, { user_claim: false, public_claim: false });
});

test("the legacy bootstrap keeps both portals closed until the current migrations are installed", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(authSchema);
  await db.exec(await readFile(new URL("../supabase/setup-campus-admin.sql",import.meta.url),"utf8"));
  const email = "tyagiaayush3030@gmail.com";
  await db.query("insert into auth.users values($1,$2,now())",[ids.admin,email]);
  const { rows: [shop] } = await db.query("insert into vendor_shops(name) values ('Fixture') returning id");
  await db.query("insert into vendor_access(shop_id,email,role) values($1,$2,'owner')",[shop.id,email]);
  await db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[ids.admin]);
    assert.equal((await tx.query("select campusbite_is_admin() as ok")).rows[0].ok,false);
    assert.deepEqual((await tx.query("select * from vendor_access")).rows,[]);
    assert.deepEqual((await tx.query("select * from vendor_shops")).rows,[]);
  });
});

test("legacy installations can stage a replacement owner without granting portal access", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(authSchema);
  await db.exec(await readFile(new URL("../supabase/setup-campus-admin.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/202612040006_legacy_owner_rotation.sql", import.meta.url), "utf8"));
  const successor = "successor@example.test";
  await db.query("insert into auth.users values ($1,$2,now())", [ids.admin, successor]);
  await db.query("insert into public.staff_admins(email) values ($1)", [successor]);
  await db.transaction(async tx => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [ids.admin]);
    assert.deepEqual((await tx.query("select public.campusbite_is_admin() as granted")).rows, [{ granted: false }]);
  });
});

test("PostgreSQL enforces staff access independently of the web UI", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(authSchema);
  await db.exec(await readFile(new URL("../supabase/migrations/202611180001_staff_access.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/202611190001_shop_owner_team.sql", import.meta.url), "utf8"));
  for (const [actor, id] of Object.entries(ids)) {
    await db.query("insert into auth.users values ($1, $2, $3)", [id, `${actor}@example.test`, actor === "unverified" ? null : "2026-11-18T00:00:00Z"]);
  }
  await db.exec("insert into public.staff_admins values ('admin@example.test')");

  function asRole(role, identity, run) {
    return db.transaction(async tx => {
      assert(["anon", "authenticated", "service_role", "supabase_auth_admin"].includes(role));
      await tx.exec(`set local role ${role}`);
      if (identity) {
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [ids[identity]]);
      }
      return run(tx);
    });
  }
  const asUser = (name, run) => asRole("authenticated", name, run);
  const grant = (tx, shop, name, role) => tx.query(
    "select public.campusbite_grant_vendor_access($1,$2,$3)",
    [shop, `${name}@example.test`, role],
  );
  const [shopA, shopB] = await asUser("admin", async tx => {
    const result = await tx.query("insert into public.vendor_shops (name) values ('Shop A'), ('Shop B') returning id");
    return result.rows.map(shop => shop.id);
  });
  await asUser("admin", async tx => {
    await grant(tx, shopA, "owner", "owner");
    await grant(tx, shopB, "manager", "manager");
    await grant(tx, shopA, "staff", "staff");
    await grant(tx, shopA, "unverified", "owner");
  });
  await asRole("service_role", null, async tx => {
    await tx.query("insert into public.vendor_orders (shop_id,reference,status,pickup_at) values ($1,'A-order','ready',now()), ($2,'B-order','ready',now())", [shopA, shopB]);
    await tx.query("insert into public.vendor_sales (shop_id,reference,amount_paise) values ($1,'A-sale',10000), ($2,'B-sale',20000)", [shopA, shopB]);
    await tx.exec("insert into public.vendor_applications (shop_name,contact_name,email,phone,location) values ('Test Shop','Test Contact','applicant@example.test','1234567890','UniMall')");
  });

  await t.test("anonymous and ungranted or unverified identities have no data", async () => {
    await assert.rejects(asRole("anon", null, tx => tx.query("select * from public.vendor_orders")), /permission denied/i);
    await assert.rejects(asRole("anon", null, tx => tx.query("select * from public.vendor_applications")), /permission denied/i);
    for (const name of ["stranger", "unverified"]) await asUser(name, async tx => {
      assert.deepEqual((await tx.query("select * from public.vendor_shops")).rows, []);
      assert.deepEqual((await tx.query("select * from public.vendor_access")).rows, []);
      assert.deepEqual((await tx.query("select * from public.vendor_orders")).rows, []);
      assert.deepEqual((await tx.query("select * from public.vendor_sales")).rows, []);
    });
  });

  await t.test("owner and manager see only the explicitly assigned shop", async () => {
    for (const [actor, prefix, other] of [["owner", "A", shopB], ["manager", "B", shopA]]) {
      await asUser(actor, async tx => {
        assert.deepEqual((await tx.query("select name from public.vendor_shops")).rows, [{ name: `Shop ${prefix}` }]);
        assert.deepEqual((await tx.query("select reference from public.vendor_orders")).rows, [{ reference: `${prefix}-order` }]);
        assert.deepEqual((await tx.query("select reference from public.vendor_sales")).rows, [{ reference: `${prefix}-sale` }]);
        assert.deepEqual((await tx.query("select * from public.vendor_sales where shop_id = $1", [other])).rows, []);
        assert.deepEqual((await tx.query("select * from public.vendor_applications")).rows, []);
        assert.deepEqual((await tx.query("select * from public.vendor_access_audit")).rows, []);
      });
    }
  });

  await t.test("staff can read their shop's orders and cannot read sales or modify grants", async () => {
    await asUser("staff", async tx => {
      assert.deepEqual((await tx.query("select reference from public.vendor_orders")).rows, [{ reference: "A-order" }]);
      assert.deepEqual((await tx.query("select * from public.vendor_sales")).rows, []);
      const changed = await tx.query("update public.vendor_access set role = 'owner' returning role");
      assert.deepEqual(changed.rows, []);
    });
    await assert.rejects(asUser("staff", tx => grant(tx, shopB, "staff", "owner")), /row.level security/i);
    await assert.rejects(asUser("owner", tx => tx.query("insert into public.vendor_shops (name) values ('Unapproved')")), /row.level security/i);
  });

  await t.test("owners manage only staff and managers in their own shop", async () => {
    await asUser("owner", async tx => {
      await grant(tx, shopA, "new-member", "staff");
      await grant(tx, shopA, "new-member", "manager");
      const removed = await tx.query("delete from public.vendor_access where shop_id=$1 and email='new-member@example.test' returning role", [shopA]);
      assert.deepEqual(removed.rows, [{role: "manager"}]);
      const owners = await tx.query("delete from public.vendor_access where role='owner' returning role");
      assert.deepEqual(owners.rows, []);
    });
    await assert.rejects(asUser("owner", tx => grant(tx, shopB, "new-member", "staff")), /row.level security/i);
    await assert.rejects(asUser("owner", tx => grant(tx, shopA, "staff", "owner")), /row.level security/i);
    await assert.rejects(asUser("manager", tx => grant(tx, shopB, "new-member", "staff")), /row.level security/i);
  });

  await t.test("administrator review, role changes, revocations, and audit records", async () => {
    await asUser("admin", async tx => {
      assert.equal((await tx.query("select public.campusbite_is_admin() as allowed")).rows[0].allowed, true);
      assert.equal((await tx.query("select * from public.vendor_applications")).rows.length, 1);
      await tx.query("update public.vendor_applications set status = 'reviewed'");
      await grant(tx, shopA, "owner", "staff");
    });
    await asUser("owner", async tx => {
      assert.deepEqual((await tx.query("select * from public.vendor_sales")).rows, []);
      assert.equal((await tx.query("select * from public.vendor_orders")).rows.length, 1);
    });
    await asUser("admin", async tx => {
      await tx.query("delete from public.vendor_access where shop_id=$1 and email='owner@example.test'", [shopA]);
      const audit = await tx.query("select action, actor_id from public.vendor_access_audit where email='owner@example.test' order by id");
      assert.deepEqual(audit.rows, ["INSERT", "UPDATE", "DELETE"].map(action => ({ action, actor_id: ids.admin })));
    });
    await asUser("owner", async tx => {
      assert.deepEqual((await tx.query("select * from public.vendor_access")).rows, []);
      assert.deepEqual((await tx.query("select * from public.vendor_orders")).rows, []);
    });
  });

  await t.test("only service roles can run the rate limiter or invitation hook", async () => {
    const attempt = tx => tx.query("select public.campusbite_consume_attempt('test','key',1,60) as allowed");
    await assert.rejects(asUser("manager", attempt), /permission denied/i);
    await asRole("service_role", null, async tx => {
      assert.equal((await attempt(tx)).rows[0].allowed, true);
      assert.equal((await attempt(tx)).rows[0].allowed, false);
    });
    const hook = (tx, email) => tx.query("select public.campusbite_before_user_created($1::jsonb) as result", [{ user: { email } }]);
    await assert.rejects(asUser("manager", tx => hook(tx, "stranger@example.test")), /permission denied/i);
    await asRole("supabase_auth_admin", null, async tx => {
      assert.deepEqual((await hook(tx, "Manager@Example.Test")).rows[0].result, {});
      assert.equal((await hook(tx, "stranger@example.test")).rows[0].result.error.http_code, 403);
    });
  });
});
