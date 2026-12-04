import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("student recovery limits and verification grants", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create role service_role; create schema campusbite_private");
  await db.exec(await readFile(new URL("../supabase/migrations/202611200004_student_recovery.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/202612010001_recovery_delivery.sql", import.meta.url), "utf8"));
  await assert.rejects(db.query("select public.student_finish_recovery_delivery(null::uuid, false)"), { code: "42883" });
  await db.exec(await readFile(new URL("../supabase/migrations/202612040001_recovery_retry_throttle.sql", import.meta.url), "utf8"));
  await db.exec(await readFile(new URL("../supabase/migrations/202612040003_recovery_eligible_traffic.sql", import.meta.url), "utf8"));
  const scalar = async (sql, args) => Object.values((await db.query(sql, args)).rows[0])[0];
  const email = "a".repeat(64), ip = "b".repeat(64), proof = "c".repeat(64);
  const send = (address=email, network=ip, captcha=false) => scalar("select student_request_recovery($1,$2,$3)", [address,network,captcha]);
  const prepare = (address, network=ip) => scalar("select student_prepare_recovery($1,$2,false)", [address,network]);
  const delivery = (attempt, delivered) => scalar("select student_finish_recovery_delivery($1,$2)", [attempt,delivered]);
  const age = (seconds, address=email) => db.query(`update campusbite_private.student_recoveries
    set requested_at=requested_at-make_interval(secs=>$1),delivered_at=delivered_at-make_interval(secs=>$1) where email_key=$2`, [seconds,address]);
  const check = (id, lease) => scalar("select student_check_recovery($1,$2,$3)", [id,email,lease]);
  const finish = (id, lease, verified=null, retry=false) => scalar("select student_finish_check($1,$2,$3,$4,$5,$6)", [id,lease,verified,proof,"encrypted-test-token",retry]);
  const consume = (id, key=proof) => scalar("select student_consume_recovery($1,$2)", [id,key]);
  await t.test("the service role can check delivery compatibility in a read-only transaction", async () => {
    await db.exec("begin read only; set local role service_role");
    try {
      assert.equal(await delivery("00000000-0000-0000-0000-000000000000", false), false);
    } finally {
      await db.exec("rollback");
    }
    assert.equal(await scalar("select count(*)::int from campusbite_private.student_recoveries"), 0);
    assert.equal(await scalar("select count(*)::int from campusbite_private.student_recovery_traffic"), 0);
  });
  await t.test("ordinary clients cannot access counters or mint grants", async () => {
    for (const role of ["anon","authenticated"]) {
      await db.exec("set role " + role);
      await assert.rejects(send(), /permission denied/);
      await assert.rejects(prepare(email), /permission denied/);
      await assert.rejects(delivery(randomUUID(), true), /permission denied/);
      await assert.rejects(db.query("select * from campusbite_private.student_recoveries"), /permission denied/);
      await db.exec("reset role");
    }
  });
  await t.test("rolling email limits, cooldown and replacement", async () => {
    const results = await Promise.all([send(),send()]);
    const first = results.find(r=>r.attempt).attempt;
    assert.equal(results.filter(r=>r.attempt).length,1);
    assert.equal(results.find(r=>!r.attempt).wait,60);
    for (let i=1;i<5;i++) {
      await age(61);
      assert.ok((await send()).attempt);
    }
    assert.equal(await check(first,randomUUID()),"expired");
    await age(61);
    assert.ok((await send()).wait>3000);
    await age(3660);
    assert.ok((await send()).attempt);
  });
  await t.test("twentieth shared-IP request requires a challenge, solved requests can continue", async () => {
    const network="d".repeat(64);
    for (let i=0;i<19;i++) assert.ok((await send(i.toString(16).padStart(64,"0"),network)).attempt);
    assert.equal((await send(proof,network)).challenge,true);
    assert.ok((await send(proof,network,true)).attempt);
  });
  await t.test("a mailbox in cooldown does not spend the shared challenge allowance", async () => {
    const network = "8".repeat(64);
    const address = "3".repeat(64);
    const otherAddress = "4".repeat(64);
    assert.ok((await prepare(address, network)).attempt);
    for (let i = 0; i < 19; i++) assert.ok((await prepare(address, network)).wait);
    assert.equal(await scalar("select count(*)::int from campusbite_private.student_recovery_traffic where ip_key=$1", [network]), 1);
    assert.ok((await prepare(otherAddress, network)).attempt);
  });
  await t.test("only a delivered replacement disables the previous recovery attempt", async () => {
    const address = "f".repeat(64);
    const previous = (await send(address)).attempt;
    await age(61,address);
    const next = (await prepare(address)).attempt;
    const checkAddress = id => scalar("select student_check_recovery($1,$2,$3)", [id, address, randomUUID()]);
    assert.equal(await checkAddress(next), "expired");
    assert.equal(await checkAddress(previous), "ok");
    assert.equal(await scalar("select student_activate_recovery($1)", [next]), true);
    assert.equal(await checkAddress(previous), "expired");
    assert.equal(await checkAddress(next), "ok");
    assert.equal(await scalar("select student_activate_recovery($1)", [previous]), false);
  });
  await t.test("delivery failures preserve send quota and the active token while retries stay throttled", async () => {
    const address = "e".repeat(64);
    const network = "9".repeat(64);
    const previous = (await send(address,network)).attempt;
    await age(61,address);
    for (let retry=0;retry<6;retry++) {
      const reservation = await prepare(address,network);
      assert.ok(reservation.attempt);
      assert.equal(reservation.retry_wait,30);
      assert.equal((await prepare(address,network)).wait,30);
      assert.equal(await delivery(reservation.attempt,false),true);
      assert.equal(await delivery(reservation.attempt,false),true);
      assert.equal(await delivery(reservation.attempt,true),false);
      await age(31,address);
    }
    const checkAddress = id => scalar("select student_check_recovery($1,$2,$3)", [id,address,randomUUID()]);
    assert.equal(await checkAddress(previous),"ok");
    const next = (await prepare(address,network)).attempt;
    assert.equal(await delivery(next,true),true);
    assert.equal(await delivery(next,true),true);
    assert.equal(await checkAddress(previous),"expired");
    assert.equal((await prepare(address,network)).wait,60);
    assert.equal(await scalar("select count(delivered_at)::int from campusbite_private.student_recoveries where email_key=$1",[address]),2);
  });
  await t.test("a delayed earlier request cannot replace a newer reservation", async () => {
    const address = "2".repeat(64);
    const first = (await prepare(address)).attempt;
    await age(31,address);
    const next = (await prepare(address)).attempt;
    assert.equal(await delivery(first,true),false);
    assert.equal(await delivery(next,true),true);
  });
  const newAttempt = async () => {
    await age(3660);
    return (await send(email,"1".repeat(64))).attempt;
  };
  await t.test("five unsuccessful submissions lock the attempt, transient errors preserve a try", async () => {
    const id=await newAttempt();
    const lease=randomUUID();
    assert.equal(await check(id,lease),"ok");
    assert.equal(await check(id,randomUUID()),"busy");
    assert.equal(await finish(id,lease,null,true),"invalid");
    for (let i=1;i<=5;i++) {
      const next=randomUUID();
      assert.equal(await check(id,next),"ok");
      assert.equal(await finish(id,next,i===1 ? proof : null),i===5?"locked":"invalid");
    }
    assert.equal(await check(id,randomUUID()),"locked");
    assert.equal(await consume(id),null);
  });
  await t.test("a verified grant can be consumed only once and expires after ten minutes", async () => {
    for (const expire of [false,true]) {
      const id=await newAttempt(), lease=randomUUID();
      assert.equal(await check(id,lease),"ok");
      assert.equal(await finish(id,lease,email),"verified");
      assert.equal(await check(id,randomUUID()),"expired");
      assert.equal(await consume(id,ip),null);
      if(expire) await db.query("update campusbite_private.student_recoveries set verified_at=now()-interval '11 minutes' where id=$1",[id]);
      assert.equal(await consume(id),expire?null:"encrypted-test-token");
      assert.equal(await consume(id),null);
    }
  });
});
