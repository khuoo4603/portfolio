DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM tool_quizzes q
        LEFT JOIN tool_quiz_subjects s ON s.id = q.subject_id AND s.account_id = q.account_id
        WHERE q.subject_id IS NOT NULL AND s.id IS NULL
    ) THEN
        RAISE EXCEPTION 'Quiz subject ownership mismatch';
    END IF;
END $$;

ALTER TABLE tool_quiz_subjects ADD COLUMN hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tool_quiz_subjects ADD CONSTRAINT uq_quiz_subject_owner_id UNIQUE (account_id, id);
ALTER TABLE tool_quizzes DROP CONSTRAINT fk_tool_quizzes_subject;
ALTER TABLE tool_quizzes ADD CONSTRAINT fk_tool_quizzes_subject
    FOREIGN KEY (account_id, subject_id) REFERENCES tool_quiz_subjects (account_id, id) ON DELETE CASCADE;
CREATE INDEX idx_tool_quizzes_owner_subject ON tool_quizzes (account_id, subject_id);
