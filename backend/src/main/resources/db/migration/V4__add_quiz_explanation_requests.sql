ALTER TABLE tool_quizzes
    ADD COLUMN explanation_requests JSONB NOT NULL DEFAULT '[]'::jsonb;
