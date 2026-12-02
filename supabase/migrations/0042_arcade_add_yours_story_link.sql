-- 0042: Insight Arcade Add Yours quests link to the official Add Yours story instead of the
-- @itbinsight profile, so players can tap the sticker straight away. Same set of quests as 0038
-- (every 'arcade-add-yours-*' quest plus Foto dengan Kyubi + Add Yours). Idempotent.

update public.sidequests
set shortcut_url = 'https://www.instagram.com/stories/itbinsight/4040062417261741536?utm_source=ig_story_item_share&hvrq=MTNsanZvcGh4Y2U2dA=='
where slug = 'arcade-foto-kyubi'
   or slug like 'arcade-add-yours-%';
