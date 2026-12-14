-- Link a page_result to the Linear issue a reviewer filed against it.
-- All four columns are nullable: rows created before this migration and
-- any result where no issue has been filed yet keep them NULL.

ALTER TABLE page_results ADD COLUMN linear_issue_id VARCHAR(100);
ALTER TABLE page_results ADD COLUMN linear_issue_identifier VARCHAR(50);
ALTER TABLE page_results ADD COLUMN linear_issue_url TEXT;
ALTER TABLE page_results ADD COLUMN linear_issue_created_at TIMESTAMPTZ;
