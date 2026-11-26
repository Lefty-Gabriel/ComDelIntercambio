-- Allow administrator-defined content types while retaining existing values.
alter table courses.courses drop constraint if exists courses_content_type_check;
alter table courses.courses add constraint courses_content_type_check
  check (char_length(btrim(content_type)) between 1 and 80);
