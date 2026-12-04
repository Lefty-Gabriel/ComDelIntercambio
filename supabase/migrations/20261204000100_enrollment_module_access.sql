-- NULL preserves all module access. An explicit list grants only those modules.
alter table courses.enrollments add column allowed_module_ids uuid[];

-- Append the new field without changing the existing view column order.
create or replace view courses.active_enrollments with (security_invoker = true) as
select e.id, e.course_id, e.student_id, e.granted_by, e.status, e.created_at,
       e.access_type, e.expires_at,
       e.access_type in ('full', 'content') as can_view_content,
       e.access_type in ('full', 'live') as can_join_live,
       e.access_type in ('full', 'content') as can_view_recordings,
       e.allowed_module_ids
from courses.enrollments e
where e.status = 'active' and (e.expires_at is null or e.expires_at > now());

-- With individual module access, only recordings from authorized published lessons
-- are available. Existing course-wide access still includes standalone recordings.
create function courses.enrollment_allows_recording(
  p_course_id uuid, p_video_id uuid, p_module_ids uuid[]
) returns boolean
language sql stable set search_path = '' as $$
  select p_module_ids is null or exists (
    select 1
    from courses.lessons l
    join courses.course_modules m on m.id = l.module_id
    where l.video_id = p_video_id and l.is_published
      and m.course_id = p_course_id and m.id = any(p_module_ids)
  );
$$;

create function courses.student_recordings(p_student_id uuid, p_recording_id uuid default null)
returns setof video.videos
language sql stable set search_path = '' as $$
  select v.*
  from video.videos v
  join courses.active_enrollments e on e.course_id = v.course_id
  where e.student_id = p_student_id and e.can_view_recordings
    and ((p_recording_id is null and v.status = 'ready') or v.id = p_recording_id)
    and courses.enrollment_allows_recording(v.course_id, v.id, e.allowed_module_ids);
$$;

revoke all on function courses.enrollment_allows_recording(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function courses.student_recordings(uuid, uuid) from public, anon, authenticated;
grant execute on function courses.enrollment_allows_recording(uuid, uuid, uuid[]) to service_role;
grant execute on function courses.student_recordings(uuid, uuid) to service_role;

-- Apply permissions before the academic feed's limit, retaining the existing wrappers
-- for support, community, live reminders and lesson answers.
create or replace function courses.academic_notification_feed(p_user_id uuid)
returns table (id text, type text, course_id uuid, title text, description text, occurred_at timestamptz, is_read boolean)
language sql stable set search_path = '' as $$
 with me as (
  select p.id, p.role from iam.profiles p where p.id = p_user_id and p.role in ('admin','mentor','estudiante')
 ), accessible as (
  select c.id,
   (me.role <> 'estudiante' or e.can_view_content) as content,
   (me.role <> 'estudiante' or e.can_join_live) as live,
   case when me.role = 'estudiante' then e.allowed_module_ids end as module_ids
  from courses.courses c
  cross join me
  left join courses.active_enrollments e on e.course_id = c.id and e.student_id = me.id
  where me.role = 'admin' or (me.role = 'mentor' and c.docente_id = me.id)
     or (me.role = 'estudiante' and e.id is not null)
 ), feed as (
  select 'live:' || s.id::text as id, 'live'::text as type, s.course_id, s.title, 'Nueva clase: ' || c.title as description, s.created_at as occurred_at
   from video.live_sessions s join courses.courses c on c.id = s.course_id join accessible a on a.id = s.course_id and a.live
  union all
  select 'video:' || v.id::text, 'replay', v.course_id, v.title, 'Grabacion disponible: ' || c.title, v.updated_at
   from video.videos v join courses.courses c on c.id = v.course_id join accessible a on a.id = v.course_id and a.content
   where v.status = 'ready' and courses.enrollment_allows_recording(v.course_id, v.id, a.module_ids)
  union all
  select 'lesson:' || l.id::text, 'content', m.course_id, l.title, 'Leccion publicada: ' || c.title, l.updated_at
   from courses.lessons l join courses.course_modules m on m.id = l.module_id join courses.courses c on c.id = m.course_id join accessible a on a.id = m.course_id and a.content
   where l.is_published and (a.module_ids is null or m.id = any(a.module_ids))
  union all
  select 'resource:' || r.id::text, 'resource', m.course_id, r.title, 'Nuevo material: ' || c.title, r.created_at
   from courses.lesson_resources r join courses.lessons l on l.id = r.lesson_id join courses.course_modules m on m.id = l.module_id join courses.courses c on c.id = m.course_id join accessible a on a.id = m.course_id and a.content
   where r.is_published and l.is_published and (a.module_ids is null or m.id = any(a.module_ids))
  union all
  select 'announcement:' || n.id::text, n.kind, n.course_id, n.title, n.body, n.published_at
   from courses.announcements n cross join me
   where n.is_published and n.published_at <= now() and (n.expires_at is null or n.expires_at > now())
    and (n.course_id is null or n.course_id in (select a.id from accessible a))
    and (n.audience = 'all' or me.role = 'estudiante' or me.role = 'admin')
 )
 select f.id, f.type, f.course_id, f.title, f.description, f.occurred_at, (r.notification_id is not null)
 from feed f left join courses.notification_reads r on r.user_id = p_user_id and r.notification_id = f.id
 order by f.occurred_at desc, f.id limit 100;
$$;

create or replace function courses.notification_feed(p_user_id uuid)
returns table(id text,type text,course_id uuid,title text,description text,occurred_at timestamptz,is_read boolean)
language sql stable set search_path='' as $$
 select * from (
  select * from courses.pre_lesson_question_notification_feed(p_user_id)
  union all
  select 'lesson-question:'||q.id::text||':'||l.id::text,'question',c.id,
    'Nueva pregunta de '||coalesce(nullif(p.full_name,''),'un estudiante'),
    c.title||' · '||l.title||': '||left(q.question,160),q.created_at,r.notification_id is not null
  from courses.lesson_questions q
  join courses.lessons l on l.id=q.lesson_id
  join courses.course_modules m on m.id=l.module_id
  join courses.courses c on c.id=m.course_id
  join iam.profiles mentor on mentor.id=p_user_id and mentor.role::text='mentor' and c.docente_id=mentor.id
  join iam.profiles p on p.id=q.student_id
  left join courses.notification_reads r on r.user_id=p_user_id and r.notification_id='lesson-question:'||q.id::text||':'||l.id::text
  where exists(select 1 from courses.active_enrollments e where e.student_id=q.student_id and e.course_id=c.id and e.can_view_content)
  union all
  select 'lesson-answer:'||q.id::text||':'||l.id::text,'answer',c.id,
    'Tu mentor respondió tu pregunta',c.title||' · '||l.title||': '||left(q.mentor_reply,160),coalesce(q.answered_at,q.updated_at),r.notification_id is not null
  from courses.lesson_questions q
  join courses.lessons l on l.id=q.lesson_id
  join courses.course_modules m on m.id=l.module_id
  join courses.courses c on c.id=m.course_id
  join iam.profiles p on p.id=p_user_id and p.role::text='estudiante' and q.student_id=p.id
  left join courses.notification_reads r on r.user_id=p_user_id and r.notification_id='lesson-answer:'||q.id::text||':'||l.id::text
  where l.is_published and q.status::text='answered' and q.mentor_reply is not null
    and exists (
      select 1 from courses.active_enrollments e
      where e.student_id=p_user_id and e.course_id=c.id and e.can_view_content
        and (e.allowed_module_ids is null or m.id = any(e.allowed_module_ids))
    )
 ) feed order by occurred_at desc,id limit 100;
$$;

notify pgrst, 'reload schema';
