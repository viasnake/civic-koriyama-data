create index if not exists idx_rss_entries_latest on rss_entries(coalesce(published_at, fetched_at) desc, id asc);
