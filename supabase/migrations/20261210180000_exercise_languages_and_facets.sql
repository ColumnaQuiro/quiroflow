-- The exercise library, filtered and in more than one language (canvas
-- N2KV4a5iDDypWeriN97jZo, 10 Dec 2026).
--
-- region, equipment and level are what the library's filters read. They are
-- the same in every language, so they are columns. Nothing requires them:
-- an exercise without one only fails to match a filter for it.
--
-- name, instructions, media_url and media_path stay what they were: the
-- exercise in its principal language, `language`. `translations` holds the
-- rest, keyed by language code (utils/exerciseTranslations.ts):
--
--   { "pt": { "name": "...", "instructions": "...",
--             "media_url": null, "media_path": null } }
--
-- A translation with no media of its own plays the principal's. Everything
-- that read these columns before reads the same thing now; only the
-- patient's side (usePatientExercises) picks the language it shows.
--
-- A translation's own upload sits in exercise-media like any other, under
-- the clinic's folder, so the bucket's policies already cover it.

alter table public.exercises
  add column region text check (region is null or region in ('neck', 'shoulder', 'back', 'hip', 'leg', 'breathing', 'sleep')),
  add column equipment text check (equipment is null or equipment in ('none', 'mat', 'band', 'ball', 'chair', 'weights', 'roller')),
  add column level text check (level is null or level in ('easy', 'medium', 'hard')),
  add column language text check (language is null or language ~ '^[a-z]{2}$'),
  add column translations jsonb not null default '{}'::jsonb check (jsonb_typeof(translations) = 'object');

-- Copies of the QuiroFlow catalogue already know their zone.
update public.exercises e
set region = v.region
from (values
    ('chin-tuck', 'neck'),
    ('neck-side-bend', 'neck'),
    ('neck-rotation', 'neck'),
    ('anterior-scalene-stretch', 'neck'),
    ('posterior-scalene-stretch', 'neck'),
    ('scapular-retraction', 'shoulder'),
    ('thoracic-extension', 'shoulder'),
    ('wall-angels', 'shoulder'),
    ('pendulum', 'shoulder'),
    ('shoulder-external-rotation', 'shoulder'),
    ('cross-body-stretch', 'shoulder'),
    ('thoracic-extension-roller', 'shoulder'),
    ('doorway-pec-stretch', 'shoulder'),
    ('band-row', 'shoulder'),
    ('face-pull', 'shoulder'),
    ('pnf-shoulder-diagonal', 'shoulder'),
    ('towel-internal-rotation', 'shoulder'),
    ('wall-finger-walk', 'shoulder'),
    ('wall-slide', 'shoulder'),
    ('band-internal-rotation', 'shoulder'),
    ('band-scaption', 'shoulder'),
    ('band-shoulder-extension', 'shoulder'),
    ('band-shoulder-flexion', 'shoulder'),
    ('band-adduction', 'shoulder'),
    ('pnf-contract-relax-er', 'shoulder'),
    ('pnf-contract-relax-ir', 'shoulder'),
    ('pnf-contract-relax-elevation', 'shoulder'),
    ('pnf-shoulder-diagonal-d1', 'shoulder'),
    ('rhythmic-stabilization', 'shoulder'),
    ('serratus-punch', 'shoulder'),
    ('wall-push-up-plus', 'shoulder'),
    ('y-t-w', 'shoulder'),
    ('side-lying-external-rotation', 'shoulder'),
    ('wall-push-up', 'shoulder'),
    ('dumbbell-press', 'shoulder'),
    ('towel-spine-chest-opener', 'shoulder'),
    ('glute-bridge', 'back'),
    ('dead-bug', 'back'),
    ('bird-dog', 'back'),
    ('cat-camel', 'back'),
    ('childs-pose', 'back'),
    ('knee-to-chest', 'back'),
    ('prone-press-up', 'back'),
    ('forearm-plank', 'back'),
    ('side-plank', 'back'),
    ('standing-side-bend', 'back'),
    ('sciatic-nerve-glide', 'back'),
    ('piriformis-stretch', 'hip'),
    ('hip-flexor-stretch', 'hip'),
    ('side-lying-hip-abduction', 'hip'),
    ('clamshell', 'hip'),
    ('hamstring-stretch', 'hip'),
    ('lateral-band-walk', 'hip'),
    ('psoas-activation', 'hip'),
    ('piriformis-ball-release', 'hip'),
    ('hip-pendulum', 'hip'),
    ('sit-to-stand', 'leg'),
    ('heel-slides', 'leg'),
    ('straight-leg-raise', 'leg'),
    ('step-up', 'leg'),
    ('standing-quad-stretch', 'leg'),
    ('calf-raise', 'leg'),
    ('calf-stretch', 'leg'),
    ('single-leg-balance', 'leg'),
    ('peroneal-nerve-glide', 'leg'),
    ('lateral-costal-breathing', 'breathing'),
    ('breathing-4-7-8', 'breathing')
) as v(slug, region)
where e.starter_key = v.slug and e.region is null;

-- What each existing exercise was written in: the language of whoever
-- wrote it, which is the language the form was in when they did. Rows
-- nobody is recorded against (imports) were written in Spanish: both
-- importers so far brought Spanish clinics.
update public.exercises e
set language = coalesce(
  (select tm.language_preference from public.team_members tm where tm.id = e.created_by and tm.language_preference ~ '^[a-z]{2}$'),
  'es'
)
where e.language is null;
