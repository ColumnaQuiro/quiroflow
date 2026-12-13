-- Readings: a cover photo OR a cover video, and videos inside the text
-- (canvas «Ajustes 8 · Contenido clínico»).
--
-- A video in the text is a block, {"type": "video", "url": ...} for a
-- YouTube or Vimeo link or {"type": "video", "path": ...} for the clinic's
-- own upload in learn-media (utils/learnContent.ts).
--
-- learn_articles.video_url / media_path stay, and are still written, the
-- way `body` stays for `content`: app versions already on phones read only
-- those and drop a block they do not know. They now hold the cover video,
-- or, beside a cover photo, a copy of the first video in the text. The
-- readers that know blocks do not draw a copy twice (learnLegacyVideo).
--
-- So an article that had both a cover photo and a video gets its video as
-- the first block of its text -- in every language that has its own text --
-- and keeps the columns. One with a video and no photo needs nothing: its
-- video is its cover now. An article written before blocks has its text
-- only in `body`; it is turned into paragraphs first, as the readers do
-- (learnContentFromBody), so the video does not replace the words.
--
-- Compatible with the code deployed: it reads content through
-- normalizeLearnContent, which skips a type it does not know, and it reads
-- the video columns, which are unchanged.

-- An uploaded video in the text is an object the patient may sign too.
create or replace function public.learn_articles_collect_assets()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  select coalesce(array_agg(distinct p order by p), '{}')
  into new.asset_paths
  from (
    select new.media_path as p
    union all
    select new.cover_path
    union all
    select b ->> 'path'
    from jsonb_array_elements(case when jsonb_typeof(new.content) = 'array' then new.content else '[]'::jsonb end) b
    where b ->> 'type' in ('image', 'video')
    union all
    select b ->> 'path'
    from jsonb_each(case when jsonb_typeof(new.translations) = 'object' then new.translations else '{}'::jsonb end) tr,
         jsonb_array_elements(case when jsonb_typeof(tr.value -> 'content') = 'array' then tr.value -> 'content' else '[]'::jsonb end) b
    where b ->> 'type' in ('image', 'video')
  ) x
  where p is not null and p like new.account_id::text || '/%';
  return new;
end;
$$;

with legacy as (
  select
    a.id,
    (case when a.media_path is not null
       then jsonb_build_array(jsonb_build_object('id', 'vm' || left(md5(a.id::text), 6), 'type', 'video', 'path', a.media_path))
       else '[]'::jsonb end)
    || (case when nullif(btrim(a.video_url), '') is not null
       then jsonb_build_array(jsonb_build_object('id', 'vu' || left(md5(a.id::text), 6), 'type', 'video', 'url', btrim(a.video_url)))
       else '[]'::jsonb end) as videos,
    case when jsonb_array_length(a.content) > 0 then a.content
    else coalesce((
      select jsonb_agg(jsonb_build_object('id', 'b' || ord, 'type', 'paragraph', 'runs', jsonb_build_array(jsonb_build_object('text', btrim(part)))) order by ord)
      from regexp_split_to_table(coalesce(a.body, ''), E'\\n\\s*\\n') with ordinality as t(part, ord)
      where btrim(part) <> ''
    ), '[]'::jsonb) end as content
  from public.learn_articles a
  where a.cover_path is not null
    and (a.media_path is not null or nullif(btrim(a.video_url), '') is not null)
    and not exists (select 1 from jsonb_array_elements(a.content) b where b ->> 'type' = 'video')
)
update public.learn_articles a
set content = l.videos || l.content,
    translations = (
      select coalesce(jsonb_object_agg(
        e.key,
        case when jsonb_typeof(e.value -> 'content') = 'array' and jsonb_array_length(e.value -> 'content') > 0
             then jsonb_set(e.value, '{content}', l.videos || (e.value -> 'content'))
             else e.value end
      ), '{}'::jsonb)
      from jsonb_each(a.translations) e
    )
from legacy l
where a.id = l.id;
