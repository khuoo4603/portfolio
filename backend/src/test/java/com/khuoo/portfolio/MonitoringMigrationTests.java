package com.khuoo.portfolio;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

// Monitoring Fresh Baseline 검증
class MonitoringMigrationTests {

    // V1과 V2 적용 Fresh Database Monitoring Seed 검증
    @Test
    void freshBaselineCreatesRuntimeConfigAndServiceStatus() throws SQLException {
        String schema = "monitoring_upgrade_" + UUID.randomUUID().toString().replace("-", "");
        Flyway versionTwo = flyway(schema, "2");
        assertThat(versionTwo.migrate().migrationsExecuted).isEqualTo(2);

        try (Connection connection = connection(schema); Statement statement = connection.createStatement()) {
            statement.executeUpdate("""
                    INSERT INTO service_status (
                        service_key, status, response_time_ms, http_status, last_checked_at
                    ) VALUES ('PORTFOLIO_BACKEND', 'UP', 42, 200, CURRENT_TIMESTAMP)
                    """);
        }

        assertThat(flyway(schema, null).migrate().migrationsExecuted).isEqualTo(3);

        try (Connection connection = connection(schema); Statement statement = connection.createStatement()) {
            try (ResultSet settings = statement.executeQuery("""
                    SELECT enabled, check_interval_seconds, connect_timeout_ms,
                           request_timeout_ms, retry_delay_ms, max_retries
                    FROM monitoring_settings
                    WHERE id = 1
                    """)) {
                assertThat(settings.next()).isTrue();
                assertThat(settings.getBoolean("enabled")).isTrue();
                assertThat(settings.getInt("check_interval_seconds")).isEqualTo(300);
                assertThat(settings.getInt("connect_timeout_ms")).isEqualTo(2000);
                assertThat(settings.getInt("request_timeout_ms")).isEqualTo(3000);
                assertThat(settings.getInt("retry_delay_ms")).isEqualTo(500);
                assertThat(settings.getInt("max_retries")).isOne();
            }
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> statement.executeUpdate("""
                    INSERT INTO monitoring_settings (
                        id, enabled, check_interval_seconds, connect_timeout_ms,
                        request_timeout_ms, retry_delay_ms, max_retries
                    ) VALUES (2, TRUE, 300, 2000, 3000, 500, 1)
                    """))
                    .isInstanceOf(SQLException.class);
            try (ResultSet targets = statement.executeQuery("""
                    SELECT service_key, health_url, enabled, display_order
                    FROM monitoring_targets
                    ORDER BY display_order ASC
                    """)) {
                assertThat(targets.next()).isTrue();
                assertThat(targets.getString("service_key")).isEqualTo("PORTFOLIO_FRONTEND");
                assertThat(targets.getString("health_url")).isEqualTo("http://frontend:3000/healthz");
                assertThat(targets.getBoolean("enabled")).isTrue();
                assertThat(targets.getInt("display_order")).isOne();
                assertThat(targets.next()).isTrue();
                assertThat(targets.getString("service_key")).isEqualTo("PORTFOLIO_BACKEND");
                assertThat(targets.getString("health_url")).isEqualTo("http://backend:8080/actuator/health");
                for (int index = 0; index < 4; index++) {
                    assertThat(targets.next()).isTrue();
                    assertThat(targets.getString("health_url")).isNull();
                    assertThat(targets.getBoolean("enabled")).isFalse();
                }
                assertThat(targets.next()).isFalse();
            }
            try (ResultSet status = statement.executeQuery("""
                    SELECT status, response_time_ms, http_status
                    FROM service_status
                    WHERE service_key = 'PORTFOLIO_BACKEND'
                    """)) {
                assertThat(status.next()).isTrue();
                assertThat(status.getString("status")).isEqualTo("UP");
                assertThat(status.getInt("response_time_ms")).isEqualTo(42);
                assertThat(status.getInt("http_status")).isEqualTo(200);
            }
        }

        assertThat(flyway(schema, null).migrate().migrationsExecuted).isZero();
    }

    // V4 데이터의 보존 및 계정 불일치 마이그레이션 거부 검증
    @Test
    void quizSubjectUpgradePreservesDataAndRejectsCrossAccount() throws SQLException {
        String schema = "quiz_upgrade_" + UUID.randomUUID().toString().replace("-", "");
        flyway(schema, "4").migrate();
        try (Connection connection = connection(schema); Statement statement = connection.createStatement()) {
            statement.executeUpdate("INSERT INTO tool_quiz_subjects (id, account_id, name) VALUES (1, 10, 'subject')");
            statement.executeUpdate("INSERT INTO tool_quizzes (id, account_id, title, quiz_json, response_json, explanation_requests, subject_id) VALUES (1, 10, 'quiz', '{}', '{\"1\":\"A\"}', '[1]', 1)");
            statement.executeUpdate("INSERT INTO tool_quizzes (id, account_id, title, quiz_json, subject_id) VALUES (2, 20, 'foreign', '{}', 1)");
        }
        assertThatThrownBy(() -> flyway(schema, null).migrate()).isInstanceOf(org.flywaydb.core.api.FlywayException.class);
        try (Connection connection = connection(schema); Statement statement = connection.createStatement()) {
            try (ResultSet rows = statement.executeQuery("SELECT count(*) FROM tool_quizzes")) {
                rows.next();
                assertThat(rows.getInt(1)).isEqualTo(2);
            }
            statement.executeUpdate("DELETE FROM tool_quizzes WHERE id = 2");
        }
        assertThat(flyway(schema, null).migrate().migrationsExecuted).isOne();
        try (Connection connection = connection(schema); Statement statement = connection.createStatement();
             ResultSet rows = statement.executeQuery("SELECT s.hidden, q.subject_id, q.response_json->>'1', q.explanation_requests::text FROM tool_quiz_subjects s JOIN tool_quizzes q ON q.subject_id=s.id")) {
            assertThat(rows.next()).isTrue();
            assertThat(rows.getBoolean(1)).isFalse();
            assertThat(rows.getLong(2)).isEqualTo(1);
            assertThat(rows.getString(3)).isEqualTo("A");
            assertThat(rows.getString(4)).isEqualTo("[1]");
        }
    }

    private Flyway flyway(String schema, String target) {
        var configuration = Flyway.configure()
                .dataSource(
                        PostgresIntegrationTest.postgres.getJdbcUrl(),
                        PostgresIntegrationTest.postgres.getUsername(),
                        PostgresIntegrationTest.postgres.getPassword()
                )
                .schemas(schema)
                .defaultSchema(schema)
                .locations("classpath:db/migration");
        if (target != null) {
            configuration.target(target);
        }
        return configuration.load();
    }

    private Connection connection(String schema) throws SQLException {
        Connection connection = DriverManager.getConnection(
                PostgresIntegrationTest.postgres.getJdbcUrl(),
                PostgresIntegrationTest.postgres.getUsername(),
                PostgresIntegrationTest.postgres.getPassword()
        );
        connection.createStatement().execute("SET search_path TO " + schema);
        return connection;
    }
}
