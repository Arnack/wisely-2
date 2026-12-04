-- What an expert does: more to pick from. Tutors of subjects other than
-- languages, coaches and consultants get a field of their own, and with it the
-- right words on their pages (lessons and students, or sessions and clients).
--
-- Additive only: every value stored today stays valid. 'it' is kept for the
-- pages that have it and is read as consulting; it is no longer offered.

alter table public.expert_profiles
  drop constraint expert_profiles_field_check,
  add constraint expert_profiles_field_check
    check (field in ('languages', 'tutoring', 'coaching', 'consulting', 'it', 'other'));
