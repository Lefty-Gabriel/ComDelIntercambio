create table courses.hotmart_offers (
  course_id uuid primary key references courses.courses(id) on delete cascade,
  product_ucode text not null,
  offer_code text not null,
  checkout_url text not null,
  duration_days integer not null check (duration_days between 1 and 3650),
  enabled boolean not null default false,
  unique (product_ucode, offer_code)
);

create table courses.hotmart_orders (
  transaction_code text primary key,
  product_ucode text not null,
  offer_code text,
  course_id uuid references courses.courses(id) on delete set null,
  student_id uuid references iam.profiles(id) on delete set null,
  expires_at timestamptz,
  state text not null check (state in ('awaiting_account', 'granted', 'manual_access', 'expired', 'revoked')),
  updated_at timestamptz not null default now()
);

create index hotmart_orders_by_course on courses.hotmart_orders (course_id, student_id, state);

alter table courses.hotmart_offers enable row level security;
alter table courses.hotmart_orders enable row level security;
revoke all on courses.hotmart_offers, courses.hotmart_orders from public, anon, authenticated;
grant select, insert, update on courses.hotmart_offers, courses.hotmart_orders to service_role;

alter table courses.enrollments add column hotmart_managed boolean not null default false;

-- A staff edit takes precedence over the payment that originally created access.
create function courses.release_hotmart_management() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.hotmart_managed := false;
  return new;
end;
$$;

create trigger release_hotmart_management
before update of granted_by on courses.enrollments
for each row when (old.hotmart_managed and new.granted_by is not null)
execute function courses.release_hotmart_management();

create function courses.hotmart_catalog(p_student_id uuid)
returns table(course_id uuid, title text, description text, checkout_url text, duration_days integer)
language sql stable set search_path = '' as $$
  select o.course_id, c.title, c.description, o.checkout_url, o.duration_days
  from courses.hotmart_offers o join courses.courses c on c.id = o.course_id
  where o.enabled and not exists (
    select 1 from courses.enrollments e
    where e.course_id = o.course_id and e.student_id = p_student_id
      and (not e.hotmart_managed or (e.status = 'active' and e.expires_at > now()))
  )
  order by c.title, c.id;
$$;

create function courses.process_hotmart_order(
  p_transaction text, p_product text, p_offer text, p_action text,
  p_buyer_email text, p_approved_at timestamptz
) returns void language plpgsql security definer set search_path = '' as $$
declare
  current_order courses.hotmart_orders%rowtype;
  matching_students uuid[];
  student_id_match uuid;
  new_expiry timestamptz;
  decision text;
begin
  if p_action = 'approve' then
    insert into courses.hotmart_orders (transaction_code, product_ucode, offer_code, course_id, expires_at, state)
    select p_transaction, p_product, p_offer, o.course_id, p_approved_at + o.duration_days * interval '24 hours', 'awaiting_account'
    from courses.hotmart_offers o
    where o.product_ucode = p_product and o.offer_code = p_offer
    on conflict (transaction_code) do nothing;
  elsif p_action = 'revoke' then
    -- A reversal can arrive first and may omit the offer code.
    insert into courses.hotmart_orders (transaction_code, product_ucode, state)
    select p_transaction, p_product, 'revoked'
    where exists (select 1 from courses.hotmart_offers o where o.product_ucode = p_product)
    on conflict (transaction_code) do nothing;
  else
    return;
  end if;

  select * into current_order from courses.hotmart_orders
  where transaction_code = p_transaction for update;
  if not found or current_order.product_ucode <> p_product or current_order.state = 'revoked' then
    return;
  end if;

  if p_action = 'revoke' then
    update courses.hotmart_orders set state = 'revoked', updated_at = now()
    where transaction_code = p_transaction;

    -- Serialize changes to one enrollment across different valid purchases.
    perform 1 from courses.enrollments e
    where e.course_id = current_order.course_id and e.student_id = current_order.student_id
      and e.hotmart_managed for update;
    if found then
      select max(o.expires_at) into new_expiry from courses.hotmart_orders o
      where o.course_id = current_order.course_id and o.student_id = current_order.student_id
        and o.state = 'granted' and o.expires_at > now();
      update courses.enrollments
      set status = case when new_expiry is null then 'suspended' else 'active' end,
          expires_at = coalesce(new_expiry, now())
      where course_id = current_order.course_id and student_id = current_order.student_id;
    end if;
    return;
  end if;

  if current_order.state <> 'awaiting_account' or current_order.course_id is null
    or current_order.offer_code is distinct from p_offer then
    return;
  end if;
  if current_order.expires_at <= now() then
    update courses.hotmart_orders set state = 'expired', updated_at = now()
    where transaction_code = p_transaction;
    return;
  end if;

  select array(
    select p.id from auth.users u join iam.profiles p on p.id = u.id
    where lower(u.email) = p_buyer_email and lower(p.email) = p_buyer_email
      and u.email_confirmed_at is not null and p.role = 'estudiante'
    limit 2
  ) into matching_students;
  if cardinality(matching_students) <> 1 then
    return;
  end if;
  student_id_match := matching_students[1];

  insert into courses.enrollments (course_id, student_id, expires_at, hotmart_managed)
  values (current_order.course_id, student_id_match, current_order.expires_at, true)
  on conflict (course_id, student_id) do nothing;

  update courses.enrollments
  set status = 'active', expires_at = greatest(expires_at, current_order.expires_at)
  where course_id = current_order.course_id and student_id = student_id_match and hotmart_managed;
  decision := case when found then 'granted' else 'manual_access' end;

  update courses.hotmart_orders set student_id = student_id_match, state = decision, updated_at = now()
  where transaction_code = p_transaction;
end;
$$;

revoke all on function courses.release_hotmart_management() from public, anon, authenticated;
revoke all on function courses.hotmart_catalog(uuid) from public, anon, authenticated;
revoke all on function courses.process_hotmart_order(text, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function courses.hotmart_catalog(uuid) to service_role;
grant execute on function courses.process_hotmart_order(text, text, text, text, text, timestamptz) to service_role;

notify pgrst, 'reload schema';
