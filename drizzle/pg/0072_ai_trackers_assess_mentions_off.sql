-- 0062 added ai_trackers.assess_mentions defaulting on, so existing trackers' scheduled runs
-- started paying for mention assessment without opting in. Turn it off for the trackers that
-- exist now; new trackers still default on.
UPDATE "ai_trackers" SET "assess_mentions" = false;
