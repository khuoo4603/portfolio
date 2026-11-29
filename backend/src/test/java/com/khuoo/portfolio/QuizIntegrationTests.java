package com.khuoo.portfolio;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.endsWith;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

// 계정별 저장 Quiz CRUD·소유권·활성 상태·JSON 계약 통합 검증
@SpringBootTest
@AutoConfigureMockMvc
class QuizIntegrationTests extends SiteIntegrationTestSupport {

    @Autowired
    private com.khuoo.portfolio.tool.service.QuizSubjectService quizSubjectService;
    @Autowired
    private org.springframework.transaction.PlatformTransactionManager transactionManager;
    @Autowired
    private jakarta.persistence.EntityManager entityManager;

    private static final String QUIZZES_PATH = "/api/v1/tools/quizzes";
    private static final String SUBJECTS_PATH = "/api/v1/tools/quiz-subjects";
    private static final String VALID_QUIZ_JSON = """
            {
              "title":"Java 기본","description":"테스트",
              "questions":[{
                "id":1,"type":"single","question":"정답을 고르시오.",
                "choices":["A","B","C","D"]
              }]
            }
            """;

    @Autowired
    private MockMvc mockMvc;

    // Session 소유자 저장·JSONB Round-trip·NULL·CSRF와 USER·ADMIN CRUD 검증
    @Test
    void quizCreateUsesSessionOwnerAndSupportsNullableResponseForBothRoles() throws Exception {
        String body = createBody("Java Quiz", VALID_QUIZ_JSON, "{\"1\":\"2\"}");
        mockMvc.perform(post(QUIZZES_PATH).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());
        createQuiz(body, user(), false)
                .andExpect(status().isForbidden());

        MvcResult created = createQuiz(body, user(), true)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.title").value("Java Quiz"))
                .andExpect(jsonPath("$.subjectId").value((Object) null))
                .andExpect(jsonPath("$.quizJson.title").value("Java 기본"))
                .andExpect(jsonPath("$.responseJson.1").value("2"))
                .andExpect(jsonPath("$.explanationRequests").isArray())
                .andExpect(jsonPath("$.explanationRequests.length()").value(0))
                .andExpect(jsonPath("$.createdAt", endsWith("+09:00")))
                .andExpect(jsonPath("$.updatedAt", endsWith("+09:00")))
                .andReturn();
        Long quizId = responseId(created);
        assertThat(quizAccountId(quizId)).isEqualTo(userPrincipal.id());
        assertThat(jdbcTemplate.queryForObject(
                "SELECT quiz_json->>'title' FROM tool_quizzes WHERE id = ?", String.class, quizId
        )).isEqualTo("Java 기본");
        assertThat(jdbcTemplate.queryForObject(
                "SELECT response_json->>'1' FROM tool_quizzes WHERE id = ?", String.class, quizId
        )).isEqualTo("2");

        Long explicitNullId = responseId(createQuiz(
                createBody("Explicit Null", VALID_QUIZ_JSON, "null"), user(), true
        ).andExpect(status().isCreated()).andReturn());
        Long omittedId = responseId(createQuiz(
                createBody("Omitted", VALID_QUIZ_JSON, null), user(), true
        ).andExpect(status().isCreated()).andReturn());
        assertThat(responseIsNull(explicitNullId)).isTrue();
        assertThat(responseIsNull(omittedId)).isTrue();

        MvcResult adminCreated = createQuiz(
                createBody("Admin Quiz", VALID_QUIZ_JSON, "{\"1\":\"A\"}"), admin(), true
        ).andExpect(status().isCreated()).andReturn();
        Long adminQuizId = responseId(adminCreated);
        assertThat(quizAccountId(adminQuizId)).isEqualTo(adminPrincipal.id());
        mockMvc.perform(get(QUIZZES_PATH + "/" + adminQuizId).with(admin()))
                .andExpect(status().isOk());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + adminQuizId).with(admin()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Admin Updated\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Admin Updated"));
        mockMvc.perform(delete(QUIZZES_PATH + "/" + adminQuizId).with(admin()).with(csrf()))
                .andExpect(status().isNoContent());
    }

    // 계정별 목록 분리·JSONB 제외와 DB 지정 수정시각 내림차순 검증
    @Test
    void quizListSeparatesOwnersOmitsJsonAndSortsByUpdatedAt() throws Exception {
        Long older = insertQuiz(
                userPrincipal.id(), "Older", VALID_QUIZ_JSON, "{\"1\":\"A\"}",
                OffsetDateTime.of(2026, 8, 27, 1, 0, 0, 0, ZoneOffset.ofHours(9))
        );
        Long newer = insertQuiz(
                userPrincipal.id(), "Newer", VALID_QUIZ_JSON, "{\"1\":\"B\"}",
                OffsetDateTime.of(2026, 8, 27, 3, 0, 0, 0, ZoneOffset.ofHours(9))
        );
        Long adminQuiz = insertQuiz(
                adminPrincipal.id(), "Admin Only", VALID_QUIZ_JSON, null,
                OffsetDateTime.of(2026, 8, 27, 4, 0, 0, 0, ZoneOffset.ofHours(9))
        );

        mockMvc.perform(get(QUIZZES_PATH))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get(QUIZZES_PATH).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].id", contains(newer.intValue(), older.intValue())))
                .andExpect(jsonPath("$.items[0].quizJson").doesNotExist())
                .andExpect(jsonPath("$.items[0].responseJson").doesNotExist())
                .andExpect(jsonPath("$.items[0].accountId").doesNotExist());
        mockMvc.perform(get(QUIZZES_PATH).with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(adminQuiz));
    }

    // JSONB 원본 제외 상태의 설명·문항 수 투영과 Legacy 데이터 방어
    @Test
    void quizListProjectsLightweightMetadataAndHandlesLegacyJsonSafely() throws Exception {
        String describedQuiz = """
                {"title":"Metadata","description":"두 문항 설명","questions":[
                  {"type":"short","question":"첫 문항"},
                  {"type":"essay","question":"둘째 문항"}
                ]}
                """;
        String missingDescription = """
                {"title":"Legacy","questions":[{"type":"short","question":"한 문항"}]}
                """;
        String malformedLegacy = """
                {"title":"Legacy","description":42,"questions":{"unknown":"shape"}}
                """;
        Long described = insertQuiz(
                userPrincipal.id(), "Described", describedQuiz, null,
                OffsetDateTime.of(2026, 8, 27, 2, 0, 0, 0, ZoneOffset.ofHours(9))
        );
        Long noDescription = insertQuiz(
                userPrincipal.id(), "No description", missingDescription, null,
                OffsetDateTime.of(2026, 8, 27, 3, 0, 0, 0, ZoneOffset.ofHours(9))
        );
        Long malformed = insertQuiz(
                userPrincipal.id(), "Malformed legacy", malformedLegacy, null,
                OffsetDateTime.of(2026, 8, 27, 4, 0, 0, 0, ZoneOffset.ofHours(9))
        );

        mockMvc.perform(get(QUIZZES_PATH).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].id", contains(malformed.intValue(), noDescription.intValue(), described.intValue())))
                .andExpect(jsonPath("$.items[0].description").value((Object) null))
                .andExpect(jsonPath("$.items[0].questionCount").value(0))
                .andExpect(jsonPath("$.items[1].description").value((Object) null))
                .andExpect(jsonPath("$.items[1].questionCount").value(1))
                .andExpect(jsonPath("$.items[2].description").value("두 문항 설명"))
                .andExpect(jsonPath("$.items[2].questionCount").value(2))
                .andExpect(jsonPath("$.items[2].quizJson").doesNotExist())
                .andExpect(jsonPath("$.items[2].responseJson").doesNotExist());
    }

    // Quiz 상세의 본인 200과 미존재·타 계정 동일 404 검증
    @Test
    void quizDetailUsesOwnerScopedNotFoundForOtherAccounts() throws Exception {
        Long userQuiz = insertQuiz(userPrincipal.id(), "User", VALID_QUIZ_JSON, "{\"1\":\"B\"}",
                OffsetDateTime.now());
        Long adminQuiz = insertQuiz(adminPrincipal.id(), "Admin", VALID_QUIZ_JSON, null,
                OffsetDateTime.now());

        mockMvc.perform(get(QUIZZES_PATH + "/" + userQuiz).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("User"))
                .andExpect(jsonPath("$.quizJson.questions[0].type").value("single"))
                .andExpect(jsonPath("$.responseJson.1").value("B"));
        mockMvc.perform(get(QUIZZES_PATH + "/999999").with(user()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get(QUIZZES_PATH + "/" + adminQuiz).with(user()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get(QUIZZES_PATH + "/" + userQuiz).with(admin()))
                .andExpect(status().isNotFound());
    }

    // Quiz PATCH 필드 독립성·명시적 null·미전달 유지·빈 요청·소유권 검증
    @Test
    void quizPatchPreservesOmittedFieldsAndClearsExplicitNull() throws Exception {
        OffsetDateTime originalTime = OffsetDateTime.of(
                2026, 8, 20, 10, 0, 0, 0, ZoneOffset.ofHours(9)
        );
        Long quizId = insertQuiz(
                userPrincipal.id(), "Original", VALID_QUIZ_JSON, "{\"1\":\"2\"}", originalTime
        );
        OffsetDateTime createdAt = quizTime(quizId, "created_at");

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Updated Title\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Updated Title"))
                .andExpect(jsonPath("$.quizJson.title").value("Java 기본"))
                .andExpect(jsonPath("$.responseJson.1").value("2"));

        String replacement = """
                {"title":"교체","questions":[{"type":"essay","question":"설명하시오."}]}
                """;
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"quizJson\":" + replacement + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Updated Title"))
                .andExpect(jsonPath("$.quizJson.title").value("교체"))
                .andExpect(jsonPath("$.responseJson").value((Object) null))
                .andExpect(jsonPath("$.explanationRequests").isEmpty());

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"responseJson\":{\"1\":\"3\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson.1").value("3"));
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Response Preserved\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson.1").value("3"));

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"responseJson\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson").value((Object) null));
        assertThat(responseIsNull(quizId)).isTrue();
        assertThat(quizTime(quizId, "created_at").toInstant()).isEqualTo(createdAt.toInstant());
        assertThat(quizTime(quizId, "updated_at").toInstant()).isAfter(originalTime.toInstant());

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"quizJson\":{\"questions\":[]}}"))
                .andExpect(status().isBadRequest());
        assertThat(jdbcTemplate.queryForObject(
                "SELECT quiz_json->>'title' FROM tool_quizzes WHERE id = ?", String.class, quizId
        )).isEqualTo("교체");
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(admin()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Forbidden\"}"))
                .andExpect(status().isNotFound());
    }

    // 설명 요청의 JSONB 저장·복원·해제와 응답·과목 PATCH 독립성 검증
    @Test
    void quizExplanationRequestsPersistRestoreClearAndKeepPatchCompatibility() throws Exception {
        Long quizId = insertQuiz(userPrincipal.id(), "Flag", VALID_QUIZ_JSON, "{\"1\":\"2\"}",
                OffsetDateTime.now());
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[]");
        mockMvc.perform(get(QUIZZES_PATH + "/" + quizId).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.explanationRequests").isArray())
                .andExpect(jsonPath("$.explanationRequests.length()").value(0));

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"explanationRequests\":[1]}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(admin()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"explanationRequests\":[1]}"))
                .andExpect(status().isNotFound());

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"responseJson\":{\"1\":\"3\"},\"explanationRequests\":[1]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson.1").value("3"))
                .andExpect(jsonPath("$.explanationRequests[0]").value(1));
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[1]");

        Long subjectId = responseId(mockMvc.perform(post(SUBJECTS_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"자료구조\"}"))
                .andExpect(status().isCreated()).andReturn());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Flag 제목 변경\",\"subjectId\":" + subjectId + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Flag 제목 변경"))
                .andExpect(jsonPath("$.subjectId").value(subjectId))
                .andExpect(jsonPath("$.responseJson.1").value("3"))
                .andExpect(jsonPath("$.explanationRequests[0]").value(1));

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"responseJson\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson").value((Object) null))
                .andExpect(jsonPath("$.explanationRequests[0]").value(1));

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"explanationRequests\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson").value((Object) null))
                .andExpect(jsonPath("$.explanationRequests").isEmpty());
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[]");

        for (String invalidFlags : List.of("null", "{}", "[2]", "[1,1]", "[\"1\"]", "[{\"position\":0}]")) {
            mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"explanationRequests\":" + invalidFlags + "}"))
                    .andExpect(status().isBadRequest());
        }
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[]");

        String replacement = "{\"title\":\"교체\",\"questions\":[{\"id\":2,\"type\":\"short\",\"question\":\"새 질문\"}]}";
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"quizJson\":" + replacement
                                + ",\"responseJson\":{\"0\":\"새 답\"},\"explanationRequests\":[2]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quizJson.title").value("교체"))
                .andExpect(jsonPath("$.responseJson").value((Object) null))
                .andExpect(jsonPath("$.explanationRequests").isEmpty());
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[]");
    }

    // ID가 없는 기존 문항의 위치 참조 Flag 저장과 잘못된 위치 거부 검증
    @Test
    void quizExplanationRequestsSupportLegacyQuestionsWithoutIds() throws Exception {
        String quizJson = "{\"questions\":[{\"type\":\"short\",\"question\":\"Legacy\"}]}";
        MvcResult created = mockMvc.perform(post(QUIZZES_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Legacy\",\"quizJson\":" + quizJson
                                + ",\"explanationRequests\":[{\"position\":0}]}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.explanationRequests[0].position").value(0))
                .andReturn();
        Long quizId = responseId(created);
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"explanationRequests\":[{\"position\":1}]}"))
                .andExpect(status().isBadRequest());
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[{\"position\": 0}]");
    }

    // PostgreSQL 배타 잠금 기반 Quiz 원본·Flag 동시 수정 정합성 검증
    @Test
    void concurrentQuizReplacementAndFlagUpdateDoNotLeaveOrphanFlag() throws Exception {
        Long quizId = insertQuiz(userPrincipal.id(), "Concurrent", VALID_QUIZ_JSON, "{\"1\":\"2\"}",
                OffsetDateTime.now());
        String replacement = "{\"title\":\"교체\",\"questions\":[{\"id\":2,\"type\":\"short\",\"question\":\"새 질문\"}]}";
        CyclicBarrier start = new CyclicBarrier(2);
        ExecutorService executor = Executors.newFixedThreadPool(2);

        try {
            Future<MvcResult> sourceUpdate = executor.submit(() -> {
                start.await();
                return mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"quizJson\":" + replacement + "}"))
                        .andReturn();
            });
            Future<MvcResult> flagUpdate = executor.submit(() -> {
                start.await();
                return mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"explanationRequests\":[1]}"))
                        .andReturn();
            });

            int sourceStatus = sourceUpdate.get(20, TimeUnit.SECONDS).getResponse().getStatus();
            int flagStatus = flagUpdate.get(20, TimeUnit.SECONDS).getResponse().getStatus();
            assertThat(sourceStatus).isEqualTo(200);
            assertThat(flagStatus).isIn(200, 400);
        } finally {
            executor.shutdownNow();
        }

        mockMvc.perform(get(QUIZZES_PATH + "/" + quizId).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quizJson.questions[0].id").value(2))
                .andExpect(jsonPath("$.responseJson").value((Object) null))
                .andExpect(jsonPath("$.explanationRequests").isEmpty());
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[]");
    }

    // Quiz 삭제의 본인 204와 타 계정·미존재 404 및 데이터 보존 검증
    @Test
    void quizDeleteAllowsOnlyOwnerAndReturnsNotFoundAfterRemoval() throws Exception {
        Long quizId = insertQuiz(userPrincipal.id(), "Delete", VALID_QUIZ_JSON, null,
                OffsetDateTime.now());

        mockMvc.perform(delete(QUIZZES_PATH + "/" + quizId).with(admin()).with(csrf()))
                .andExpect(status().isNotFound());
        assertThat(quizCount(quizId)).isOne();
        mockMvc.perform(delete(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf()))
                .andExpect(status().isNoContent())
                .andExpect(result -> assertThat(result.getResponse().getContentAsString()).isEmpty());
        assertThat(quizCount(quizId)).isZero();
        mockMvc.perform(delete(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf()))
                .andExpect(status().isNotFound());
    }

    // QUIZ 비활성 상태의 목록·생성·상세·수정·삭제 전체 404 검증
    @Test
    void disabledQuizToolBlocksEveryQuizEndpoint() throws Exception {
        Long quizId = insertQuiz(userPrincipal.id(), "Blocked", VALID_QUIZ_JSON, null,
                OffsetDateTime.now());
        jdbcTemplate.update("UPDATE tools SET enabled = FALSE WHERE tool_key = 'QUIZ'");

        mockMvc.perform(get(QUIZZES_PATH).with(user()))
                .andExpect(status().isNotFound());
        createQuiz(createBody("Blocked", VALID_QUIZ_JSON, null), user(), true)
                .andExpect(status().isNotFound());
        mockMvc.perform(get(QUIZZES_PATH + "/" + quizId).with(user()))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Blocked\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(delete(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf()))
                .andExpect(status().isNotFound());
        assertThat(quizCount(quizId)).isOne();
    }

    // Quiz JSON 허용 유형·codeBlocks 하위 호환과 대표 구조 오류 경계 검증
    @Test
    void quizJsonValidationAcceptsCurrentContractAndRejectsInvalidBoundaries() throws Exception {
        String validCodeBlocks = """
                {
                  "questions":[
                    {"type":"single","question":"단일","choices":["A","B"]},
                    {"type":"multiple","question":"복수","choices":["A","B"]},
                    {"type":"short","question":"단답","codeBlocks":["const a = 1;"]},
                    {"type":"essay","question":"서술","codeBlocks":[{"label":"Main.java","code":"class Main {}"}]}
                  ]
                }
                """;
        createQuiz(createBody("Valid Types", validCodeBlocks, null), user(), true)
                .andExpect(status().isCreated());

        createQuiz(createBody("Invalid Choices",
                        "{\"questions\":[{\"type\":\"single\",\"question\":\"Q\",\"choices\":[]}]}", null), user(), true)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("COMMON_VALIDATION_ERROR"))
                .andExpect(jsonPath("$.fieldErrors[0].field").value("quizJson.questions[0].choices"))
                .andExpect(jsonPath("$.fieldErrors[0].message").value("선지 1개 이상 필요"))
                .andExpect(jsonPath("$.traceId").isNotEmpty());

        String[] invalidQuizJson = new String[]{
                "{}",
                "{\"questions\":{}}",
                "{\"questions\":[]}",
                "{\"questions\":[{\"type\":\"unknown\",\"question\":\"Q\"}]}",
                "{\"questions\":[{\"type\":\"short\"}]}",
                "{\"questions\":[{\"type\":\"single\",\"question\":\"Q\"}]}",
                "{\"questions\":[{\"type\":\"multiple\",\"question\":\"Q\",\"choices\":{}}]}",
                "{\"questions\":[{\"type\":\"single\",\"question\":\"Q\",\"choices\":[\"A\",1]}]}",
                "{\"questions\":[{\"type\":\"short\",\"question\":\"Q\",\"choices\":[]}]}",
                "{\"questions\":[{\"type\":\"essay\",\"question\":\"Q\",\"codeBlocks\":{}}]}",
                "{\"questions\":[{\"type\":\"essay\",\"question\":\"Q\",\"codeBlocks\":[{\"code\":1}]}]}",
                "{\"description\":42,\"questions\":[{\"type\":\"short\",\"question\":\"Q\"}]}",
                "{\"title\":42,\"questions\":[{\"type\":\"short\",\"question\":\"Q\"}]}",
                "{\"title\":\" \",\"questions\":[{\"type\":\"short\",\"question\":\"Q\"}]}",
                "{\"title\":\"" + "T".repeat(201) + "\",\"questions\":[{\"type\":\"short\",\"question\":\"Q\"}]}",
                "{\"questions\":[{\"id\":{},\"type\":\"short\",\"question\":\"Q\"}]}",
                "{\"questions\":[{\"id\":1,\"type\":\"short\",\"question\":\"Q\"},{\"id\":\"1\",\"type\":\"essay\",\"question\":\"Q2\"}]}"
        };
        for (String quizJson : invalidQuizJson) {
            createQuiz(createBody("Invalid", quizJson, null), user(), true)
                    .andExpect(status().isBadRequest());
        }
        createQuiz(createBody(" ", VALID_QUIZ_JSON, null), user(), true)
                .andExpect(status().isBadRequest());
        createQuiz(createBody("T".repeat(201), VALID_QUIZ_JSON, null), user(), true)
                .andExpect(status().isBadRequest());
    }

    // 동일 사용자 제목 중복 허용과 독립 Quiz ID 저장 검증
    @Test
    void quizCreateAllowsDuplicateTitlesWithDistinctIds() throws Exception {
        Long firstId = responseId(createQuiz(
                createBody("반복 제목", VALID_QUIZ_JSON, null), user(), true
        ).andExpect(status().isCreated()).andReturn());
        Long secondId = responseId(createQuiz(
                createBody("반복 제목", VALID_QUIZ_JSON, null), user(), true
        ).andExpect(status().isCreated()).andReturn());

        assertThat(secondId).isNotEqualTo(firstId);
        assertThat(quizCount(firstId)).isOne();
        assertThat(quizCount(secondId)).isOne();
    }

    // 세션 소유 과목 CRUD와 계정 분리 및 연쇄 삭제 검증
    @Test
    void quizSubjectsSupportOwnerScopedCrudAndPreserveQuizzesOnDelete() throws Exception {
        MvcResult created = mockMvc.perform(post(SUBJECTS_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"  자료구조  \"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.name").value("자료구조"))
                .andExpect(jsonPath("$.createdAt", endsWith("+09:00")))
                .andReturn();
        Long subjectId = responseId(created);

        mockMvc.perform(post(SUBJECTS_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"자료구조\"}"))
                .andExpect(status().isConflict());
        mockMvc.perform(post(SUBJECTS_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"   \"}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post(SUBJECTS_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"%s\"}".formatted("A".repeat(101))))
                .andExpect(status().isBadRequest());

        Long secondSubjectId = insertSubject(userPrincipal.id(), "알고리즘");
        mockMvc.perform(get(SUBJECTS_PATH).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(subjectId))
                .andExpect(jsonPath("$.items[1].id").value(secondSubjectId));
        mockMvc.perform(patch(SUBJECTS_PATH + "/" + subjectId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"자료구조 및 알고리즘\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("자료구조 및 알고리즘"));
        mockMvc.perform(patch(SUBJECTS_PATH + "/" + subjectId).with(admin()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"다른 계정 변경\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch(SUBJECTS_PATH + "/" + secondSubjectId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"자료구조 및 알고리즘\"}"))
                .andExpect(status().isConflict());

        Long quizId = insertQuiz(userPrincipal.id(), "Subject Quiz", VALID_QUIZ_JSON, "{\"1\":\"A\"}",
                OffsetDateTime.now(), subjectId);
        Long otherQuizId = insertQuiz(userPrincipal.id(), "Other Subject Quiz", VALID_QUIZ_JSON, null,
                OffsetDateTime.now(), secondSubjectId);
        OffsetDateTime foreignQuizUpdatedAt = OffsetDateTime.of(
                2026, 10, 1, 12, 0, 0, 0, ZoneOffset.ofHours(9)
        );
        assertThatThrownBy(() -> insertQuiz(
                adminPrincipal.id(), "Foreign Subject Quiz", VALID_QUIZ_JSON, "{\"1\":\"B\"}",
                foreignQuizUpdatedAt, subjectId
        )).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        Long foreignQuizId = insertQuiz(adminPrincipal.id(), "Foreign Quiz", VALID_QUIZ_JSON,
                "{\"1\":\"B\"}", foreignQuizUpdatedAt);
        Long unassignedId = insertQuiz(userPrincipal.id(), "Unassigned", VALID_QUIZ_JSON, null, OffsetDateTime.now());
        mockMvc.perform(delete(SUBJECTS_PATH + "/" + subjectId).with(admin()).with(csrf()))
                .andExpect(status().isNotFound());
        mockMvc.perform(delete(SUBJECTS_PATH + "/" + subjectId).param("deleteQuizzes", "true").with(user()).with(csrf()))
                .andExpect(status().isNoContent());
        assertThat(subjectCount(subjectId)).isZero();
        assertThat(quizCount(quizId)).isZero();
        assertThat(quizSubjectId(otherQuizId)).isEqualTo(secondSubjectId);
        assertThat(quizCount(unassignedId)).isOne();
        assertThat(quizCount(foreignQuizId)).isOne();
        assertThat(quizSubjectId(foreignQuizId)).isNull();
        assertThat(quizTime(foreignQuizId, "updated_at").toInstant())
                .isEqualTo(foreignQuizUpdatedAt.toInstant());
    }

    // Quiz 과목 연결과 PATCH 누락, 명시적 null, 소유권 경계 검증
    @Test
    void quizzesSupportOptionalOwnerSubjectWithoutChangingQuizData() throws Exception {
        Long subjectId = insertSubject(userPrincipal.id(), "자료구조");
        Long otherSubjectId = insertSubject(adminPrincipal.id(), "관리자 과목");
        MvcResult created = createQuiz(
                createBody("Subject Quiz", VALID_QUIZ_JSON, "{\"1\":\"B\"}", String.valueOf(subjectId)),
                user(),
                true
        ).andExpect(status().isCreated())
                .andExpect(jsonPath("$.subjectId").value(subjectId))
                .andReturn();
        Long quizId = responseId(created);

        mockMvc.perform(get(QUIZZES_PATH).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].subjectId").value(subjectId));
        mockMvc.perform(get(QUIZZES_PATH + "/" + quizId).with(user()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subjectId").value(subjectId));

        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Renamed\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subjectId").value(subjectId));
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"subjectId\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subjectId").value((Object) null))
                .andExpect(jsonPath("$.quizJson.title").value("Java 기본"))
                .andExpect(jsonPath("$.responseJson.1").value("B"));
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"subjectId\":" + subjectId + "}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.subjectId").value(subjectId));
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"subjectId\":" + otherSubjectId + "}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"subjectId\":999999}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(post(QUIZZES_PATH).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createBody("Rejected", VALID_QUIZ_JSON, null, String.valueOf(otherSubjectId))))
                .andExpect(status().isNotFound());
    }

    // 숨김 과목의 기존 풀이 보존과 신규 등록 제한 검증
    @Test
    void hiddenSubjectPreservesExistingQuizAndRejectsNewQuiz() throws Exception {
        Long subjectId = insertSubject(userPrincipal.id(), "숨김 과목");
        Long quizId = insertQuiz(userPrincipal.id(), "기존 Quiz", VALID_QUIZ_JSON, "{\"1\":\"A\"}",
                OffsetDateTime.now(), subjectId);
        mockMvc.perform(patch(SUBJECTS_PATH + "/" + subjectId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"hidden\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hidden").value(true));
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"subjectId\":" + subjectId + ",\"title\":\"저장\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.responseJson.1").value("A"));
        createQuiz(createBody("신규", VALID_QUIZ_JSON, null, String.valueOf(subjectId)), user(), true)
                .andExpect(status().isConflict());
        Long otherQuiz = insertQuiz(userPrincipal.id(), "Other", VALID_QUIZ_JSON, null, OffsetDateTime.now());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + otherQuiz).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"subjectId\":" + subjectId + "}"))
                .andExpect(status().isConflict());
        assertThat(quizSubjectId(otherQuiz)).isNull();
        for (String invalid : List.of("{}", "{\"hidden\":null}", "{\"hidden\":\"true\"}", "{\"name\":null}")) {
            mockMvc.perform(patch(SUBJECTS_PATH + "/" + subjectId).with(user()).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content(invalid))
                    .andExpect(status().isBadRequest());
        }
        mockMvc.perform(patch(SUBJECTS_PATH + "/" + subjectId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"hidden\":false}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.hidden").value(false));
        createQuiz(createBody("restored", VALID_QUIZ_JSON, null, String.valueOf(subjectId)), user(), true)
                .andExpect(status().isCreated());
    }

    // 과목 삭제와 Quiz 이동 경합의 원자성 검증
    @Test
    void concurrentDeleteAndMoveKeepsDatabaseConsistent() throws Exception {
        Long source = insertSubject(userPrincipal.id(), "Source");
        Long target = insertSubject(userPrincipal.id(), "Target");
        Long quiz = insertQuiz(userPrincipal.id(), "Moving", VALID_QUIZ_JSON, null, OffsetDateTime.now(), source);
        CyclicBarrier start = new CyclicBarrier(2);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> deleted = executor.submit(() -> {
                start.await();
                return mockMvc.perform(delete(SUBJECTS_PATH + "/" + source).param("deleteQuizzes", "true").with(user()).with(csrf())).andReturn();
            });
            Future<MvcResult> moved = executor.submit(() -> {
                start.await();
                return mockMvc.perform(patch(QUIZZES_PATH + "/" + quiz).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"subjectId\":" + target + "}"))
                        .andReturn();
            });
            assertThat(deleted.get(20, TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(204);
            int moveStatus = moved.get(20, TimeUnit.SECONDS).getResponse().getStatus();
            assertThat(moveStatus).isIn(200, 404);
            assertThat(subjectCount(source)).isZero();
            if (moveStatus == 200) {
                assertThat(quizSubjectId(quiz)).isEqualTo(target);
            } else {
                assertThat(quizCount(quiz)).isZero();
            }
        } finally {
            executor.shutdownNow();
        }
    }

    // 연쇄 삭제 Transaction 중단 시 과목과 Quiz 복원 검증
    @Test
    void subjectCascadeRollsBackTogether() throws Exception {
        Long subject = insertSubject(userPrincipal.id(), "Rollback");
        Long quiz = insertQuiz(userPrincipal.id(), "Rollback Quiz", VALID_QUIZ_JSON, null, OffsetDateTime.now(), subject);
        try (var connection = jdbcTemplate.getDataSource().getConnection()) {
            connection.setAutoCommit(false);
            try (var statement = connection.prepareStatement("DELETE FROM tool_quiz_subjects WHERE id = ?")) {
                statement.setLong(1, subject);
                assertThat(statement.executeUpdate()).isOne();
            }
            connection.rollback();
        }
        assertThat(subjectCount(subject)).isOne();
        assertThat(quizSubjectId(quiz)).isEqualTo(subject);
    }

    // SVG JSONB 원문과 선지 위치 보존 및 위험 XML 차단 검증
    @Test
    void svgBlocksPreserveSourceAndRejectUnsafeInput() throws Exception {
        String svg = """
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><marker id="arrow" markerWidth="4" markerHeight="4"><path d="M0 0 L4 2 L0 4 Z"/></marker><linearGradient id="shade"><stop offset="0" stop-color="#fff"/></linearGradient></defs><path d="M1 1 L50 50" marker-end="url(#arrow)" stroke="url(#shade)"/><text x="2" y="20">A &amp; B</text></svg>
                """.strip();
        String encoded = objectMapper.writeValueAsString(svg);
        String colors = """
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="gradient2e8"><stop offset="0" stop-color="#e2e8f0"/></linearGradient><marker id="arrow3e9" markerWidth="4" markerHeight="4"><path d="M0 0 L4 2 L0 4 Z"/></marker><clipPath id="clip2e8"><rect width="10" height="10"/></clipPath></defs><rect width="10" height="10" fill="#e2e8f0" stroke="#2e8b57"/><rect width="10" height="10" fill="rgb(226,232,240)"/><path d="M0 0 L1e2 1" fill="none" stroke="url(#gradient2e8)" marker-end="url(#arrow3e9)" clip-path="url(#clip2e8)"/></svg>
                """.strip();
        String quizJson = "{\"questions\":[{\"id\":1,\"type\":\"single\",\"question\":\"Q\",\"choices\":[\"A\",\"B\"],\"codeBlocks\":[{\"language\":\"svg\",\"code\":" + encoded + "},{\"language\":\"svg\",\"choiceIndex\":0,\"code\":" + encoded + "}]}]}";
        createQuiz(createBody("fixture", quizJson.replace(encoded, objectMapper.writeValueAsString("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 320 135\"><rect width=\"320\" height=\"135\" fill=\"#ffffff\"/><defs><linearGradient id=\"bar\" x1=\"0%\" y1=\"0%\" x2=\"100%\" y2=\"0%\"><stop offset=\"0%\" stop-color=\"#60a5fa\"/><stop offset=\"100%\" stop-color=\"#1d4ed8\"/></linearGradient><clipPath id=\"barclip\"><rect x=\"30\" y=\"50\" width=\"260\" height=\"32\" rx=\"8\"/></clipPath></defs><rect x=\"30\" y=\"50\" width=\"260\" height=\"32\" rx=\"8\" fill=\"#e2e8f0\"/><rect x=\"30\" y=\"50\" width=\"195\" height=\"32\" fill=\"url(#bar)\" clip-path=\"url(#barclip)\"/><text x=\"160\" y=\"35\" font-size=\"15\" text-anchor=\"middle\" fill=\"#18263a\">\uc9c4\ud589\ub960</text><text x=\"160\" y=\"110\" font-size=\"15\" text-anchor=\"middle\" fill=\"#18263a\">\uc644\ub8cc 3 / \uc804\uccb4 4</text></svg>")), null), user(), true)
                .andExpect(status().isCreated());
        createQuiz(createBody("colors", quizJson.replace(encoded, objectMapper.writeValueAsString(colors)), null), user(), true)
                .andExpect(status().isCreated());
        for (String invalid : List.of(colors.replace("L1e2 1", "L2e8 1"), colors.replace("width=\"10\"", "width=\"1000001\""), colors.replace("rgb(226,232,240)", "rgb(999,232,240)"))) {
            createQuiz(createBody("invalid colors", quizJson.replace(encoded, objectMapper.writeValueAsString(invalid)), null), user(), true)
                    .andExpect(status().isBadRequest());
        }
        Long quizId = responseId(createQuiz(createBody("SVG", quizJson, null), user(), true).andExpect(status().isCreated()).andReturn());
        mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"responseJson\":{\"0\":[\"1\"]},\"explanationRequests\":[1]}"))
                .andExpect(status().isOk());
        MvcResult read = mockMvc.perform(get(QUIZZES_PATH + "/" + quizId).with(user())).andExpect(status().isOk()).andReturn();
        var stored = objectMapper.readTree(read.getResponse().getContentAsString()).get("quizJson").get("questions").get(0).get("codeBlocks");
        assertThat(stored.get(0).get("code").stringValue()).isEqualTo(svg);
        assertThat(stored.get(1).get("choiceIndex").intValue()).isZero();
        for (String integral : List.of("1.0", "1e0")) {
            createQuiz(createBody("integral", quizJson.replace("\"choiceIndex\":0", "\"choiceIndex\":" + integral), null), user(), true)
                    .andExpect(status().isCreated());
        }
        for (String invalid : List.of("-1", "1.5", "\"0\"", "null", "2")) {
            String bad = quizJson.replace("\"choiceIndex\":0", "\"choiceIndex\":" + invalid);
            createQuiz(createBody("bad", bad, null), user(), true).andExpect(status().isBadRequest());
        }
        createQuiz(createBody("bad", quizJson.replace("\"language\":\"svg\",\"choiceIndex\":0", "\"language\":\"java\",\"choiceIndex\":0"), null), user(), true)
                .andExpect(status().isBadRequest());
        createQuiz(createBody("bad", "{\"questions\":[{\"type\":\"short\",\"question\":\"Q\",\"codeBlocks\":[{\"language\":\"svg\",\"choiceIndex\":0,\"code\":" + encoded + "}]}]}", null), user(), true)
                .andExpect(status().isBadRequest());
        for (String unsafe : List.of(svg.replace("<defs>", "<script/><defs>"), svg.replace("<defs>", "<foreignObject/><defs>"),
                svg.replace("<defs>", "<g onload=\"alert(1)\"/><defs>"), svg.replace("url(#shade)", "url(https://example.com/x)"),
                svg.replace("url(#shade)", "url/**/(#shade)"), svg.replace("url(#shade)", "url(#missing)"),
                svg.replace("markerWidth=\"4\"", "markerWidth=\"-4\""),
                svg.replace("<path d=\"M1", "<path transform=\"invalid(2)\" d=\"M1"),
                svg.replace("<path d=\"M1 1 L50 50\"", "<path transform=\"translate(1,2,3)\" d=\"M1 1 L50 50\""),
                svg.replace("d=\"M1 1 L50 50\"", "d=\"M\""),
                svg.replace("<defs>", "<polygon points=\"0,0 1\"/><defs>"),
                svg.replace("<defs>", "<g fill=\"" + " ".repeat(8200) + "red\"/><defs>"),
                svg.replace("<defs>", "<defs><marker id=\"loop\" marker-end=\"url(#loop)\"/>"),
                svg.replace("<defs>", "<g>".repeat(33) + "<defs>").replace("</svg>", "</g>".repeat(33) + "</svg>"),
                svg.replace("</svg>", " ".repeat(131073) + "</svg>"),
                "<!DOCTYPE svg [<!ENTITY x SYSTEM 'file:///etc/passwd'>]><svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/>",
                svg.replace("</svg>", ""))) {
            String bad = quizJson.replace(encoded, objectMapper.writeValueAsString(unsafe));
            mockMvc.perform(patch(QUIZZES_PATH + "/" + quizId).with(user()).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content("{\"quizJson\":" + bad + "}"))
                    .andExpect(status().isBadRequest());
        }
        assertThat(quizCount(quizId)).isOne();
        assertThat(explanationRequestsJson(quizId)).isEqualTo("[1]");
        assertThat(jdbcTemplate.queryForObject("SELECT response_json->'0'->>0 FROM tool_quizzes WHERE id=?", String.class, quizId)).isEqualTo("1");
        assertThat(jdbcTemplate.queryForObject("SELECT quiz_json->'questions'->0->'codeBlocks'->0->>'code' FROM tool_quizzes WHERE id=?", String.class, quizId)).isEqualTo(svg);
    }

    // 삭제 기본값과 명시적 보존 옵션의 Quiz 데이터 보존 검증
    @Test
    void subjectDeletionDefaultsToPreservingQuizzes() throws Exception {
        for (boolean explicit : List.of(false, true)) {
            Long subject = insertSubject(userPrincipal.id(), "Preserve " + explicit);
            Long quiz = insertQuiz(userPrincipal.id(), "Preserve", VALID_QUIZ_JSON, "{\"1\":\"A\"}", OffsetDateTime.now(), subject);
            Long foreign = insertQuiz(adminPrincipal.id(), "Foreign", VALID_QUIZ_JSON, null, OffsetDateTime.now());
            jdbcTemplate.update("UPDATE tool_quizzes SET explanation_requests = '[1]'::jsonb WHERE id = ?", quiz);
            var request = delete(SUBJECTS_PATH + "/" + subject).with(user()).with(csrf());
            if (explicit) request.param("deleteQuizzes", "false");
            mockMvc.perform(request).andExpect(status().isNoContent());
            assertThat(subjectCount(subject)).isZero();
            assertThat(quizSubjectId(quiz)).isNull();
            assertThat(responseValue(quiz)).isEqualTo("A");
            assertThat(explanationRequestsJson(quiz)).isEqualTo("[1]");
            assertThat(quizJsonTitle(quiz)).isEqualTo("Java 기본");
            assertThat(quizCount(foreign)).isOne();
        }
        Long subject = insertSubject(userPrincipal.id(), "Invalid deletion");
        mockMvc.perform(delete(SUBJECTS_PATH + "/" + subject).param("deleteQuizzes", "invalid").with(user()).with(csrf()))
                .andExpect(status().isBadRequest());
        assertThat(subjectCount(subject)).isOne();
    }

    // 연결 해제와 과목 삭제의 단일 Transaction 롤백 검증
    @Test
    void subjectDeletionWithPreservationRollsBackTogether() {
        Long subject = insertSubject(userPrincipal.id(), "Preserve rollback");
        Long quiz = insertQuiz(userPrincipal.id(), "Rollback", VALID_QUIZ_JSON, "{\"1\":\"A\"}", OffsetDateTime.now(), subject);
        new org.springframework.transaction.support.TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            quizSubjectService.delete(subject, false, userPrincipal);
            entityManager.flush();
            assertThat(subjectCount(subject)).isZero();
            assertThat(quizSubjectId(quiz)).isNull();
            status.setRollbackOnly();
        });
        assertThat(subjectCount(subject)).isOne();
        assertThat(quizSubjectId(quiz)).isEqualTo(subject);
        assertThat(responseValue(quiz)).isEqualTo("A");
    }

    // 과목 PATCH 응답과 PostgreSQL 및 목록 조회의 시각 정밀도 비교
    @Test
    void subjectPatchTimeMatchesDatabaseAndList() throws Exception {
        Long subject = insertSubject(userPrincipal.id(), "Time");
        for (String body : List.of("{\"name\":\"Time changed\"}", "{\"hidden\":true}")) {
            MvcResult result = mockMvc.perform(patch(SUBJECTS_PATH + "/" + subject).with(user()).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isOk()).andReturn();
            var patched = OffsetDateTime.parse(objectMapper.readTree(result.getResponse().getContentAsString()).get("updatedAt").stringValue()).toInstant();
            var stored = jdbcTemplate.queryForObject("SELECT updated_at FROM tool_quiz_subjects WHERE id = ?", OffsetDateTime.class, subject).toInstant();
            MvcResult listed = mockMvc.perform(get(SUBJECTS_PATH).with(user())).andExpect(status().isOk()).andReturn();
            var item = objectMapper.readTree(listed.getResponse().getContentAsString()).get("items");
            boolean found = false;
            for (var row : item) if (row.get("id").longValue() == subject) {
                assertThat(OffsetDateTime.parse(row.get("updatedAt").stringValue()).toInstant()).isEqualTo(stored);
                found = true;
            }
            assertThat(found).isTrue();
            assertThat(patched).isEqualTo(stored);
        }
    }

    private ResultActions createQuiz(String body, RequestPostProcessor principal, boolean withCsrf)
            throws Exception {
        var request = post(QUIZZES_PATH).with(principal)
                .contentType(MediaType.APPLICATION_JSON).content(body);
        if (withCsrf) {
            request.with(csrf());
        }
        return mockMvc.perform(request);
    }

    private String createBody(String title, String quizJson, String responseJson) {
        return createBody(title, quizJson, responseJson, null);
    }

    private String createBody(String title, String quizJson, String responseJson, String subjectId) {
        String response = responseJson == null ? "" : ",\"responseJson\":" + responseJson;
        String subject = subjectId == null ? "" : ",\"subjectId\":" + subjectId;
        return "{\"title\":\"%s\",\"quizJson\":%s%s%s}".formatted(title, quizJson, response, subject);
    }

    // 명시 시각과 JSONB를 가진 Quiz Fixture 추가
    private Long insertQuiz(
            Long accountId,
            String title,
            String quizJson,
            String responseJson,
            OffsetDateTime updatedAt
    ) {
        return insertQuiz(accountId, title, quizJson, responseJson, updatedAt, null);
    }

    private Long insertQuiz(
            Long accountId,
            String title,
            String quizJson,
            String responseJson,
            OffsetDateTime updatedAt,
            Long subjectId
    ) {
        return jdbcTemplate.queryForObject("""
                INSERT INTO tool_quizzes (
                    account_id, title, quiz_json, response_json, created_at, updated_at, subject_id
                )
                VALUES (?, ?, CAST(? AS JSONB), CAST(? AS JSONB), ?, ?, ?)
                RETURNING id
                """, Long.class, accountId, title, quizJson, responseJson, updatedAt, updatedAt, subjectId);
    }

    private Long responseId(MvcResult result) throws Exception {
        return objectMapper.readTree(result.getResponse().getContentAsString()).get("id").asLong();
    }

    private Long quizAccountId(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT account_id FROM tool_quizzes WHERE id = ?", Long.class, quizId
        );
    }

    private boolean responseIsNull(Long quizId) {
        return Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                "SELECT response_json IS NULL FROM tool_quizzes WHERE id = ?", Boolean.class, quizId
        ));
    }

    private String explanationRequestsJson(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT explanation_requests::text FROM tool_quizzes WHERE id = ?", String.class, quizId
        );
    }

    private OffsetDateTime quizTime(Long quizId, String column) {
        return jdbcTemplate.queryForObject(
                "SELECT " + column + " FROM tool_quizzes WHERE id = ?", OffsetDateTime.class, quizId
        );
    }

    private int quizCount(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM tool_quizzes WHERE id = ?", Integer.class, quizId
        );
    }

    private Long insertSubject(Long accountId, String name) {
        return jdbcTemplate.queryForObject("""
                INSERT INTO tool_quiz_subjects (account_id, name)
                VALUES (?, ?)
                RETURNING id
                """, Long.class, accountId, name);
    }

    private Long quizSubjectId(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT subject_id FROM tool_quizzes WHERE id = ?", Long.class, quizId
        );
    }

    private int subjectCount(Long subjectId) {
        return jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM tool_quiz_subjects WHERE id = ?", Integer.class, subjectId
        );
    }

    private String quizJsonTitle(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT quiz_json->>'title' FROM tool_quizzes WHERE id = ?", String.class, quizId
        );
    }

    private String responseValue(Long quizId) {
        return jdbcTemplate.queryForObject(
                "SELECT response_json->>'1' FROM tool_quizzes WHERE id = ?", String.class, quizId
        );
    }
}
