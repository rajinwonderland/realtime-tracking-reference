-- Monthly partitions covering a rolling window. Add future months via cron or deploy hooks.
DO $$
DECLARE
  month_start DATE := date_trunc('month', CURRENT_DATE - INTERVAL '1 month')::date;
  month_end DATE;
  partition_name TEXT;
BEGIN
  FOR i IN 0..5 LOOP
    month_end := (month_start + INTERVAL '1 month')::date;
    partition_name := format('telemetry_points_%s', to_char(month_start, 'YYYY_MM'));
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF telemetry_points
       FOR VALUES FROM (%L) TO (%L)',
      partition_name,
      month_start,
      month_end
    );
    month_start := month_end;
  END LOOP;
END $$;
