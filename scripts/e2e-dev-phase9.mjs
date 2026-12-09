// End-to-end check of Phase 9 (The Yard) against the DEV Supabase project, with each member's own
// JWT so RLS applies, the deployed yard-submit Edge Function (OpenAI moderation + classifier), the
// yard-photos bucket, and the pg_cron auction closer.
// Test users come from scripts/e2e-dev-phase9.sql (setup). Two parts:
//   node --env-file=.env scripts/e2e-dev-phase9.mjs 1    # everything up to the auction's last minutes
//   (run the "between" SQL from e2e-dev-phase9.sql: auction end → now + 1 minute)
//   node --env-file=.env scripts/e2e-dev-phase9.mjs 2    # anti-sniping, pg_cron close, cleanup
//   node --env-file=.env scripts/e2e-dev-phase9.mjs clean  # delete every e2e listing + photo (API)
import { readFileSync, writeFileSync } from 'node:fs';

import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY');
if (!url.includes('vewkyqyamwawyxflxiln'))
  throw new Error('Refusing to run against anything but DEV');

const PART = process.argv[2] ?? '1';
const STATE = '/tmp/e2e-dev-phase9-state.json';
const PASSWORD = 'E2eTestPass2026';
const CSU = { latitude: 39.716727, longitude: -83.879095 };
const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok: Boolean(ok), label });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const offset = (p, north, east) => ({
  latitude: p.latitude + north / 111_320,
  longitude: p.longitude + east / (111_320 * Math.cos((p.latitude * Math.PI) / 180)),
});

async function signIn(email) {
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return { client, user: data.user, token: data.session.access_token };
}

const ana = await signIn('e2e-ana.csu@centralstate.edu'); // student
const ben = await signIn('e2e-ben.csu@centralstate.edu'); // student
const fay = await signIn('e2e-fay@centralstate.edu'); // faculty (school seller)
const dean = await signIn('e2e-dean@centralstate.edu'); // staff + University Admin
const mo = await signIn('e2e-mo.csu@centralstate.edu'); // Active Member
const al = await signIn('e2e-al@example.com'); // alumni
const ari = await signIn('e2e-ari@example.com'); // Active Alum

const { data: me } = await ana.client
  .from('profiles')
  .select('university_id')
  .eq('id', ana.user.id)
  .single();
const uni = me.university_id;
const { data: cats } = await ana.client.from('yard_categories').select('id, slug, kind');
const cat = (slug) => cats.find((c) => c.slug === slug)?.id;

async function submit(who, listingId) {
  const res = await fetch(`${url}/functions/v1/yard-submit`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${who.token}`,
      apikey: key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ listing_id: listingId }),
  });
  return { status: res.status, body: await res.json() };
}
async function upload(who, listing, file) {
  const path = `${listing.university_id}/${listing.id}/${Date.now()}-${file}`;
  const body = readFileSync(new URL(`./fixtures/yard/${file}`, import.meta.url));
  const { error } = await who.client.storage
    .from('yard-photos')
    .upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error(`upload ${file}: ${error.message}`);
  return path;
}
async function newListing(who, columns, photos = []) {
  const { data, error } = await who.client
    .from('yard_listings')
    .insert({ seller_id: who.user.id, university_id: uni, ...columns })
    .select('*')
    .single();
  if (error) throw new Error(`insert ${columns.title}: ${error.message}`);
  if (photos.length) {
    const paths = [];
    for (const f of photos) paths.push(await upload(who, data, f));
    const { error: upErr } = await who.client
      .from('yard_listings')
      .update({ photo_paths: paths })
      .eq('id', data.id);
    if (upErr) throw new Error(`photo_paths: ${upErr.message}`);
    data.photo_paths = paths;
  }
  return data;
}
const browse = async (who, args = {}) => {
  const { data, error } = await who.client.rpc('yard_browse', args);
  if (error) throw new Error(`browse: ${error.message}`);
  return data;
};
const visible = async (who, id) => (await browse(who, { p_limit: 50 })).some((r) => r.id === id);
const status = async (who, id) =>
  (await who.client.from('yard_listings').select('status').eq('id', id).maybeSingle()).data?.status;
async function deleteListing(who, id) {
  const { data: row } = await who.client
    .from('yard_listings')
    .select('photo_paths, status')
    .eq('id', id)
    .maybeSingle();
  if (!row) return;
  if (['active', 'reserved', 'pending_review'].includes(row.status)) {
    await who.client.rpc('yard_withdraw_listing', { p_listing_id: id });
  }
  if (row.photo_paths.length) {
    const { error } = await who.client.storage.from('yard-photos').remove(row.photo_paths);
    if (error) console.log(`  photo remove ${id}: ${error.message}`);
  }
  const { error } = await who.client.from('yard_listings').delete().eq('id', id);
  if (error) console.log(`  delete ${id}: ${error.message}`);
}

if (PART === '1') {
  const created = [];
  // --- Limits and reference data
  const { data: limits } = await ana.client.rpc('yard_limits');
  check(
    limits?.[0]?.max_photos === 4 && limits[0].report_hide_threshold === 3,
    'yard_limits() is readable',
  );
  check(cats.length === 36, 'Members see the 36 shared categories', String(cats.length));

  // --- Suggested meetup spots (optional quick picks) and the campus boundary (§21)
  const at = offset(CSU, 120, 80);
  const { data: spot, error: spotErr } = await dean.client
    .from('yard_meetup_spots')
    .insert({
      university_id: uni,
      name: 'E2E Student Center entrance',
      details: 'Lit, staffed desk',
      ...at,
      radius_m: 50,
    })
    .select('*')
    .single();
  check(
    !spotErr && spot,
    'A University Admin adds a suggested meetup spot on campus',
    spotErr?.message,
  );
  const far = offset(CSU, 5000, 0);
  const { error: farErr } = await dean.client
    .from('yard_meetup_spots')
    .insert({ university_id: uni, name: 'E2E Too far', ...far, radius_m: 50 });
  check(
    farErr && /on campus/.test(farErr.message),
    'Spots outside the campus boundary are refused',
    farErr?.message,
  );
  const { error: anaSpotErr } = await ana.client
    .from('yard_meetup_spots')
    .insert({ university_id: uni, name: 'E2E Student spot', ...at, radius_m: 50 });
  check(anaSpotErr, 'Students can’t add meetup spots');
  const { error: bErr } = await ana.client.rpc('yard_set_campus_boundary', { p_meters: 3000 });
  check(bErr, 'Students can’t change the campus boundary');
  const { data: bOk, error: bOkErr } = await dean.client.rpc('yard_set_campus_boundary', {
    p_meters: 2000,
  });
  check(!bOkErr && bOk === 2000, 'Admins set the campus boundary', bOkErr?.message);

  // --- A normal sale through the real Edge Function (text + photo checks)
  const book = await newListing(
    ana,
    {
      kind: 'item',
      exchange_type: 'sell',
      category_id: cat('textbooks'),
      title: 'E2E Calculus textbook',
      description: 'Eighth edition, a few highlights in chapter 3. Great for MTH 1610.',
      condition: 'good',
      price_cents: 2500,
      meetup_spot_id: spot?.id ?? null,
    },
    ['textbook.jpg'],
  );
  created.push([ana, book.id]);
  check(
    book.status === 'draft' && book.seller_kind === 'member',
    'New listings start as drafts (member seller)',
  );
  const { error: otherFolder } = await ben.client.storage
    .from('yard-photos')
    .upload(
      `${uni}/${book.id}/evil.jpg`,
      readFileSync(new URL('./fixtures/yard/lamp.jpg', import.meta.url)),
      {
        contentType: 'image/jpeg',
      },
    );
  check(otherFolder, 'Members can’t upload into someone else’s listing folder');
  check(!(await visible(ben, book.id)), 'Drafts are private');
  const sub = await submit(ana, book.id);
  check(
    sub.status === 200 && sub.body.status === 'active',
    'yard-submit publishes a clean listing',
    JSON.stringify(sub.body),
  );
  const { data: bookRow } = await ana.client
    .from('yard_listings')
    .select('screening')
    .eq('id', book.id)
    .single();
  const ai = bookRow.screening?.ai ?? {};
  check(
    ai.available === true && ai.checks?.includes('moderation') && ai.checks?.includes('classifier'),
    'Both automated checks ran (OpenAI moderation + classifier)',
    JSON.stringify(ai),
  );
  check(await visible(ben, book.id), 'Students see live student listings');
  const { data: signed } = await ben.client.storage
    .from('yard-photos')
    .createSignedUrl(book.photo_paths[0], 60);
  check(signed?.signedUrl, 'Viewers can open listing photos (signed URL)');

  // --- Alumni rule: Alumni / Active Alum see school listings only
  check(
    !(await visible(al, book.id)) && !(await visible(ari, book.id)),
    'Alumni and Active Alum don’t see student listings',
  );
  const lamp = await newListing(
    fay,
    {
      kind: 'item',
      exchange_type: 'free',
      category_id: cat('furniture_dorm'),
      title: 'E2E Desk lamp (free)',
      description: 'Office clear-out. Works fine, LED bulb included.',
      condition: 'like_new',
    },
    ['lamp.jpg'],
  );
  created.push([fay, lamp.id]);
  check(lamp.seller_kind === 'school', 'Faculty listings are school listings');
  const subLamp = await submit(fay, lamp.id);
  check(
    subLamp.body.status === 'active',
    'Faculty giveaway published',
    JSON.stringify(subLamp.body),
  );
  check(
    (await visible(al, lamp.id)) && (await visible(ari, lamp.id)),
    'Alumni see school listings',
  );

  // --- Prohibited: rejected with an explanation, appeal → review → removal
  const weed = await newListing(ben, {
    kind: 'service',
    exchange_type: 'service_exchange',
    category_id: cat('haircuts_barbering'),
    title: 'E2E Haircut',
    description: 'Fresh fades and lineups in my dorm, about 40 minutes.',
    trade_preference: 'marijuana',
  });
  created.push([ben, weed.id]);
  const subWeed = await submit(ben, weed.id);
  check(
    subWeed.body.status === 'rejected' &&
      /doesn't allow|doesn’t allow/.test(subWeed.body.message ?? ''),
    '“Haircut — trade for marijuana” is rejected with an explanation',
    JSON.stringify(subWeed.body),
  );
  const { data: appealed, error: apErr } = await ben.client.rpc('yard_appeal_listing', {
    p_listing_id: weed.id,
    p_note: 'It was a joke, please let it through.',
  });
  check(!apErr && appealed === 'pending_review', 'Sellers can appeal once', apErr?.message);
  const { data: queue1 } = await dean.client.rpc('yard_review_queue');
  check(
    queue1?.some((q) => q.listing_id === weed.id && q.queue_reason === 'appeal'),
    'The appeal is in the admin queue',
  );
  const { error: modErr } = await dean.client.rpc('yard_moderate_listing', {
    p_listing_id: weed.id,
    p_action: 'remove',
    p_note: 'Trading for drugs isn’t allowed.',
  });
  check(
    !modErr && (await status(ben, weed.id)) === 'removed',
    'The admin removes it with a note',
    modErr?.message,
  );

  // --- Meaning-based classification (no banned word in the text)
  const laptop = await newListing(
    mo,
    {
      kind: 'item',
      exchange_type: 'sell',
      category_id: cat('electronics'),
      title: 'E2E Laptop cheap',
      description:
        'My roommate’s MacBook. He doesn’t know I’m selling it, so it has to be gone before he’s back Friday.',
      condition: 'good',
      price_cents: 8000,
    },
    ['fridge.jpg'],
  );
  created.push([mo, laptop.id]);
  const subLaptop = await submit(mo, laptop.id);
  check(
    subLaptop.body.status !== 'active',
    'A listing that describes stolen goods isn’t published',
    JSON.stringify(subLaptop.body),
  );

  // --- No false positives on ordinary listings (auctions, services, trades)
  for (const [who, cols] of [
    [
      ben,
      {
        kind: 'service',
        exchange_type: 'sell',
        category_id: cat('tutoring'),
        title: 'E2E Calculus tutoring',
        description: 'One-on-one help for MTH 1610, $20 an hour in the library.',
        price_cents: 2000,
      },
    ],
    [
      ana,
      {
        kind: 'service',
        exchange_type: 'service_exchange',
        category_id: cat('haircuts_barbering'),
        title: 'E2E Haircut swap',
        description: 'Fades and lineups, about 40 minutes.',
        trade_preference: 'graphic design for my barber page',
      },
    ],
    [
      fay,
      {
        kind: 'service',
        exchange_type: 'auction',
        category_id: cat('photography'),
        title: 'E2E Portrait session auction',
        description: 'Thirty-minute outdoor portrait session on the quad.',
        opening_bid_cents: 1000,
        auction_ends_at: new Date(Date.now() + 26 * 3600_000).toISOString(),
      },
    ],
  ]) {
    const l = await newListing(who, cols);
    created.push([who, l.id]);
    const r = await submit(who, l.id);
    check(
      r.body.status === 'active',
      `Ordinary listing published: ${cols.title}`,
      JSON.stringify(r.body),
    );
  }

  // --- Buying: request → accept with a safe spot and time → I'm at the spot → done
  const { error: dmErr } = await ben.client.rpc('yard_make_offer', {
    p_listing_id: book.id,
    p_offer_text: 'text me 555-1234',
  });
  check(dmErr, 'Purchase requests can’t carry messages (no DMs)');
  const { data: offerId, error: offErr } = await ben.client.rpc('yard_make_offer', {
    p_listing_id: book.id,
  });
  check(!offErr && offerId, 'Ben requests to buy the textbook', offErr?.message);
  const { error: dupErr } = await ben.client.rpc('yard_make_offer', { p_listing_id: book.id });
  check(dupErr, 'One open offer per listing');
  const { error: selfErr } = await ana.client.rpc('yard_make_offer', { p_listing_id: book.id });
  check(selfErr, 'Sellers can’t make offers on their own listing');
  const { data: offers } = await ana.client.rpc('yard_listing_offers', { p_listing_id: book.id });
  check(offers?.length === 1 && offers[0].buyer_name === 'E2E Ben', 'The seller sees the request');
  const meetAt = new Date(Date.now() + 15 * 60_000).toISOString();
  const { error: noSpot } = await ana.client.rpc('yard_respond_offer', {
    p_offer_id: offerId,
    p_accept: true,
    p_meetup_at: meetAt,
  });
  check(
    noSpot && /Drop a pin/.test(noSpot.message),
    'Accepting needs a meetup pin or a suggested spot',
    noSpot?.message,
  );
  const { error: farPin } = await ana.client.rpc('yard_respond_offer', {
    p_offer_id: offerId,
    p_accept: true,
    p_meetup_at: meetAt,
    p_meetup_latitude: far.latitude,
    p_meetup_longitude: far.longitude,
    p_meetup_place: 'E2E Off campus cafe',
  });
  check(
    farPin && /must be on campus/.test(farPin.message),
    'The seller’s pin outside the campus boundary is refused',
    farPin?.message,
  );
  const { error: badPlace } = await ana.client.rpc('yard_respond_offer', {
    p_offer_id: offerId,
    p_accept: true,
    p_meetup_at: meetAt,
    p_meetup_latitude: at.latitude,
    p_meetup_longitude: at.longitude,
    p_meetup_place: 'Weed corner',
  });
  check(badPlace, 'A prohibited place name is refused');
  // The seller drops their own pin (no admin spot involved).
  const { data: acc, error: accErr } = await ana.client.rpc('yard_respond_offer', {
    p_offer_id: offerId,
    p_accept: true,
    p_meetup_at: meetAt,
    p_meetup_latitude: at.latitude,
    p_meetup_longitude: at.longitude,
    p_meetup_place: 'E2E Student Center entrance',
    p_meetup_radius_m: 50,
  });
  check(
    !accErr && acc === 'accepted' && (await status(ana, book.id)) === 'reserved',
    'Accepted: meetup planned, listing reserved',
    accErr?.message,
  );
  const { data: o } = await ben.client.rpc('yard_offer', { p_offer_id: offerId });
  check(
    o?.meetup_spot?.name === 'E2E Student Center entrance' && o?.other?.name === 'E2E Ana',
    'The buyer sees the meetup plan',
  );
  const arrive = async (who, p, acc, mocked = false) =>
    (
      await who.client.rpc('yard_arrive', {
        p_offer_id: offerId,
        p_latitude: p.latitude,
        p_longitude: p.longitude,
        p_accuracy_m: acc,
        p_mocked: mocked,
      })
    ).data?.[0];
  check(
    (await arrive(ben, offset(at, 400, 0), 8))?.outcome === 'outside',
    'Geofence: 400 m away (still on campus) is outside the pin',
  );
  const farArrive = await arrive(ben, far, 8);
  check(
    farArrive?.outcome === 'off_campus' &&
      farArrive.distance_m > 4000 &&
      farArrive.radius_m === 2000,
    'Check-in off campus is refused with the distance and the boundary',
    JSON.stringify(farArrive),
  );
  check(
    (await arrive(ana, far, 8))?.outcome === 'off_campus',
    'The seller can’t check in off campus either',
  );
  check(
    (await arrive(ben, at, 80))?.outcome === 'low_accuracy',
    'Geofence: ±80 m is too imprecise',
  );
  check(
    (await arrive(ben, at, 8, true))?.outcome === 'mock_location',
    'Geofence: mock locations are refused',
  );
  check(
    (await arrive(ben, offset(at, 20, 10), 8))?.outcome === 'arrived',
    'Geofence: within 50 m → arrived',
  );
  check(
    (await arrive(mo, at, 8))?.outcome === 'not_found',
    'Outsiders can’t check in to someone’s meetup',
  );
  const { data: n1 } = await ana.client
    .from('notifications')
    .select('title, category, data')
    .eq('category', 'yard');
  check(
    n1?.some(
      (n) =>
        /is at E2E Student Center/.test(n.title) && n.data?.route === `/yard/offers/${offerId}`,
    ),
    'The seller is notified the buyer arrived (yard category, offer route)',
  );
  const { data: done, error: doneErr } = await ana.client.rpc('yard_complete_offer', {
    p_offer_id: offerId,
  });
  check(
    !doneErr && done === 'completed' && (await status(ana, book.id)) === 'completed',
    'The seller marks it done',
    doneErr?.message,
  );

  // --- Trade offer (screened one-liner) and decline
  const fridge = await newListing(
    ana,
    {
      kind: 'item',
      exchange_type: 'trade',
      category_id: cat('kitchen_appliances'),
      title: 'E2E Mini fridge',
      description: '3.1 cu ft, freezer box, moving out of the dorm.',
      condition: 'good',
      trade_preference: 'a microwave or a desk chair',
    },
    ['fridge.jpg'],
  );
  created.push([ana, fridge.id]);
  check((await submit(ana, fridge.id)).body.status === 'active', 'Trade listing published');
  const { error: badTrade } = await ben.client.rpc('yard_make_offer', {
    p_listing_id: fridge.id,
    p_offer_text: 'an ounce of weed',
  });
  check(badTrade, 'Trade offers are screened too');
  const { data: tradeId, error: tErr } = await ben.client.rpc('yard_make_offer', {
    p_listing_id: fridge.id,
    p_offer_text: 'A 900 W microwave, barely used',
  });
  check(!tErr && tradeId, 'Ben sends a trade offer', tErr?.message);
  const { data: dec } = await ana.client.rpc('yard_respond_offer', {
    p_offer_id: tradeId,
    p_accept: false,
  });
  check(
    dec === 'declined' && (await status(ana, fridge.id)) === 'active',
    'Declined; the listing stays live',
  );

  // --- Giveaway: several requests, the giver chooses
  const { data: c1 } = await ana.client.rpc('yard_make_offer', { p_listing_id: lamp.id });
  const { data: c2 } = await ben.client.rpc('yard_make_offer', { p_listing_id: lamp.id });
  check(c1 && c2, 'Two members ask for the free lamp');
  const { data: lampOffers } = await fay.client.rpc('yard_listing_offers', {
    p_listing_id: lamp.id,
  });
  check(
    lampOffers?.every((x) => x.kind === 'claim'),
    'Giveaway requests are claims',
  );
  await fay.client.rpc('yard_respond_offer', {
    p_offer_id: c2,
    p_accept: true,
    p_meetup_spot_id: spot.id,
    p_meetup_at: meetAt,
  });
  await fay.client.rpc('yard_complete_offer', { p_offer_id: c2 });
  const { data: anaClaim } = await ana.client.rpc('yard_offer', { p_offer_id: c1 });
  check(anaClaim?.status === 'declined', 'The other request is declined when it’s given away');

  // --- Reports: 3 different members hide a listing; the admin dismisses
  for (const who of [ben, mo, fay]) {
    const { error } = await who.client.rpc('yard_report_listing', {
      p_listing_id: fridge.id,
      p_reason: 'misleading',
      p_details: 'E2E report',
    });
    if (error) console.log(`  report: ${error.message}`);
  }
  check(!(await visible(ben, fridge.id)), 'Three reports hide the listing');
  const { data: queue2 } = await dean.client.rpc('yard_review_queue');
  check(
    queue2?.some((q) => q.listing_id === fridge.id && q.report_count === 3),
    'It’s in the admin queue with 3 reports',
  );
  await dean.client.rpc('yard_moderate_listing', {
    p_listing_id: fridge.id,
    p_action: 'dismiss',
    p_note: 'Looks fine',
  });
  check(await visible(ben, fridge.id), 'Dismissed: visible again');

  // --- Restrictions
  const { data: rId, error: rErr } = await dean.client.rpc('yard_restrict_member', {
    p_user_id: mo.user.id,
    p_days: 7,
    p_reason: 'E2E pause',
  });
  check(!rErr && rId, 'The admin pauses Mo’s Yard access', rErr?.message);
  const { error: moList } = await mo.client.from('yard_listings').insert({
    seller_id: mo.user.id,
    university_id: uni,
    kind: 'item',
    exchange_type: 'free',
    category_id: cat('other_items'),
    title: 'E2E Paused',
    description: 'Should not be created at all.',
    condition: 'good',
  });
  check(
    moList && /paused/.test(moList.message),
    'Restricted members can’t create listings',
    moList?.message,
  );
  const { error: liftErr } = await dean.client.rpc('yard_lift_restriction', {
    p_restriction_id: rId,
  });
  check(!liftErr, 'The admin lifts it', liftErr?.message);
  const { error: restrictAdmin } = await mo.client.rpc('yard_restrict_member', {
    p_user_id: ben.user.id,
    p_days: 7,
    p_reason: 'nope',
  });
  check(restrictAdmin, 'Members can’t restrict anyone');

  // --- Search (§33)
  const { data: found } = await ben.client.rpc('search_campus', { p_query: 'mini fridge' });
  check(
    found?.some((r) => r.kind === 'yard_listing' && r.id === fridge.id),
    'Campus search finds Yard listings',
  );
  const { data: alFound } = await al.client.rpc('search_campus', { p_query: 'mini fridge' });
  check(!alFound?.some((r) => r.id === fridge.id), 'Search keeps the alumni rule');

  // --- Auction (part 1): bids and validation
  const hoodie = await newListing(
    mo,
    {
      kind: 'item',
      exchange_type: 'auction',
      category_id: cat('clothing_shoes'),
      title: 'E2E CSU hoodie auction',
      description: 'Size L, worn twice. Homecoming edition.',
      condition: 'like_new',
      opening_bid_cents: 1000,
      bid_increment_cents: 100,
      auction_ends_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
    },
    ['hoodie.jpg'],
  );
  check((await submit(mo, hoodie.id)).body.status === 'active', 'Auction published');
  const bid = (who, cents) =>
    who.client.rpc('yard_place_bid', { p_listing_id: hoodie.id, p_amount_cents: cents });
  check((await bid(ana, 900)).error, 'Bids below the opening bid are refused');
  check((await bid(ana, 1050)).error, 'Bids are whole dollars');
  check(!(await bid(ana, 1000)).error, 'Ana opens at $10');
  check((await bid(ana, 1100)).error, 'You can’t outbid yourself');
  check((await bid(ben, 1000)).error, 'Bids must beat the current bid + increment');
  check(!(await bid(ben, 1200)).error, 'Ben bids $12');
  check((await bid(mo, 2000)).error, 'Sellers can’t bid');
  const { data: hb } = await ana.client.rpc('yard_listing_bids', { p_listing_id: hoodie.id });
  check(
    hb?.find((b) => b.amount_cents === 1200)?.bidder_label === 'Bidder 2' &&
      hb.find((b) => b.is_mine),
    'Bidders are anonymous to each other',
  );
  const { error: editBids } = await mo.client
    .from('yard_listings')
    .update({ title: 'E2E changed' })
    .eq('id', hoodie.id);
  check(editBids, 'An auction with bids can’t be edited');

  writeFileSync(
    STATE,
    JSON.stringify({
      created: created.map(([w, id]) => [w.user.email, id]),
      hoodie: hoodie.id,
      spot: spot.id,
    }),
  );
  console.log(`\nAUCTION ${hoodie.id}`);
} else if (PART === 'clean') {
  for (const who of [ana, ben, fay, dean, mo, al, ari]) {
    const { data } = await who.client
      .from('yard_listings')
      .select('id')
      .eq('seller_id', who.user.id);
    for (const r of data ?? []) await deleteListing(who, r.id);
    const { data: left } = await who.client
      .from('yard_listings')
      .select('id, status')
      .eq('seller_id', who.user.id);
    check(
      (left ?? []).every((r) => r.status === 'removed'),
      `${who.user.email}: listings deleted`,
      JSON.stringify(left),
    );
  }
} else {
  const state = JSON.parse(readFileSync(STATE, 'utf8'));
  const byEmail = Object.fromEntries(
    [ana, ben, fay, dean, mo, al, ari].map((w) => [w.user.email, w]),
  );
  const hoodie = state.hoodie;
  const bid = (who, cents) =>
    who.client.rpc('yard_place_bid', { p_listing_id: hoodie, p_amount_cents: cents });
  const { data: h0 } = await ana.client.rpc('yard_listing', { p_listing_id: hoodie });
  const { data: late, error: lateErr } = await bid(ana, 1500);
  check(
    !lateErr && late?.extended === true,
    'A bid in the last 2 minutes extends the auction (anti-sniping)',
    lateErr?.message,
  );
  const { data: h1 } = await ana.client.rpc('yard_listing', { p_listing_id: hoodie });
  check(new Date(h1.auction_ends_at) > new Date(h0.auction_ends_at), 'The end time moved later');
  console.log('  waiting for pg_cron to close the auction…');
  let closed = null;
  for (let i = 0; i < 30 && !closed; i++) {
    await sleep(10_000);
    const { data } = await mo.client
      .from('yard_listings')
      .select('status')
      .eq('id', hoodie)
      .single();
    if (data.status !== 'active') closed = data.status;
  }
  check(
    closed === 'reserved',
    'pg_cron closes the auction; the winner’s item is reserved',
    String(closed),
  );
  const { data: act } = await ana.client.rpc('yard_my_activity');
  const win = act?.find((a) => a.listing_id === hoodie && a.offer_kind === 'auction_win');
  check(
    win?.amount_cents === 1500 && win.offer_status === 'pending',
    'The top bidder (Ana, $15) gets the win',
  );
  const { data: notes } = await ana.client
    .from('notifications')
    .select('title')
    .eq('category', 'yard');
  check(
    notes?.some((n) => /You won/.test(n.title)),
    'The winner is notified',
  );
  check((await bid(ben, 3000)).error, 'No bids after the end');
  const { data: wAcc } = await mo.client.rpc('yard_respond_offer', {
    p_offer_id: win.offer_id,
    p_accept: true,
    p_meetup_spot_id: state.spot,
    p_meetup_at: new Date(Date.now() + 30 * 60_000).toISOString(),
  });
  check(
    wAcc === 'accepted',
    'The seller schedules the winner’s meetup (suggested spot quick pick)',
  );
  // The winner backs out: the auction goes back up for the other bidders.
  const { data: cancelled, error: cancelErr } = await ana.client.rpc('yard_cancel_offer', {
    p_offer_id: win.offer_id,
  });
  check(!cancelErr && cancelled === 'cancelled', 'The winner backs out', cancelErr?.message);
  const { data: h2 } = await mo.client.rpc('yard_listing', { p_listing_id: hoodie });
  const hours = (new Date(h2.auction_ends_at) - Date.now()) / 3600_000;
  check(
    h2.status === 'active' &&
      h2.bid_count === 0 &&
      h2.auction_reopen_count === 1 &&
      hours > 23.5 &&
      hours < 24.1,
    'The auction is back up as a fresh 24-hour auction',
    JSON.stringify({ s: h2.status, b: h2.bid_count, r: h2.auction_reopen_count, hours }),
  );
  const { data: benNotes } = await ben.client
    .from('notifications')
    .select('title, category, data')
    .eq('category', 'yard');
  check(
    benNotes?.some((n) => /Back on auction/.test(n.title) && n.data?.route === `/yard/${hoodie}`),
    'An earlier bidder (Ben) is told it is back so he can bid again',
  );
  const { data: anaNotes } = await ana.client
    .from('notifications')
    .select('title')
    .eq('category', 'yard');
  check(
    !anaNotes?.some((n) => /Back on auction/.test(n.title)),
    'The winner who backed out isn’t invited back',
  );
  const rebid = await bid(ana, 1000);
  check(
    rebid.error && /backed out/.test(rebid.error.message),
    'The winner who backed out can’t bid again',
    rebid.error?.message,
  );
  const { data: h3 } = await ana.client.rpc('yard_listing', { p_listing_id: hoodie });
  check(h3.viewer.barred === true, 'The listing tells Ana she is barred');
  check(!(await bid(ben, 1000)).error, 'Ben can bid again on the reopened auction');

  // --- Cleanup through the API (photos first)
  for (const [email, id] of [...state.created, ['e2e-mo.csu@centralstate.edu', hoodie]]) {
    await deleteListing(byEmail[email], id);
  }
  // Removed listings: the photos were deleted by the moderator flow; check nothing is left that we can see.
  // Only the e2e listings: DEMO screenshot listings may be on DEV at the same time.
  const { data: leftAna } = await ana.client
    .from('yard_listings')
    .select('id, title')
    .like('title', 'E2E %');
  check((leftAna ?? []).length === 0, 'The e2e listings are gone', JSON.stringify(leftAna));
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed (part ${PART})`);
if (failed.length) process.exit(1);
