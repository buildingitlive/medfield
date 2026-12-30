-- ============================================================
-- MedField — send daily, weekly and monthly campaigns
--
-- Optional. Run in the Supabase SQL Editor after initial_schema.
-- Safe to run more than once. Without it, repeating campaigns can be
-- created in the admin app but are never sent.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Sends each active repeating campaign once its time (India time) has passed.
CREATE OR REPLACE FUNCTION public.send_due_campaigns()
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_campaign public.campaigns%ROWTYPE;
  v_now TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  v_due TIMESTAMP;
  v_last DATE;
  v_sent INTEGER := 0;
BEGIN
  FOR v_campaign IN
    SELECT * FROM public.campaigns
    WHERE is_active AND loop_type <> 'none' AND send_time ~ '^([01]\d|2[0-3]):[0-5]\d'
    FOR UPDATE SKIP LOCKED
  LOOP
    v_due := v_now::date + v_campaign.send_time::time;
    v_last := (v_campaign.last_sent_at AT TIME ZONE 'Asia/Kolkata')::date;

    CONTINUE WHEN v_now < v_due;
    -- A new campaign waits for its first send time after it was created
    CONTINUE WHEN v_last IS NULL
      AND (v_campaign.created_at AT TIME ZONE 'Asia/Kolkata') > v_due;
    CONTINUE WHEN v_last IS NOT NULL AND v_now::date < (CASE v_campaign.loop_type
      WHEN 'daily' THEN v_last + INTERVAL '1 day'
      WHEN 'weekly' THEN v_last + INTERVAL '7 days'
      ELSE v_last + INTERVAL '1 month'
    END)::date;

    INSERT INTO public.notifications (recipient_type, title, description, type, link)
    VALUES (v_campaign.audience, v_campaign.title, v_campaign.description, 'campaign', v_campaign.link);
    UPDATE public.campaigns SET last_sent_at = now() WHERE id = v_campaign.id;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END;
$$;

REVOKE ALL ON FUNCTION public.send_due_campaigns() FROM PUBLIC, anon, authenticated;

-- Check every five minutes. Scheduling the same name again replaces the job.
SELECT cron.schedule('send-due-campaigns', '*/5 * * * *', 'SELECT public.send_due_campaigns()');
