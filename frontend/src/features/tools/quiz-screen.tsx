"use client";

import { ChevronDown, ChevronRight, Copy, Eraser, Eye, FileJson, Flag, Folder, FolderOpen, LayoutList, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Save, Trash2, Upload, X } from "lucide-react";
import { type ChangeEvent, type DragEvent, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import ConfirmDialog from "@/components/ui/confirm-dialog";
import Button from "@/components/ui/button";
import DialogFrame from "@/components/ui/dialog-frame";
import Select from "@/components/ui/select";
import dropdownStyles from "@/components/ui/select.module.css";
import { NotificationProvider, useNotification } from "@/components/ui/notification/notification-provider";
import { ApiError, ApiNetworkError } from "@/lib/api/client";
import type { QuizSubject, QuizSummary } from "@/types/api";
import {
  buildAnswerText,
  getQuizAnswerPreview,
  getQuizQuestionReference,
  getQuizReferenceKey,
  getTypeLabel,
  normalizeCodeBlocks,
  parseExamJson,
  parseFencedCode,
  parseQuizRegistrationJson,
  readQuizFile,
  restoreExplanationRequests,
  restoreQuizAnswers,
  toggleExplanationRequest,
  type QuizAnswers,
  type QuizExam,
  type QuizQuestionReference,
  type QuizQuestion,
} from "./quiz-model";
import {
  createQuizWorkspaceSnapshot,
  hasQuizJsonDraft,
  hasQuizWorkspaceChanges,
  type QuizWorkspaceSnapshot,
} from "./quiz-workspace";
import { formatQuizError } from "./quiz-errors";
import { QUIZ_PROMPT } from "./quiz-prompt";
import {
  createQuiz,
  createQuizSubject,
  deleteQuizSubject,
  deleteQuiz,
  getQuiz,
  getQuizzes,
  getQuizSubjects,
  updateQuiz,
  updateQuizSubject,
} from "./tools-api";
import { useToolsSession } from "./tools-shell";
import styles from "./tools.module.css";

type QuizConfirmation =
  | { kind: "reset-draft" }
  | { kind: "reset-answers" }
  | { kind: "delete"; quizId: number; title: string };

type QuizView = "home" | "solver";

type FileRegistrationStatus = "pending" | "validating" | "registering" | "success" | "failed" | "unknown";

type FileRegistrationItem = {
  id: number;
  name: string;
  file: File | null;
  status: FileRegistrationStatus;
  message?: string;
  quizId?: number;
};

type SaveStatus = "unsaved" | "saved" | "changes" | "saving" | "error";

type PendingNavigation = {
  id: number;
  kind: "link" | "history" | "workspace";
  href: string;
  resume?: () => void;
  cancel?: (reason: DOMException) => void;
};

type QuizGuardState = {
  dirty: boolean;
  hasDraft: boolean;
  shouldWarn: boolean;
  canSave: boolean;
  canDiscard: boolean;
};

type SubjectDialog =
  | { kind: "create" }
  | { kind: "rename"; subject: QuizSubject };

type MenuPosition = {
  top: number;
  left: number;
};

// Clipboard API와 기존 비보안 Context Fallback 복사
async function copyText(text: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const fallback = document.createElement("textarea");
  fallback.value = text;
  fallback.setAttribute("readonly", "");
  fallback.style.position = "fixed";
  fallback.style.left = "-9999px";
  fallback.style.top = "0";
  document.body.appendChild(fallback);
  fallback.focus();
  fallback.select();

  try {
    if (!document.execCommand("copy")) {
      throw new Error("execCommand copy failed");
    }
  } finally {
    document.body.removeChild(fallback);
  }
}

// 문제 문자열과 명시적 codeBlocks의 독립 Scroll 렌더링
function QuestionContent({
  question,
  parts,
  promptIndex,
}: {
  question: QuizQuestion;
  parts: ReturnType<typeof parseFencedCode>;
  promptIndex: number;
}) {
  return (
    <div className={styles.questionParts}>
      {parts.map((part, index) => (
        index === promptIndex ? null : (
        part.type === "code" ? (
          <div className={styles.codeWrap} key={`inline-${index}`}>
            {part.language ? <div className={`${styles.codeLabel} type-small`}>{part.language}</div> : null}
            <pre className={`${styles.codeBlock} type-small`}>{part.content}</pre>
          </div>
        ) : part.content.trim() ? (
          <p className={`${styles.questionText} type-body`} key={`text-${index}`}>{part.content}</p>
        ) : null
        )
      ))}

      {normalizeCodeBlocks(question).map((block, index) => (
        <div className={styles.codeWrap} key={`${block.key}-${index}`}>
          {block.label ? <div className={`${styles.codeLabel} type-small`}>{block.label}</div> : null}
          <pre className={`${styles.codeBlock} type-small`}>{block.code}</pre>
        </div>
      ))}
    </div>
  );
}

// 네 문제 유형별 답안 입력과 상태 반영
function QuestionCard({
  question,
  index,
  answer,
  explanationRequested,
  anchorId,
  onChange,
  onToggleExplanation,
}: {
  question: QuizQuestion;
  index: number;
  answer: string | string[] | undefined;
  explanationRequested: boolean;
  anchorId: string;
  onChange: (value: string | string[]) => void;
  onToggleExplanation: () => void;
}) {
  const selected = Array.isArray(answer) ? answer : [];
  const questionParts = parseFencedCode(question.question);
  const promptIndex = questionParts.findIndex((part) => part.type === "text" && part.content.trim());
  const prompt = promptIndex >= 0 ? questionParts[promptIndex].content.trim() : question.question;

  return (
    <section className={styles.questionCard} id={anchorId} aria-labelledby={`quiz-question-${index}-prompt`} tabIndex={-1}>
      <header className={styles.questionHeader}>
        <strong className={`${styles.questionNumber} type-body`}>{String(index + 1).padStart(2, "0")}.</strong>
        <p className={`${styles.questionPrompt} type-body`} id={`quiz-question-${index}-prompt`}>{prompt}</p>
        <div className={styles.questionHeaderActions}>
          <span className={`${styles.questionType} type-small`}>{getTypeLabel(question.type)}</span>
          <button
            className={`${styles.questionFlagButton} ${explanationRequested ? styles.questionFlagActive : ""}`}
            type="button"
            aria-label={explanationRequested ? "설명 요청 해제" : "자세한 설명 요청"}
            aria-pressed={explanationRequested}
            title={explanationRequested ? "설명 요청 해제" : "자세한 설명 요청"}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExplanation();
            }}
          >
            <Flag aria-hidden="true" />
          </button>
        </div>
      </header>

      <QuestionContent question={question} parts={questionParts} promptIndex={promptIndex} />

      {(question.type === "single" || question.type === "multiple") ? (
        <div className={styles.choiceList}>
          {question.choices?.map((choice, choiceIndex) => {
            const value = String(choiceIndex + 1);
            const checked = selected.includes(value);

            return (
              <label className={styles.choiceItem} key={`${index}-${choiceIndex}`}>
                <input
                  type={question.type === "multiple" ? "checkbox" : "radio"}
                  name={`question_${index}`}
                  value={value}
                  checked={checked}
                  onChange={(event) => {
                    if (question.type === "single") {
                      onChange([value]);
                      return;
                    }
                    onChange(event.currentTarget.checked
                      ? [...selected, value]
                      : selected.filter((item) => item !== value));
                  }}
                />
                <span className="type-body">{choiceIndex + 1}. {choice}</span>
              </label>
            );
          })}
        </div>
      ) : null}

      {(question.type === "short" || question.type === "essay") ? (
        <label className={styles.answerField}>
          <span className="type-small">{question.type === "essay" ? "서술형 답안" : "단답형 답안"}</span>
          {question.type === "essay" ? (
            <textarea
              className={`${styles.answerTextArea} type-body`}
              rows={Number(question.rows || 8)}
              placeholder={question.placeholder || "자유롭게 서술하세요"}
              value={typeof answer === "string" ? answer : ""}
              onChange={(event) => onChange(event.currentTarget.value)}
            />
          ) : (
            <input
              className={`${styles.answerInput} type-body`}
              type="text"
              placeholder={question.placeholder || "답을 입력하세요"}
              value={typeof answer === "string" ? answer : ""}
              onChange={(event) => onChange(event.currentTarget.value)}
            />
          )}
        </label>
      ) : null}
    </section>
  );
}

// 현재 풀이 상태를 같은 Desktop Panel·Mobile Drawer 표현으로 구성
function AnswerPreviewContent({
  preview,
  onCopy,
  onSelectQuestion,
}: {
  preview: ReturnType<typeof getQuizAnswerPreview>;
  onCopy: () => void;
  onSelectQuestion: (index: number) => void;
}) {
  return (
    <div className={styles.answerPanelContent}>
      <div className={styles.answerProgressSummary}>
        <div className={`${styles.answerProgressCounts} type-body`}>
          <strong>{preview.answered} / {preview.total}</strong>
          <span>{preview.progress}%</span>
        </div>
        <div className={`${styles.answerProgressMeta} type-small`}>
          미작성 {preview.unanswered} · 설명 요청 {preview.explanationRequestCount}
        </div>
        <div
          className={styles.answerProgressTrack}
          role="progressbar"
          aria-label="풀이 진행률"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={preview.progress}
        >
          <span style={{ width: `${preview.progress}%` }} />
        </div>
      </div>
      {preview.items.length > 0 ? (
        <ol className={styles.answerPreviewList} aria-label="문항별 답안">
          {preview.items.map((item) => (
            <li className={styles.answerPreviewItem} key={getQuizReferenceKey(item.reference)}>
              <button
                className={styles.answerPreviewItemButton}
                type="button"
                aria-label={`문항 ${item.index + 1}로 이동`}
                onClick={() => onSelectQuestion(item.index)}
              >
                <span className={`${styles.answerPreviewItemNumber} type-small`}>{item.index + 1}</span>
                <span className={`${styles.answerPreviewItemAnswer} type-small`}>{item.answer}</span>
                {item.explanationRequested ? (
                  <span className={`${styles.answerPreviewItemFlag} type-small`} title="자세한 설명 요청">Flag</span>
                ) : null}
              </button>
            </li>
          ))}
        </ol>
      ) : <p className={`${styles.answerPreviewEmpty} type-small`}>문항이 없습니다.</p>}
      <Button variant="secondary" type="button" onClick={onCopy}>
        <Copy aria-hidden="true" /> 문항 포함 답안 복사
      </Button>
    </div>
  );
}

// 화면 폭 기반 Sidebar 표현 방식 판별
function useViewportMatch(query: string, fallback: boolean) {
  const [matches, setMatches] = useState(fallback);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;

    const mediaQuery = window.matchMedia(query);
    const updateMatches = () => setMatches(mediaQuery.matches);
    updateMatches();
    mediaQuery.addEventListener("change", updateMatches);
    return () => mediaQuery.removeEventListener("change", updateMatches);
  }, [query]);

  return matches;
}

// Desktop Sidebar와 Compact Drawer가 함께 사용하는 저장 문제 이력
// 제목 실제 폭과 Viewport 폭 기준 Overflow 이동 거리 계산
function QuizTitle({ title }: { title: string }) {
  const viewportRef = useRef<HTMLSpanElement | null>(null);
  const titleRef = useRef<HTMLSpanElement | null>(null);

  const updateOverflow = useCallback(() => {
    const viewport = viewportRef.current;
    const titleElement = titleRef.current;
    if (!viewport || !titleElement) return;

    const overflow = Math.max(0, titleElement.scrollWidth - viewport.clientWidth);
    titleElement.dataset.overflow = overflow > 0 ? "true" : "false";
    titleElement.style.setProperty("--quiz-title-overflow", `${overflow}px`);
    titleElement.style.setProperty("--quiz-title-slide-duration", `${Math.max(2500, Math.round(overflow / 40 * 1000))}ms`);
  }, []);

  useEffect(() => {
    updateOverflow();
    const viewport = viewportRef.current;
    if (!viewport) return undefined;

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateOverflow);
    observer?.observe(viewport);
    window.addEventListener("resize", updateOverflow);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateOverflow);
    };
  }, [title, updateOverflow]);

  return (
    <span className={styles.savedQuizTitleViewport} ref={viewportRef}>
      <span className={`${styles.savedQuizTitle} type-small`} ref={titleRef} title={title}>{title}</span>
    </span>
  );
}

// 목록에 표시할 수정 날짜 한국어 변환
function formatQuizDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", timeZone: "Asia/Seoul" }).format(date);
}

function SavedQuizHistory({
  drawer,
  open = true,
  collapsed = false,
  view,
  currentQuizId,
  quizzes,
  subjects,
  expandedSubjectIds,
  loading,
  loaded,
  actionQuizId,
  detailLoading,
  subjectMenuId,
  quizMenuId,
  openMenuAnchorRef,
  openMenuPopoverRef,
  onClose,
  onNewQuiz,
  onSelectAll,
  onLoad,
  onDelete,
  onToggleSubject,
  onCreateSubject,
  onOpenSubjectMenu,
  onRenameSubject,
  onDeleteSubject,
  onOpenQuizMenu,
  onMoveQuiz,
  onCloseMenus,
}: {
  drawer: boolean;
  open?: boolean;
  collapsed?: boolean;
  view: QuizView;
  currentQuizId: number | null;
  quizzes: QuizSummary[];
  subjects: QuizSubject[];
  expandedSubjectIds: ReadonlySet<number>;
  loading: boolean;
  loaded: boolean;
  actionQuizId: number | null;
  detailLoading: boolean;
  subjectMenuId: number | null;
  quizMenuId: number | null;
  openMenuAnchorRef: RefObject<HTMLLIElement | null>;
  openMenuPopoverRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onNewQuiz: () => void;
  onSelectAll: () => void;
  onLoad: (quizId: number) => void;
  onDelete: (quizId: number) => void;
  onToggleSubject: (subjectId: number) => void;
  onCreateSubject: () => void;
  onOpenSubjectMenu: (subjectId: number) => void;
  onRenameSubject: (subject: QuizSubject) => void;
  onDeleteSubject: (subject: QuizSubject) => void;
  onOpenQuizMenu: (quizId: number) => void;
  onMoveQuiz: (quiz: QuizSummary) => void;
  onCloseMenus: () => void;
}) {
  const unassignedQuizzes = quizzes.filter((quiz) => quiz.subjectId === null);
  const [unassignedLimit, setUnassignedLimit] = useState(5);
  const [subjectLimits, setSubjectLimits] = useState<Record<number, number>>({});
  const [menuPosition, setMenuPosition] = useState<MenuPosition | null>(null);
  const activeSubject = subjectMenuId === null ? null : subjects.find((subject) => subject.id === subjectMenuId) ?? null;
  const activeQuiz = quizMenuId === null ? null : quizzes.find((quiz) => quiz.id === quizMenuId) ?? null;

  // Viewport 안쪽 고정 메뉴 좌표 계산
  const setMenuAnchor = (button: HTMLButtonElement, menuHeight: number) => {
    const rect = button.getBoundingClientRect();
    const menuWidth = 128;
    setMenuPosition({
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8)),
      left: Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)),
    });
  };

  const renderQuiz = (quiz: QuizSummary, nested = false) => (
    <li
      className={`${styles.savedQuizItem} ${nested ? styles.subjectQuizItem : ""} ${currentQuizId === quiz.id ? styles.savedQuizItemActive : ""}`}
      key={quiz.id}
      ref={quizMenuId === quiz.id ? openMenuAnchorRef : undefined}
    >
      <button
        className={styles.savedQuizLoad}
        type="button"
        onClick={() => onLoad(quiz.id)}
        disabled={actionQuizId !== null && !detailLoading}
        aria-current={currentQuizId === quiz.id ? "page" : undefined}
      >
        <QuizTitle title={quiz.title} />
      </button>
      <div className={`${styles.savedQuizActions} ${quizMenuId === quiz.id ? styles.savedQuizActionsOpen : ""}`} role="group" aria-label={`${quiz.title} 작업`}>
        <button
          className={styles.savedQuizMenuButton}
          type="button"
          aria-haspopup="menu"
          aria-label={`${quiz.title} 과목 이동 메뉴`}
          aria-expanded={quizMenuId === quiz.id}
          onClick={(event) => {
            event.stopPropagation();
            setMenuAnchor(event.currentTarget, 48);
            onOpenQuizMenu(quiz.id);
          }}
          disabled={actionQuizId !== null}
        >
          <MoreHorizontal aria-hidden="true" />
        </button>
        <button
          className={styles.savedQuizDelete}
          type="button"
          aria-label={`${quiz.title} 삭제`}
          onClick={(event) => {
            event.stopPropagation();
            onDelete(quiz.id);
          }}
          disabled={actionQuizId !== null}
        >
          <Trash2 aria-hidden="true" />
        </button>
      </div>
    </li>
  );

  return (
    <>
    <aside
      aria-label="저장된 문제"
      aria-hidden={collapsed || drawer && !open ? true : undefined}
      className={`${styles.quizHistory} ${collapsed ? styles.quizHistoryCollapsed : ""} ${drawer && open ? styles.quizHistoryOpen : ""}`}
      id="quiz-history"
      inert={collapsed || drawer && !open}
      tabIndex={-1}
    >
      <div className={styles.quizHistoryScroll} onScroll={onCloseMenus}>
        <nav className={styles.quizNavigation} aria-label="Quiz">
          <h2 className={`${styles.quizNavigationTitle} type-small`}>Quiz</h2>
          <button className={styles.quizNavigationButton} type="button" onClick={onNewQuiz}>
            <Plus aria-hidden="true" />
            <span>새 퀴즈</span>
          </button>
          <button
            className={`${styles.quizNavigationButton} ${view === "home" ? styles.quizNavigationButtonActive : ""}`}
            type="button"
            aria-current={view === "home" ? "page" : undefined}
            onClick={onSelectAll}
          >
            <LayoutList aria-hidden="true" />
            <span>전체 퀴즈</span>
            <span className={styles.quizNavigationCount}>{quizzes.length}</span>
          </button>
        </nav>
        {loading ? <p className="type-body" aria-busy="true">목록을 불러오는 중입니다.</p> : null}
        <section className={styles.subjectSection} aria-labelledby="quiz-subjects-title">
        <div className={styles.subjectSectionHeader}>
          <h3 className="type-small" id="quiz-subjects-title">과목</h3>
          <div className={styles.subjectSectionActions}>
            <button className={styles.subjectAddButton} type="button" aria-label="과목 추가" onClick={onCreateSubject}>
              <Plus aria-hidden="true" />
            </button>
            {drawer ? (
              <button className={styles.quizHistoryClose} type="button" aria-label="저장된 문제 닫기" onClick={onClose}>
                <X aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
        <ul className={styles.subjectList} aria-busy={actionQuizId !== null}>
          {subjects.map((subject) => {
            const subjectQuizzes = quizzes.filter((quiz) => quiz.subjectId === subject.id);
            const expanded = expandedSubjectIds.has(subject.id);
            const visibleCount = subjectLimits[subject.id] ?? 5;
            return (
              <li className={styles.subjectItem} key={subject.id} ref={subjectMenuId === subject.id ? openMenuAnchorRef : undefined}>
                <div className={`${styles.subjectRow} ${subjectMenuId === subject.id ? styles.subjectRowMenuOpen : ""}`}>
                  <button
                    className={styles.subjectToggle}
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${subject.name} 과목 ${expanded ? "접기" : "펼치기"}`}
                    onClick={() => onToggleSubject(subject.id)}
                  >
                    {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    {expanded ? <FolderOpen aria-hidden="true" /> : <Folder aria-hidden="true" />}
                    <span className={`${styles.subjectName} type-small`} title={subject.name}>{subject.name}</span>
                  </button>
                  <button
                    className={styles.subjectMenuButton}
                    type="button"
                    aria-haspopup="menu"
                    aria-label={`${subject.name} 과목 메뉴`}
                    aria-expanded={subjectMenuId === subject.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      setMenuAnchor(event.currentTarget, 88);
                      onOpenSubjectMenu(subject.id);
                    }}
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </button>
                </div>
                {expanded ? (
                  subjectQuizzes.length > 0 ? (
                    <>
                      <ol className={styles.subjectQuizList}>{subjectQuizzes.slice(0, visibleCount).map((quiz) => renderQuiz(quiz, true))}</ol>
                      {subjectQuizzes.length > visibleCount ? (
                        <button
                          className={`${styles.savedQuizMoreButton} type-small`}
                          type="button"
                          onClick={() => setSubjectLimits((current) => ({ ...current, [subject.id]: visibleCount + 5 }))}
                        >더 보기</button>
                      ) : null}
                    </>
                  ) : <p className={`${styles.subjectEmpty} type-small`}>저장된 퀴즈가 없습니다.</p>
                ) : null}
              </li>
            );
          })}
        </ul>
        </section>
        <section className={styles.unassignedSection} aria-labelledby="saved-quizzes-title">
          <h3 className="type-small" id="saved-quizzes-title">저장된 퀴즈</h3>
          {unassignedQuizzes.length > 0 ? (
            <>
              <ol className={styles.savedQuizList} aria-labelledby="saved-quizzes-title" aria-busy={actionQuizId !== null}>
                {unassignedQuizzes.slice(0, unassignedLimit).map((quiz) => renderQuiz(quiz))}
              </ol>
              {unassignedQuizzes.length > unassignedLimit ? (
                <button className={`${styles.savedQuizMoreButton} type-small`} type="button" onClick={() => setUnassignedLimit((count) => count + 5)}>더 보기</button>
              ) : null}
            </>
          ) : null}
          {!loading && loaded && quizzes.length === 0 ? (
            <div className={styles.savedQuizEmpty}>
              <p className="type-body">저장된 문제가 없습니다.</p>
            </div>
          ) : null}
        </section>
      </div>
    </aside>
    {menuPosition && typeof document !== "undefined" && (activeQuiz || activeSubject) ? createPortal(
      <div className={`${dropdownStyles.popupSurface} ${dropdownStyles.menuPopup}`} ref={openMenuPopoverRef} role="menu" style={menuPosition}>
        {activeQuiz ? <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onMoveQuiz(activeQuiz)}>과목 이동</button> : null}
        {activeSubject ? (
          <>
            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onRenameSubject(activeSubject)}>이름 변경</button>
            <button className={`${dropdownStyles.menuItem} ${dropdownStyles.menuItemDanger}`} type="button" role="menuitem" onClick={() => onDeleteSubject(activeSubject)}>과목 삭제</button>
          </>
        ) : null}
      </div>,
      document.body,
    ) : null}
    </>
  );
}

// 기존 Quiz Engine과 개인 저장 Workspace를 결합한 화면
export default function QuizScreen() {
  return (
    <NotificationProvider topOffset="calc(var(--portfolio-header-height, var(--space-64)) + var(--space-20))" variant="quiz">
      <QuizScreenContent />
    </NotificationProvider>
  );
}

function QuizScreenContent() {
  const router = useRouter();
  const { hasTool, user } = useToolsSession();
  const { notify } = useNotification();
  const quizEnabled = hasTool("QUIZ");
  const [jsonInput, setJsonInput] = useState("");
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const [fileBatchBusy, setFileBatchBusy] = useState(false);
  const [registrationError, setRegistrationError] = useState("");
  const [registrationSuccess, setRegistrationSuccess] = useState("");
  const [fileItems, setFileItems] = useState<FileRegistrationItem[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [quizJson, setQuizJson] = useState<unknown | null>(null);
  const [exam, setExam] = useState<QuizExam | null>(null);
  const [answers, setAnswers] = useState<QuizAnswers>({});
  const [explanationRequests, setExplanationRequests] = useState<QuizQuestionReference[]>([]);
  const [savedQuizId, setSavedQuizId] = useState<number | null>(null);
  const [savedTitle, setSavedTitle] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState<QuizWorkspaceSnapshot | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<"saving" | "error" | null>(null);
  const [saveInProgress, setSaveInProgress] = useState(false);
  const [workspaceView, setWorkspaceView] = useState<QuizView>("home");
  const [historyCollapsed, setHistoryCollapsed] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [answerDrawerOpen, setAnswerDrawerOpen] = useState(false);
  const [savedQuizzes, setSavedQuizzes] = useState<QuizSummary[]>([]);
  const [subjects, setSubjects] = useState<QuizSubject[]>([]);
  const [sidebarOwnerId, setSidebarOwnerId] = useState<number | null>(null);
  const [savedSubjectId, setSavedSubjectId] = useState<number | null>(null);
  const [expandedSubjectIds, setExpandedSubjectIds] = useState<Set<number>>(() => new Set());
  const [savedLoading, setSavedLoading] = useState(false);
  const [savedListLoaded, setSavedListLoaded] = useState(false);
  const [savedLoadError, setSavedLoadError] = useState("");
  const [actionQuizId, setActionQuizId] = useState<number | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [confirmation, setConfirmation] = useState<QuizConfirmation | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [subjectDialog, setSubjectDialog] = useState<SubjectDialog | null>(null);
  const [subjectName, setSubjectName] = useState("");
  const [subjectError, setSubjectError] = useState("");
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [subjectToDelete, setSubjectToDelete] = useState<QuizSubject | null>(null);
  const [moveQuiz, setMoveQuiz] = useState<QuizSummary | null>(null);
  const [moveSubjectId, setMoveSubjectId] = useState<number | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveSubjectId, setSaveSubjectId] = useState<number | null>(null);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [navigationBusy, setNavigationBusy] = useState(false);
  const [subjectMenuId, setSubjectMenuId] = useState<number | null>(null);
  const [quizMenuId, setQuizMenuId] = useState<number | null>(null);
  const confirmInFlight = useRef(false);
  const directRegistrationInFlight = useRef(false);
  const fileBatchInFlight = useRef(false);
  const fileItemSequence = useRef(0);
  const navigationSequence = useRef(0);
  const pendingNavigationRef = useRef<PendingNavigation | null>(null);
  const saveRequest = useRef(0);
  const saveInFlight = useRef(false);
  const sidebarRequest = useRef(0);
  const detailRequest = useRef(0);
  const detailSelection = useRef<number | null>(null);
  const sidebarOwnerRef = useRef<number | null>(null);
  const currentUserId = useRef(user.id);
  const openMenuAnchorRef = useRef<HTMLLIElement | null>(null);
  const openMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const compactHistoryToggle = useRef<HTMLButtonElement | null>(null);
  const jsonInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreHistoryFocus = useRef(false);
  const isDesktop = useViewportMatch("(min-width: 1024px)", true);
  const currentSnapshot = useMemo(() => exam && quizJson !== null ? createQuizWorkspaceSnapshot({
    title: savedTitle,
    subjectId: saveDialogOpen ? saveSubjectId : savedSubjectId,
    quizJson,
    answers,
    explanationRequests,
  }) : null, [answers, exam, explanationRequests, quizJson, saveDialogOpen, saveSubjectId, savedSubjectId, savedTitle]);
  const hasPendingFiles = fileItems.some((item) => item.file !== null && item.status !== "success");
  const hasJsonDraft = hasQuizJsonDraft(jsonInput, quizJson, quizJson === null);
  const dirty = Boolean(exam && (savedQuizId === null || savedSnapshot === null))
    || Boolean(currentSnapshot && savedSnapshot && hasQuizWorkspaceChanges(currentSnapshot, savedSnapshot))
    || hasJsonDraft
    || hasPendingFiles;
  const navigationDraftDescription = [
    hasJsonDraft ? exam ? "Quiz JSON 수정 초안" : "등록 전 JSON 입력" : "",
    hasPendingFiles ? "처리하지 않은 첨부 파일" : "",
  ].filter(Boolean).join(" 및 ");
  const hasAnswerChanges = Boolean(currentSnapshot && (savedSnapshot
    ? currentSnapshot.answers !== savedSnapshot.answers
      || currentSnapshot.explanationRequests !== savedSnapshot.explanationRequests
    : currentSnapshot.answers !== "[]" || currentSnapshot.explanationRequests !== "[]"));
  const hasMetadataChanges = Boolean(currentSnapshot && savedSnapshot
    && (currentSnapshot.title !== savedSnapshot.title || currentSnapshot.subjectId !== savedSnapshot.subjectId));
  const navigationChangeDescription = [
    savedQuizId === null && exam ? "새 Quiz" : "",
    hasMetadataChanges ? "저장 제목·과목" : "",
    hasAnswerChanges ? "답안·설명 요청" : "",
  ].filter(Boolean).join(" 및 ");
  const saveStatus: SaveStatus = saveInProgress ? "saving" : saveFeedback
    ?? (savedQuizId === null ? "unsaved" : dirty ? "changes" : "saved");
  const workspaceState = {
    ownerId: user.id,
    quizId: savedQuizId,
    snapshot: currentSnapshot,
    hasJsonDraft,
    hasPendingFiles,
    dirty,
  };
  const workspaceStateRef = useRef(workspaceState);
  const guardState: QuizGuardState = {
    dirty,
    hasDraft: hasJsonDraft || hasPendingFiles,
    shouldWarn: dirty || registrationBusy || fileBatchBusy || saveInProgress,
    canSave: Boolean(dirty && currentSnapshot && exam && quizJson !== null
      && !hasJsonDraft && !hasPendingFiles && !registrationBusy && !fileBatchBusy
      && !saveInProgress && savedTitle.trim()),
    canDiscard: !registrationBusy && !fileBatchBusy && !saveInProgress,
  };
  const guardStateRef = useRef(guardState);
  useEffect(() => {
    workspaceStateRef.current = {
      ownerId: user.id,
      quizId: savedQuizId,
      snapshot: currentSnapshot,
      hasJsonDraft,
      hasPendingFiles,
      dirty,
    };
    guardStateRef.current = {
      dirty,
      hasDraft: hasJsonDraft || hasPendingFiles,
      shouldWarn: dirty || registrationBusy || fileBatchBusy || saveInProgress,
      canSave: Boolean(dirty && currentSnapshot && exam && quizJson !== null
        && !hasJsonDraft && !hasPendingFiles && !registrationBusy && !fileBatchBusy
        && !saveInProgress && savedTitle.trim()),
      canDiscard: !registrationBusy && !fileBatchBusy && !saveInProgress,
    };
  }, [user.id, savedQuizId, currentSnapshot, hasJsonDraft, hasPendingFiles, dirty,
    registrationBusy, fileBatchBusy, saveInProgress, exam, quizJson, savedTitle]);
  const answerPreview = useMemo(
    () => exam ? getQuizAnswerPreview(exam, answers, explanationRequests) : null,
    [answers, exam, explanationRequests],
  );
  const sidebarMatchesUser = sidebarOwnerId === user.id;
  const activeQuizRef = useRef({ id: savedQuizId, dirty });
  const currentExamRef = useRef(exam);

  // 이탈 확인을 위한 단일 Pending Navigation 보관
  const openNavigationGuard = (request: PendingNavigation) => {
    if (pendingNavigationRef.current) return false;
    pendingNavigationRef.current = request;
    setPendingNavigation(request);
    return true;
  };

  // 확인 완료 후 보류한 내부 경로 또는 History 이동 실행
  const continuePendingNavigation = (requestId: number) => {
    const request = pendingNavigationRef.current;
    if (!request || request.id !== requestId) return;
    pendingNavigationRef.current = null;
    setPendingNavigation(null);
    if (request.kind === "link") router.push(request.href);
    else request.resume?.();
  };

  // 이탈 확인 취소 시 화면과 History 위치 보존
  const cancelPendingNavigation = () => {
    const request = pendingNavigationRef.current;
    if (!request || navigationBusy) return;
    pendingNavigationRef.current = null;
    setPendingNavigation(null);
    request.cancel?.(new DOMException("Quiz 이동 취소", "AbortError"));
  };

  // 사용자가 선택한 작업 유형에 따라 브라우저 내부 이동 보류
  useEffect(() => {
    const handleLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")
        || link.target && link.target !== "_self") return;

      let destination: URL;
      try {
        destination = new URL(link.href, window.location.href);
      } catch {
        return;
      }
      if ((destination.protocol !== "http:" && destination.protocol !== "https:")
        || destination.origin !== window.location.origin
        || destination.pathname === window.location.pathname && destination.search === window.location.search) return;

      const guard = guardStateRef.current;
      if (!guard.shouldWarn) return;
      event.preventDefault();
      if (pendingNavigationRef.current) {
        notify({ type: "warning", title: "이동 확인 중", message: "현재 이동 확인을 마친 뒤 다시 시도하세요." });
        return;
      }
      if (!guard.canDiscard) {
        notify({ type: "warning", title: "요청 처리 중", message: "등록 또는 저장 요청이 끝난 뒤 다시 이동하세요." });
        return;
      }
      openNavigationGuard({
        id: ++navigationSequence.current,
        kind: "link",
        href: `${destination.pathname}${destination.search}${destination.hash}`,
      });
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!guardStateRef.current.shouldWarn) return;
      event.preventDefault();
      event.returnValue = "";
    };

    const handleNavigate = (event: Event) => {
      const navigationEvent = event as Event & {
        canIntercept?: boolean;
        navigationType?: string;
        destination?: { url: string };
        intercept?: (options: { handler: () => Promise<void> }) => void;
      };
      const guard = guardStateRef.current;
      if (navigationEvent.navigationType !== "traverse" || !guard.shouldWarn
        || !navigationEvent.canIntercept || !navigationEvent.intercept || !navigationEvent.destination?.url) return;

      let destination: URL;
      try {
        destination = new URL(navigationEvent.destination.url, window.location.href);
      } catch {
        return;
      }
      if (destination.origin !== window.location.origin) return;

      try {
        navigationEvent.intercept({
          handler: () => new Promise<void>((resolve, reject) => {
            const opened = openNavigationGuard({
              id: ++navigationSequence.current,
              kind: "history",
              href: destination.href,
              resume: resolve,
              cancel: reject,
            });
            if (!opened) reject(new DOMException("다른 Quiz 이동 확인 중", "AbortError"));
          }),
        });
      } catch {
        notify({ type: "warning", title: "이동 확인을 시작하지 못함", message: "현재 화면에서 다시 이동을 시도하세요." });
      }
    };

    document.addEventListener("click", handleLinkClick, true);
    window.addEventListener("beforeunload", handleBeforeUnload);
    const navigationApi = (window as Window & { navigation?: EventTarget }).navigation;
    navigationApi?.addEventListener("navigate", handleNavigate);
    return () => {
      document.removeEventListener("click", handleLinkClick, true);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      navigationApi?.removeEventListener("navigate", handleNavigate);
      const request = pendingNavigationRef.current;
      if (request?.kind === "history") {
        pendingNavigationRef.current = null;
        request.cancel?.(new DOMException("Quiz 화면 종료", "AbortError"));
      }
    };
  }, [notify, router]);

  useEffect(() => {
    activeQuizRef.current = { id: savedQuizId, dirty };
  }, [dirty, savedQuizId]);

  useEffect(() => {
    currentExamRef.current = exam;
  }, [exam]);

  // Quiz 진입과 변경 직후 과목과 저장 Quiz 목록 병렬 갱신
  const loadSavedQuizzes = useCallback(async () => {
    const ownerId = user.id;
    const requestId = ++sidebarRequest.current;
    if (sidebarOwnerRef.current !== null && sidebarOwnerRef.current !== ownerId) {
      setSavedQuizzes([]);
      setSubjects([]);
      setSavedListLoaded(false);
      setExpandedSubjectIds(new Set());
      setSubjectMenuId(null);
      setQuizMenuId(null);
      setSavedSubjectId(null);
    }
    sidebarOwnerRef.current = null;
    setSidebarOwnerId(null);
    setSavedLoading(true);
    setSavedLoadError("");
    try {
      const [quizResponse, subjectResponse] = await Promise.all([getQuizzes(), getQuizSubjects()]);
      if (requestId !== sidebarRequest.current || ownerId !== currentUserId.current) return;
      setSavedQuizzes(quizResponse.items);
      setSubjects(subjectResponse.items);
      const activeQuiz = activeQuizRef.current;
      if (activeQuiz.id !== null && !quizResponse.items.some((quiz) => quiz.id === activeQuiz.id)) {
        setSavedQuizId(null);
        if (activeQuiz.dirty) {
          setSavedSnapshot(null);
        } else {
          setJsonInput("");
          setQuizJson(null);
          setExam(null);
          setAnswers({});
          setExplanationRequests([]);
          setSavedTitle("");
          setSavedSubjectId(null);
          setSavedSnapshot(null);
          setWorkspaceView("home");
        }
      }
      sidebarOwnerRef.current = ownerId;
      setSidebarOwnerId(ownerId);
      setSavedListLoaded(true);
    } catch (caught) {
      if (requestId !== sidebarRequest.current || ownerId !== currentUserId.current) return;
      sidebarOwnerRef.current = ownerId;
      setSidebarOwnerId(ownerId);
      setSavedListLoaded(false);
      setSavedLoadError(formatQuizError(caught));
      notify({ type: "error", title: "저장 목록 불러오기 실패", message: formatQuizError(caught) });
    } finally {
      if (requestId === sidebarRequest.current) setSavedLoading(false);
    }
  }, [notify, user.id]);

  // 계정 전환 시 이전 목록 요청 무효화
  useEffect(() => {
    if (currentUserId.current !== user.id) {
      saveRequest.current += 1;
      saveInFlight.current = false;
      setSaveInProgress(false);
      detailRequest.current += 1;
      detailSelection.current = null;
      setJsonInput("");
      setQuizJson(null);
      setExam(null);
      setAnswers({});
      setExplanationRequests([]);
      setAnswerDrawerOpen(false);
      setSavedQuizId(null);
      setSavedSubjectId(null);
      setSavedTitle("");
      setSavedQuizzes([]);
      setSubjects([]);
      setSavedListLoaded(false);
      setSavedLoadError("");
      setActionQuizId(null);
      setDetailLoading(false);
      setFileItems([]);
      setRegistrationError("");
      setRegistrationSuccess("");
      setSavedSnapshot(null);
      setSaveFeedback(null);
      setWorkspaceView("home");
    }
    currentUserId.current = user.id;
    sidebarRequest.current += 1;
  }, [user.id]);

  useEffect(() => {
    if (quizEnabled) {
      void Promise.resolve().then(loadSavedQuizzes);
    }
  }, [quizEnabled, loadSavedQuizzes, user.id]);

  useEffect(() => {
    if (subjectMenuId === null && quizMenuId === null) return;

    // 메뉴 영역 밖 입력과 Escape 키의 메뉴 닫기
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Node && (
        openMenuAnchorRef.current?.contains(event.target)
        || openMenuPopoverRef.current?.contains(event.target)
      )) return;
      setSubjectMenuId(null);
      setQuizMenuId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSubjectMenuId(null);
      setQuizMenuId(null);
    };
    document.addEventListener("pointerdown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [quizMenuId, subjectMenuId]);

  // Desktop 전환 시 Compact Drawer 종료
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;

    const desktopQuery = window.matchMedia("(min-width: 1024px)");
    const closeDrawersOnDesktop = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setHistoryOpen(false);
        setAnswerDrawerOpen(false);
      }
    };
    desktopQuery.addEventListener("change", closeDrawersOnDesktop);
    return () => desktopQuery.removeEventListener("change", closeDrawersOnDesktop);
  }, []);

  // Tablet·Mobile 이력 Drawer의 Escape 종료와 배경 Scroll 잠금
  useEffect(() => {
    if (!historyOpen || isDesktop) return undefined;

    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHistoryOpen(false);
    };
    const keepFocusInDrawer = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const drawer = document.getElementById("quiz-history");
      if (!drawer) return;
      // Drawer 양 끝을 넘어가는 Tab 포커스 순환
      const focusable = [...drawer.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])")];
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === drawer)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("keydown", keepFocusInDrawer);
    document.getElementById("quiz-history")?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("keydown", keepFocusInDrawer);
      restoreHistoryFocus.current = true;
    };
  }, [historyOpen, isDesktop]);

  // Drawer 종료 후 원래 열기 Control로 포커스 복원
  useEffect(() => {
    if (historyOpen || !restoreHistoryFocus.current) return;

    compactHistoryToggle.current?.focus();
    restoreHistoryFocus.current = false;
  }, [historyOpen]);

  if (!quizEnabled) {
    return (
      <main className={styles.toolsPage}>
        <div className="content-container">
          <header className={styles.pageHeader}><h1 className="type-heading">Quiz</h1></header>
          <div className={styles.emptyState}>
            <h2 className="type-title">요청한 Tool을 찾을 수 없습니다</h2>
            <p className="type-body">현재 사용할 수 있는 Tool 목록을 확인해 주세요.</p>
          </div>
        </div>
      </main>
    );
  }

  const markChanged = () => setSaveFeedback(null);

  // 기존 Parser 검증 후 신규 미저장 Workspace 교체
  const loadJson = () => {
    try {
      const parsedExam = parseExamJson(jsonInput);
      const parsedJson: unknown = JSON.parse(jsonInput);
      setQuizJson(parsedJson);
      setExam(parsedExam);
      setAnswers({});
      setExplanationRequests([]);
      setSavedQuizId(null);
      setSavedSnapshot(null);
      setSavedSubjectId(null);
      setSavedTitle(parsedExam.title?.trim() ?? "");
      setSaveFeedback(null);
      setWorkspaceView("solver");
      notify({ type: "success", title: "문제 불러오기 완료", message: "문제를 정상적으로 불러왔습니다." });
    } catch (caught) {
      notify({ type: "error", title: "문제 불러오기 실패", message: caught instanceof Error ? caught.message : "JSON 내용을 확인하세요." });
    }
  };

  // 미저장 Workspace가 있을 때 사이트 확인 Dialog 우선 표시
  const handleLoad = () => {
    if (registrationBusy || fileBatchBusy || saveInFlight.current) {
      notify({ type: "warning", title: "문제를 불러올 수 없음", message: "등록 또는 저장 요청이 끝난 뒤 다시 시도하세요." });
      return;
    }
    if (exam && dirty) {
      openNavigationGuard({
        id: ++navigationSequence.current,
        kind: "workspace",
        href: "새 JSON 불러오기",
        resume: loadJson,
      });
      return;
    }
    loadJson();
  };

  // 신규 입력·선택 Workspace와 미완료 파일 초안 초기화
  const resetWorkspace = () => {
    setJsonInput("");
    setQuizJson(null);
    setExam(null);
    setAnswers({});
    setExplanationRequests([]);
    setAnswerDrawerOpen(false);
    setSavedQuizId(null);
    setSavedSubjectId(null);
    setSavedTitle("");
    setSavedSnapshot(null);
    setSaveFeedback(null);
    setFileItems([]);
    setRegistrationError("");
    setRegistrationSuccess("");
    setWorkspaceView("home");
  };

  // 풀이 초기화와 등록 전 Draft 초기화를 서로 분리
  const handleReset = () => {
    if (registrationBusy || fileBatchBusy || saveInFlight.current) {
      notify({ type: "warning", title: "초기화할 수 없음", message: "등록 또는 저장 요청이 끝난 뒤 다시 시도하세요." });
      return;
    }
    if (exam && workspaceView === "solver") {
      const hasAnswers = Object.values(answers).some((value) => Array.isArray(value)
        ? value.length > 0
        : Boolean(value.trim()));
      if (hasAnswers || explanationRequests.length > 0) setConfirmation({ kind: "reset-answers" });
      return;
    }
    if (dirty) {
      setConfirmation({ kind: "reset-draft" });
      return;
    }
    resetWorkspace();
  };

  // 입력 Snapshot만 저장하고 진행 중 새 JSON은 유지
  const handleRegisterDraft = async () => {
    if (directRegistrationInFlight.current || fileBatchInFlight.current) return;
    directRegistrationInFlight.current = true;
    setRegistrationBusy(true);
    setRegistrationError("");
    setRegistrationSuccess("");
    const snapshot = jsonInput;
    let registration: ReturnType<typeof parseQuizRegistrationJson>;
    try {
      registration = parseQuizRegistrationJson(snapshot);
    } catch (caught) {
      setRegistrationError(caught instanceof Error ? caught.message : "Quiz JSON을 확인하세요.");
      directRegistrationInFlight.current = false;
      setRegistrationBusy(false);
      return;
    }

    const ownerId = user.id;
    try {
      const saved = await createQuiz({ title: registration.title, quizJson: registration.quizJson, responseJson: {}, subjectId: null });
      if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0) {
        throw new Error("등록 응답에서 Quiz ID를 확인하지 못했습니다.");
      }
      if (ownerId !== currentUserId.current) return;
      setRegistrationSuccess("퀴즈 등록 완료");
      if (jsonInputRef.current?.value === snapshot) setJsonInput("");
      void loadSavedQuizzes();
    } catch (caught) {
      if (ownerId !== currentUserId.current) return;
      const message = formatQuizError(caught);
      const uncertain = caught instanceof ApiNetworkError
        || !(caught instanceof ApiError)
        || caught.status >= 500;
      setRegistrationError(uncertain
        ? `${message} 서버 저장 여부를 확인할 수 없습니다. 목록을 확인한 뒤 다시 등록하세요. 재등록 시 중복 생성 가능성이 있습니다.`
        : message);
      if (uncertain) void loadSavedQuizzes();
    } finally {
      directRegistrationInFlight.current = false;
      setRegistrationBusy(false);
    }
  };

  // 선택 또는 Drop 파일의 순차 검증·단건 등록
  const processFileItems = async (files: File[], retryItems?: FileRegistrationItem[]) => {
    if (directRegistrationInFlight.current || fileBatchInFlight.current) {
      setRegistrationError("현재 Quiz 등록이 진행 중입니다. 완료된 뒤 파일을 다시 첨부하세요.");
      return;
    }
    const items = retryItems ?? files.map((file) => ({
      id: ++fileItemSequence.current,
      name: file.name,
      file,
      status: "pending" as const,
    }));
    if (items.length === 0) return;

    fileBatchInFlight.current = true;
    setFileBatchBusy(true);
    setRegistrationError("");
    setRegistrationSuccess("");
    const ownerId = user.id;
    const itemIds = new Set(items.map((item) => item.id));
    if (retryItems) {
      setFileItems((current) => current.map((item) => itemIds.has(item.id)
        ? { ...item, status: "pending", message: undefined }
        : item));
    } else {
      setFileItems((current) => [...current, ...items]);
    }

    let refreshList = false;
    try {
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        if (ownerId !== currentUserId.current) {
          setFileItems((current) => current.map((candidate) => itemIds.has(candidate.id)
            && candidate.status !== "success"
            ? { ...candidate, status: "pending", message: "계정이 변경되어 등록을 멈췄습니다." }
            : candidate));
          break;
        }

        setFileItems((current) => current.map((candidate) => candidate.id === item.id
          ? { ...candidate, status: "validating", message: undefined }
          : candidate));
        let requestSent = false;
        try {
          if (!item.file) throw new Error("다시 등록할 파일이 없습니다. 파일을 다시 선택하세요.");
          if (!item.name.toLowerCase().endsWith(".json")) throw new Error(".json 파일만 등록할 수 있습니다.");
          if (item.file.size === 0) throw new Error("빈 파일입니다. JSON 내용을 확인하세요.");
          const source = await readQuizFile(item.file);
          if (ownerId !== currentUserId.current) return;
          const registration = parseQuizRegistrationJson(source);
          setFileItems((current) => current.map((candidate) => candidate.id === item.id
            ? { ...candidate, status: "registering" }
            : candidate));
          requestSent = true;
          const saved = await createQuiz({
            title: registration.title,
            quizJson: registration.quizJson,
            responseJson: {},
            subjectId: null,
          });
          if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0) {
            throw new Error("등록 응답에서 Quiz ID를 확인하지 못했습니다.");
          }
          refreshList = true;
          if (ownerId !== currentUserId.current) return;
          setFileItems((current) => current.map((candidate) => candidate.id === item.id
            ? { ...candidate, file: null, quizId: saved.id, status: "success", message: undefined }
            : candidate));
        } catch (caught) {
          if (ownerId !== currentUserId.current) return;
          const message = formatQuizError(caught);
          const uncertain = requestSent && (
            caught instanceof ApiNetworkError
            || !(caught instanceof ApiError)
            || caught.status >= 500
          );
          const fatal = uncertain
            || caught instanceof ApiError && [401, 403, 404].includes(caught.status);
          const status = uncertain ? "unknown" : "failed";
          setFileItems((current) => current.map((candidate) => candidate.id === item.id
            ? { ...candidate, status, message: uncertain ? `${message} 서버 저장 여부를 확인할 수 없습니다.` : message }
            : candidate));
          if (uncertain) refreshList = true;
          if (fatal) {
            setFileItems((current) => current.map((candidate) => itemIds.has(candidate.id)
              && candidate.id !== item.id
              && candidate.status === "pending"
              ? { ...candidate, message: "앞선 파일의 공통 오류로 대기 중입니다." }
              : candidate));
            break;
          }
        }
      }
      if (refreshList && ownerId === currentUserId.current) await loadSavedQuizzes();
    } finally {
      fileBatchInFlight.current = false;
      setFileBatchBusy(false);
    }
  };

  // 파일 선택 후 동일 파일 재선택이 가능하도록 input 상태 초기화
  const handleFileSelection = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void processFileItems(files);
  };

  // Browser 파일 열기 대신 현재 Quiz Composer에서 Drop 처리
  const handleFileDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropActive(false);
    void processFileItems(Array.from(event.dataTransfer.files));
  };

  // Drop 영역 기본 Browser 동작 차단
  const handleFileDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!fileBatchInFlight.current && !directRegistrationInFlight.current) setDropActive(true);
  };

  // 현재 Drop 영역을 벗어난 경우에만 강조 해제
  const handleFileDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) return;
    setDropActive(false);
  };

  // 완료·실패 첨부를 현재 브라우저 목록에서 제거
  const removeFileItem = (itemId: number) => {
    if (fileBatchInFlight.current) return;
    setFileItems((current) => current.filter((item) => item.id !== itemId));
  };

  // Failed·미확인·중단 파일만 선택적으로 재처리
  const retryFileItem = (itemId: number) => {
    const item = fileItems.find((candidate) => candidate.id === itemId);
    if (!item?.file) return;
    void processFileItems([item.file], [item]);
  };

  // 새 Quiz 시작 전 미저장 입력 보호
  const startNewQuiz = () => {
    if (registrationBusy || fileBatchBusy || saveInFlight.current) {
      notify({ type: "warning", title: "새 Quiz를 시작할 수 없음", message: "등록 또는 저장 요청이 끝난 뒤 다시 시도하세요." });
      return;
    }
    if (dirty) {
      openNavigationGuard({
        id: ++navigationSequence.current,
        kind: "workspace",
        href: "새 Quiz",
        resume: () => {
          setHistoryOpen(false);
          resetWorkspace();
          window.requestAnimationFrame(() => jsonInputRef.current?.focus());
        },
      });
      return;
    }
    setHistoryOpen(false);
    resetWorkspace();
    window.requestAnimationFrame(() => jsonInputRef.current?.focus());
  };

  // 전체 목록으로 이동하고 Tablet·Mobile Drawer 닫기
  const showAllQuizzes = () => {
    setWorkspaceView("home");
    setHistoryOpen(false);
    void loadSavedQuizzes();
  };

  // 저장 Dialog 표시 전 Quiz 입력 상태 검증
  const openSaveDialog = () => {
    if (!exam || quizJson === null) {
      setSaveFeedback("error");
      notify({ type: "error", title: "저장할 수 없음", message: "먼저 문제를 불러오세요." });
      return;
    }
    const title = savedTitle.trim();
    if (!title) {
      setSaveFeedback("error");
      notify({ type: "error", title: "저장할 수 없음", message: "저장 제목을 입력해 주세요." });
      return;
    }
    setSaveSubjectId(savedSubjectId);
    setSaveDialogOpen(true);
  };

  // 신규 POST 또는 기존 ID PATCH 기반 Workspace 저장
  const handleSave = async () => {
    if (!exam || quizJson === null || saveInFlight.current) return { success: false, clean: false };
    const title = savedTitle.trim();
    if (!title) {
      setSaveFeedback("error");
      notify({ type: "error", title: "저장할 수 없음", message: "저장 제목을 입력해 주세요." });
      return { success: false, clean: false };
    }
    const targetId = savedQuizId;
    const ownerId = user.id;
    const requestId = ++saveRequest.current;
    const subjectId = saveDialogOpen ? saveSubjectId : savedSubjectId;
    const submittedAnswers = Object.fromEntries(Object.entries(answers).map(([index, value]) => [
      index,
      Array.isArray(value) ? [...value] : value,
    ])) as QuizAnswers;
    const submittedRequests = explanationRequests.map((reference) => (
      typeof reference === "object" ? { ...reference } : reference
    ));
    const submittedSnapshot = createQuizWorkspaceSnapshot({
      title,
      subjectId,
      quizJson,
      answers: submittedAnswers,
      explanationRequests: submittedRequests,
    });
    saveInFlight.current = true;
    setSaveInProgress(true);
    setSaveFeedback("saving");
    try {
      const saved = targetId === null
        ? await createQuiz({
          title,
          quizJson,
          responseJson: submittedAnswers,
          explanationRequests: submittedRequests,
          subjectId,
        })
        : await updateQuiz(targetId, {
          title,
          responseJson: submittedAnswers,
          explanationRequests: submittedRequests,
          subjectId,
        });
      if (requestId !== saveRequest.current || ownerId !== currentUserId.current
        || ownerId !== workspaceStateRef.current.ownerId || targetId !== workspaceStateRef.current.quizId) {
        return { success: false, clean: false };
      }
      if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0 || targetId !== null && saved.id !== targetId) {
        throw new Error("저장 응답에서 Quiz ID를 확인하지 못했습니다.");
      }
      const latest = workspaceStateRef.current;
      const clean = latest.snapshot !== null
        && !latest.hasJsonDraft
        && !latest.hasPendingFiles
        && !hasQuizWorkspaceChanges(latest.snapshot, submittedSnapshot);
      setSavedQuizId(saved.id);
      setSavedSubjectId(saved.subjectId);
      setSavedSnapshot(submittedSnapshot);
      setSaveFeedback(null);
      if (saved.subjectId !== null) {
        setExpandedSubjectIds((current) => new Set(current).add(saved.subjectId!));
      }
      setSaveDialogOpen(false);
      notify(clean
        ? { type: "success", title: "저장 완료", message: `“${saved.title}”을 저장했습니다.` }
        : { type: "warning", title: "추가 변경사항 미저장", message: "제출 시점의 Quiz를 저장했습니다. 이후 입력은 저장되지 않았습니다." });
      void loadSavedQuizzes();
      return { success: true, clean };
    } catch (caught) {
      if (requestId !== saveRequest.current || ownerId !== currentUserId.current
        || ownerId !== workspaceStateRef.current.ownerId || targetId !== workspaceStateRef.current.quizId) {
        return { success: false, clean: false };
      }
      setSaveFeedback("error");
      notify({ type: "error", title: "저장 실패", message: formatQuizError(caught) });
      return { success: false, clean: false };
    } finally {
      if (requestId === saveRequest.current) {
        saveInFlight.current = false;
        setSaveInProgress(false);
        setSaveFeedback((current) => current === "saving" ? null : current);
      }
    }
  };

  // 저장 성공과 최신 입력 일치 확인 후 보류한 이동 실행
  const saveAndContinueNavigation = async () => {
    const request = pendingNavigationRef.current;
    if (!request || navigationBusy || !guardStateRef.current.canSave) return;
    setNavigationBusy(true);
    try {
      const result = await handleSave();
      if (!result.success || !result.clean || pendingNavigationRef.current?.id !== request.id) return;
      continuePendingNavigation(request.id);
    } finally {
      setNavigationBusy(false);
    }
  };

  // 저장 Quiz 상세의 기존 Parser·답안 구조 기반 안전 복원
  const restoreQuiz = async (quizId: number) => {
    const requestId = ++detailRequest.current;
    const requestOwnerId = user.id;
    detailSelection.current = quizId;
    setActionQuizId(quizId);
    setDetailLoading(true);
    try {
      const saved = await getQuiz(quizId);
      if (requestId !== detailRequest.current || requestOwnerId !== currentUserId.current) return false;
      const raw = JSON.stringify(saved.quizJson, null, 2);
      if (!raw) {
        throw new Error("저장된 문제 JSON이 올바르지 않습니다.");
      }
      const parsedExam = parseExamJson(raw);
      const restoredAnswers = restoreQuizAnswers(parsedExam, saved.responseJson);

      setJsonInput(raw);
      setQuizJson(saved.quizJson);
      setExam(parsedExam);
      setAnswers(restoredAnswers);
      setExplanationRequests(restoreExplanationRequests(parsedExam, saved.explanationRequests));
      setSavedQuizId(saved.id);
      setSavedTitle(saved.title);
      setSavedSubjectId(saved.subjectId);
      setSavedSnapshot(createQuizWorkspaceSnapshot({
        title: saved.title,
        subjectId: saved.subjectId,
        quizJson: saved.quizJson,
        answers: restoredAnswers,
        explanationRequests: restoreExplanationRequests(parsedExam, saved.explanationRequests),
      }));
      setSaveFeedback(null);
      if (saved.subjectId !== null) {
        setExpandedSubjectIds((current) => new Set(current).add(saved.subjectId!));
      }
      setWorkspaceView("solver");
      notify({ type: "info", title: "불러오기 완료", message: `“${saved.title}”을 불러왔습니다.` });
      setHistoryOpen(false);
      return true;
    } catch (caught) {
      if (requestId !== detailRequest.current || requestOwnerId !== currentUserId.current) return false;
      notify({ type: "error", title: "문제 불러오기 실패", message: caught instanceof SyntaxError || caught instanceof Error && !("status" in caught)
        ? caught.message
        : formatQuizError(caught) });
      return false;
    } finally {
      if (requestId === detailRequest.current) {
        detailSelection.current = null;
        setActionQuizId(null);
        setDetailLoading(false);
      }
    }
  };

  // 저장 Quiz 삭제와 열린 Workspace의 미저장 전환
  const removeQuiz = async (quizId: number) => {
    setActionQuizId(quizId);
    const deletedTitle = savedQuizzes.find((quiz) => quiz.id === quizId)?.title ?? "저장된 문제";
    try {
      await deleteQuiz(quizId);
      setSavedQuizzes((current) => current.filter((quiz) => quiz.id !== quizId));
      if (savedQuizId === quizId) {
        setSavedQuizId(null);
        setSavedSnapshot(null);
        setSaveFeedback(null);
      }
      notify({ type: "success", title: "삭제 완료", message: `“${deletedTitle}”을 삭제했습니다.` });
      return true;
    } catch (caught) {
      notify({ type: "error", title: "삭제 실패", message: formatQuizError(caught) });
      return false;
    } finally {
      setActionQuizId(null);
    }
  };

  const requestRestore = (quizId: number) => {
    if ((savedQuizId === quizId && workspaceView === "solver") || detailSelection.current === quizId) return;
    if (registrationBusy || fileBatchBusy || saveInFlight.current) {
      notify({ type: "warning", title: "문제를 불러올 수 없음", message: "등록 또는 저장 요청이 끝난 뒤 다시 시도하세요." });
      return;
    }
    if (!dirty) {
      void restoreQuiz(quizId);
      return;
    }
    const quiz = savedQuizzes.find((item) => item.id === quizId);
    openNavigationGuard({
      id: ++navigationSequence.current,
      kind: "workspace",
      href: quiz?.title ?? "저장된 문제",
      resume: () => void restoreQuiz(quizId),
    });
  };

  const requestDelete = (quizId: number) => {
    const quiz = savedQuizzes.find((item) => item.id === quizId);
    setConfirmation({ kind: "delete", quizId, title: quiz?.title ?? "저장된 문제" });
  };

  // Tablet·Mobile Drawer 열기와 저장 목록 최신화
  const openHistoryDrawer = () => {
    setAnswerDrawerOpen(false);
    setHistoryOpen(true);
    void loadSavedQuizzes();
  };

  // 등록 전 입력·풀이 초기화와 저장 문제 삭제 실행
  const confirmAction = async () => {
    if (!confirmation || confirmInFlight.current) {
      return;
    }
    if (confirmation.kind === "reset-draft") {
      setConfirmation(null);
      resetWorkspace();
      return;
    }
    if (confirmation.kind === "reset-answers") {
      setAnswers({});
      setExplanationRequests([]);
      setSaveFeedback(null);
      setConfirmation(null);
      return;
    }

    confirmInFlight.current = true;
    setConfirmBusy(true);
    const current = confirmation;
    const succeeded = current.kind === "delete" ? await removeQuiz(current.quizId) : false;
    confirmInFlight.current = false;
    setConfirmBusy(false);
    setConfirmation(null);
    if (!isDesktop && (current.kind === "delete" || !succeeded)) setHistoryOpen(true);
  };

  const cancelConfirmation = () => {
    if (confirmBusy || !confirmation) return;
    setConfirmation(null);
    if (!isDesktop && confirmation.kind === "delete") setHistoryOpen(true);
  };

  // 과목별 다중 펼침 상태 전환
  const toggleSubject = (subjectId: number) => {
    setSubjectMenuId(null);
    setQuizMenuId(null);
    setExpandedSubjectIds((current) => {
      const next = new Set(current);
      if (next.has(subjectId)) next.delete(subjectId);
      else next.add(subjectId);
      return next;
    });
  };

  // 과목 생성과 이름 변경 Dialog 초기화
  const openSubjectDialog = (dialog: SubjectDialog) => {
    setSubjectDialog(dialog);
    setSubjectName(dialog.kind === "rename" ? dialog.subject.name : "");
    setSubjectError("");
    setSubjectMenuId(null);
  };

  // 과목명 입력 검증 후 생성 또는 변경 요청
  const submitSubject = async () => {
    if (!subjectDialog || subjectBusy) return;
    const name = subjectName.trim();
    if (!name || name.length > 100) {
      setSubjectError("과목 이름은 공백 없이 1~100자로 입력해 주세요.");
      return;
    }

    setSubjectBusy(true);
    setSubjectError("");
    try {
      const saved = subjectDialog.kind === "create"
        ? await createQuizSubject(name)
        : await updateQuizSubject(subjectDialog.subject.id, name);
      setSubjectDialog(null);
      if (subjectDialog.kind === "create") {
        notify({ type: "success", title: "과목 추가 완료", message: `“${saved.name}” 과목을 추가했습니다.` });
      } else {
        notify({ type: "success", title: "과목 이름 변경 완료", message: `“${saved.name}”으로 변경했습니다.` });
      }
      void loadSavedQuizzes();
    } catch (caught) {
      setSubjectError(formatQuizError(caught));
    } finally {
      setSubjectBusy(false);
    }
  };

  // 과목 삭제 후 서버 목록 기준 Quiz 그룹 재동기화
  const removeSubject = async () => {
    if (!subjectToDelete || subjectBusy) return;
    setSubjectBusy(true);
    try {
      await deleteQuizSubject(subjectToDelete.id);
      setExpandedSubjectIds((current) => {
        const next = new Set(current);
        next.delete(subjectToDelete.id);
        return next;
      });
      if (savedSubjectId === subjectToDelete.id) setSavedSubjectId(null);
      setSubjectToDelete(null);
      notify({ type: "success", title: "과목 삭제 완료", message: "소속 Quiz는 저장된 퀴즈 목록으로 이동했습니다." });
      await loadSavedQuizzes();
    } catch (caught) {
      notify({ type: "error", title: "과목 삭제 실패", message: formatQuizError(caught) });
    } finally {
      setSubjectBusy(false);
    }
  };

  // Quiz 과목 이동 Dialog 초기화
  const openMoveDialog = (quiz: QuizSummary) => {
    setMoveQuiz(quiz);
    setMoveSubjectId(quiz.subjectId);
    setQuizMenuId(null);
  };

  // subjectId 단독 PATCH 기반 Quiz 과목 이동
  const submitMove = async () => {
    if (!moveQuiz || moveBusy) return;
    if (moveQuiz.subjectId === moveSubjectId) {
      setMoveQuiz(null);
      return;
    }

    setMoveBusy(true);
    try {
      const moved = await updateQuiz(moveQuiz.id, { subjectId: moveSubjectId });
      if (savedQuizId === moved.id) {
        setSavedSubjectId(moved.subjectId);
        setSavedSnapshot((current) => current ? { ...current, subjectId: moved.subjectId } : current);
      }
      if (moved.subjectId !== null) {
        setExpandedSubjectIds((current) => new Set(current).add(moved.subjectId!));
      }
      setMoveQuiz(null);
      notify({ type: "success", title: "과목 이동 완료", message: `“${moved.title}”의 과목을 변경했습니다.` });
      await loadSavedQuizzes();
    } catch (caught) {
      notify({ type: "error", title: "과목 이동 실패", message: formatQuizError(caught) });
    } finally {
      setMoveBusy(false);
    }
  };

  const handlePromptCopy = async () => {
    try {
      await copyText(QUIZ_PROMPT);
      notify({ type: "success", title: "복사 완료", message: "GPT 문제 생성 지시문을 복사했습니다." });
    } catch {
      notify({ type: "error", title: "복사 실패", message: "브라우저 권한을 확인하세요." });
    }
  };

  const handleAnswerCopy = async () => {
    if (!exam) {
      notify({ type: "error", title: "복사할 수 없음", message: "먼저 문제를 불러오세요." });
      return;
    }
    try {
      await copyText(buildAnswerText(exam, answers, explanationRequests));
      notify({ type: "success", title: "복사 완료", message: "문항 포함 답안을 복사했습니다." });
    } catch {
      notify({ type: "error", title: "복사 실패", message: "브라우저 권한을 확인하세요." });
    }
  };

  // Preview 문항 선택 시 모바일 Drawer 종료 후 해당 문제에 Focus 이동
  const focusQuestion = (index: number) => {
    const targetExam = exam;
    if (!targetExam?.questions[index]) return;
    const moveFocus = () => {
      if (currentExamRef.current !== targetExam) return;
      const reference = getQuizQuestionReference(targetExam.questions[index], index);
      const anchorId = `quiz-question-anchor-${encodeURIComponent(getQuizReferenceKey(reference))}`;
      const question = document.getElementById(anchorId);
      if (!question) return;
      const reducedMotion = typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      question.scrollIntoView?.({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      question.focus({ preventScroll: true });
    };

    if (!isDesktop && answerDrawerOpen) {
      setAnswerDrawerOpen(false);
      window.setTimeout(moveFocus, 50);
      return;
    }
    moveFocus();
  };

  // 특정 문항의 설명 요청 Flag 변경
  const toggleQuestionExplanation = (reference: QuizQuestionReference) => {
    setExplanationRequests((current) => toggleExplanationRequest(current, reference));
    markChanged();
  };

  return (
    <main className={`${styles.toolsPage} ${styles.quizPage}`}>
      <div className={`${styles.quizLayout} ${isDesktop && historyCollapsed ? styles.quizLayoutCollapsed : ""}`}>
          {isDesktop ? (
            <SavedQuizHistory
              drawer={false}
              collapsed={historyCollapsed}
              view={workspaceView}
              currentQuizId={savedQuizId}
              quizzes={sidebarMatchesUser ? savedQuizzes : []}
              subjects={sidebarMatchesUser ? subjects : []}
              expandedSubjectIds={expandedSubjectIds}
              loading={savedLoading && (sidebarOwnerId === null || sidebarMatchesUser)}
              loaded={savedListLoaded && sidebarMatchesUser}
              actionQuizId={actionQuizId}
              detailLoading={detailLoading}
              subjectMenuId={subjectMenuId}
              quizMenuId={quizMenuId}
              openMenuAnchorRef={openMenuAnchorRef}
              openMenuPopoverRef={openMenuPopoverRef}
              onClose={() => setHistoryOpen(false)}
              onNewQuiz={startNewQuiz}
              onSelectAll={showAllQuizzes}
              onLoad={requestRestore}
              onDelete={requestDelete}
              onToggleSubject={toggleSubject}
              onCreateSubject={() => openSubjectDialog({ kind: "create" })}
              onOpenSubjectMenu={(subjectId) => {
                setQuizMenuId(null);
                setSubjectMenuId((current) => current === subjectId ? null : subjectId);
              }}
              onRenameSubject={(subject) => openSubjectDialog({ kind: "rename", subject })}
              onDeleteSubject={(subject) => {
                setSubjectMenuId(null);
                setSubjectToDelete(subject);
              }}
              onOpenQuizMenu={(quizId) => {
                setSubjectMenuId(null);
                setQuizMenuId((current) => current === quizId ? null : quizId);
              }}
              onMoveQuiz={openMoveDialog}
              onCloseMenus={() => {
                setSubjectMenuId(null);
                setQuizMenuId(null);
              }}
            />
          ) : null}
          {!isDesktop ? (
            <>
              <button
                aria-hidden={!historyOpen}
                className={`${styles.quizHistoryBackdrop} ${historyOpen ? styles.quizHistoryBackdropOpen : ""}`}
                tabIndex={historyOpen ? undefined : -1}
                type="button"
                aria-label="저장된 문제 닫기"
                onClick={() => setHistoryOpen(false)}
              />
              <SavedQuizHistory
                drawer
                open={historyOpen}
                view={workspaceView}
                currentQuizId={savedQuizId}
                quizzes={sidebarMatchesUser ? savedQuizzes : []}
                subjects={sidebarMatchesUser ? subjects : []}
                expandedSubjectIds={expandedSubjectIds}
                loading={savedLoading && (sidebarOwnerId === null || sidebarMatchesUser)}
                loaded={savedListLoaded && sidebarMatchesUser}
                actionQuizId={actionQuizId}
                detailLoading={detailLoading}
                subjectMenuId={subjectMenuId}
                quizMenuId={quizMenuId}
                openMenuAnchorRef={openMenuAnchorRef}
                openMenuPopoverRef={openMenuPopoverRef}
                onClose={() => setHistoryOpen(false)}
                onNewQuiz={startNewQuiz}
                onSelectAll={showAllQuizzes}
                onLoad={requestRestore}
                onDelete={requestDelete}
                onToggleSubject={toggleSubject}
                onCreateSubject={() => openSubjectDialog({ kind: "create" })}
                onOpenSubjectMenu={(subjectId) => {
                  setQuizMenuId(null);
                  setSubjectMenuId((current) => current === subjectId ? null : subjectId);
                }}
                onRenameSubject={(subject) => openSubjectDialog({ kind: "rename", subject })}
                onDeleteSubject={(subject) => {
                  setSubjectMenuId(null);
                  setSubjectToDelete(subject);
                }}
                onOpenQuizMenu={(quizId) => {
                  setSubjectMenuId(null);
                  setQuizMenuId((current) => current === quizId ? null : quizId);
                }}
                onMoveQuiz={openMoveDialog}
                onCloseMenus={() => {
                  setSubjectMenuId(null);
                  setQuizMenuId(null);
                }}
              />
            </>
          ) : null}

          <div className={styles.quizMain}>
            <div className={`${styles.quizContent} ${workspaceView === "solver" ? styles.quizContentSolver : ""}`}>
              <header className={`${styles.pageHeader} ${styles.quizPageHeader}`}>
                <div className={styles.quizPageHeaderInner}>
                  <h1 className="type-heading">{workspaceView === "home" ? "전체 퀴즈" : "Quiz"}</h1>
                  <div className={styles.quizPageHeaderActions}>
                    <button
                      className={styles.quizHomeRefreshButton}
                      type="button"
                      aria-label="Quiz 목록 새로고침"
                      disabled={savedLoading}
                      onClick={() => void loadSavedQuizzes()}
                    >
                      <RefreshCw aria-hidden="true" />
                    </button>
                    {isDesktop ? (
                      <button
                        aria-controls="quiz-history"
                        aria-expanded={!historyCollapsed}
                        aria-label={!historyCollapsed ? "저장된 문제 사이드바 닫기" : "저장된 문제 사이드바 열기"}
                        className={styles.historyHeaderToggle}
                        type="button"
                        onClick={() => setHistoryCollapsed((collapsed) => !collapsed)}
                      >
                        {historyCollapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
                      </button>
                    ) : null}
                  </div>
                </div>
              </header>

              {exam && workspaceView === "home" ? (
                <div className={styles.quizDraftBanner}>
                  <div>
                    <strong className="type-body">{savedTitle || exam.title || "현재 Quiz"}</strong>
                    <p className="type-small">
                      {dirty ? "저장하지 않은 풀이 변경사항이 있습니다." : "현재 선택한 Quiz 풀이를 이어갈 수 있습니다."}
                    </p>
                  </div>
                  <Button variant="secondary" type="button" onClick={() => setWorkspaceView("solver")}>계속 풀기</Button>
                </div>
              ) : null}

              <section className={`${styles.quizInputSection} ${workspaceView === "home" ? styles.quizHomeComposer : ""}`} aria-labelledby="quiz-json-title">
                <div className={styles.sectionHeading}>
                  <div>
                    <h2 className="type-title" id="quiz-json-title">JSON Input</h2>
                    <p className="type-body">{workspaceView === "home" ? "Quiz JSON을 입력하거나 붙여넣으세요." : "문제 JSON을 브라우저에서 직접 불러옵니다."}</p>
                  </div>
                </div>
                <textarea
                  className={`${styles.textArea} type-body`}
                  aria-label="문제 JSON"
                  spellCheck={false}
                  ref={jsonInputRef}
                  value={jsonInput}
                  onChange={(event) => {
                    setJsonInput(event.currentTarget.value);
                    setRegistrationError("");
                    setRegistrationSuccess("");
                  }}
                />
                {workspaceView === "home" ? (
                  <div className={styles.quizRegistrationArea}>
                    <div
                      className={styles.quizFileDropZone}
                      role="region"
                      aria-label="JSON 파일 등록"
                      data-drop-active={dropActive}
                      onDragEnter={handleFileDragOver}
                      onDragOver={handleFileDragOver}
                      onDragLeave={handleFileDragLeave}
                      onDrop={handleFileDrop}
                    >
                      <input
                        className={styles.quizFileInput}
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        multiple
                        tabIndex={-1}
                        aria-label="JSON 파일 첨부"
                        onChange={handleFileSelection}
                      />
                      <button
                        className={styles.quizFileSelectButton}
                        type="button"
                        disabled={registrationBusy || fileBatchBusy}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload aria-hidden="true" /> JSON 파일 첨부
                      </button>
                      <span className={`${styles.quizFileDropHint} type-small`}>또는 여러 JSON 파일을 여기에 끌어 놓으세요.</span>
                    </div>
                    <div className={styles.quizRegistrationActions}>
                      {registrationError ? <p className={`${styles.quizRegistrationError} type-small`} role="alert">{registrationError}</p> : null}
                      {registrationSuccess ? <p className={`${styles.quizRegistrationSuccess} type-small`} role="status">{registrationSuccess}</p> : null}
                      <Button
                        type="button"
                        disabled={registrationBusy || fileBatchBusy}
                        onClick={() => void handleRegisterDraft()}
                      >
                        <Upload aria-hidden="true" /> {registrationBusy ? "등록 중" : "퀴즈 등록"}
                      </Button>
                    </div>
                    {fileItems.length > 0 ? (
                      <section className={styles.quizFileQueue} aria-label="파일 등록 결과">
                        <div className={styles.quizFileQueueHeading}>
                          <h3 className="type-small">첨부 파일</h3>
                          <p className="type-small" aria-live="polite">
                            {fileItems.filter((item) => item.status === "success").length}개 등록 완료 · {fileItems.filter((item) => item.status === "failed").length}개 실패 · {fileItems.filter((item) => item.status === "unknown").length}개 확인 필요
                          </p>
                        </div>
                        <ol className={styles.quizFileItems} aria-label="파일 등록 상태">
                          {fileItems.map((item) => {
                            const statusLabel = {
                              pending: "등록 대기",
                              validating: "파일 확인 중",
                              registering: "등록 중",
                              success: "퀴즈 등록 완료",
                              failed: "등록 실패",
                              unknown: "등록 여부 확인 필요",
                            }[item.status];
                            const canRetry = item.file !== null
                              && ["pending", "failed", "unknown"].includes(item.status)
                              && (item.status !== "unknown" || savedListLoaded && !savedLoadError && !savedLoading);
                            return (
                              <li className={styles.quizFileItem} key={item.id}>
                                <div className={styles.quizFileItemDetails}>
                                  <div className={styles.quizFileItemHeading}>
                                    <span className={`${styles.quizFileItemName} type-small`} title={item.name}>{item.name}</span>
                                    <span className={`${styles.quizFileItemStatus} type-small`} role="status">{statusLabel}</span>
                                  </div>
                                  {item.message ? <p className={`${styles.quizFileItemMessage} type-small`}>{item.name} — {item.message}</p> : null}
                                  {item.status === "unknown" ? (
                                    <p className={`${styles.quizFileItemWarning} type-small`}>목록에서 저장 여부를 확인한 뒤 다시 등록을 선택하세요. 재등록 시 중복 생성 가능성이 있습니다.</p>
                                  ) : null}
                                </div>
                                <div className={styles.quizFileItemActions}>
                                  {canRetry ? (
                                    <button
                                      className={`${styles.quizFileRetry} type-small`}
                                      type="button"
                                      disabled={fileBatchBusy || registrationBusy}
                                      onClick={() => retryFileItem(item.id)}
                                    >
                                      {item.status === "unknown" ? `다시 등록 ${item.name}` : `다시 시도 ${item.name}`}
                                    </button>
                                  ) : null}
                                  <button
                                    className={styles.quizFileRemove}
                                    type="button"
                                    aria-label={`파일 항목 제거 ${item.name}`}
                                    disabled={fileBatchBusy || registrationBusy}
                                    onClick={() => removeFileItem(item.id)}
                                  >
                                    <X aria-hidden="true" />
                                  </button>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </section>
                    ) : null}
                  </div>
                ) : null}
                {exam && workspaceView === "solver" ? (
                  <label className={styles.quizTitleField}>
                    <span className="type-small">저장 제목</span>
                    <input
                      className="type-body"
                      value={savedTitle}
                      onChange={(event) => {
                        setSavedTitle(event.currentTarget.value);
                        markChanged();
                      }}
                    />
                  </label>
                ) : null}
                <div className={styles.actionBar} role="group" aria-label="Quiz 작업">
                  <Button type="button" onClick={handleLoad}>
                    <FileJson aria-hidden="true" /> 문제 불러오기
                  </Button>
                  <Button variant="secondary" type="button" onClick={() => void handlePromptCopy()}>
                    <Copy aria-hidden="true" /> GPT 문제 생성 지시문 복사
                  </Button>
                  <Button variant="secondary" type="button" onClick={handleReset}>
                    <Eraser aria-hidden="true" /> {workspaceView === "solver" ? "풀이 초기화" : "입력 초기화"}
                  </Button>
                  {exam && workspaceView === "solver" ? (
                    <>
                      <Button
                        type="button"
                        onClick={openSaveDialog}
                        disabled={saveStatus === "saving"}
                      >
                        <Save aria-hidden="true" /> 저장
                      </Button>
                      <span
                        className={`${styles.quizSaveStatus} type-small`}
                        data-save-status={saveStatus}
                        role="status"
                        aria-label="저장 상태"
                      >
                        {saveStatus === "saving" ? "저장 중"
                          : saveStatus === "saved" ? "저장됨"
                            : saveStatus === "error" ? "저장 실패" : "저장 안 됨"}
                      </span>
                    </>
                  ) : null}
                </div>
              </section>

              {workspaceView === "home" ? (
                <section className={styles.quizHomeList} aria-label="저장된 퀴즈 목록" aria-busy={savedLoading}>
                  <div className={styles.quizHomeListHeading}>
                    <h2 className="type-title">저장된 퀴즈</h2>
                    {savedListLoaded && !savedLoadError ? <span className="type-small">{savedQuizzes.length}개</span> : null}
                  </div>
                  {savedLoading ? <p className={`${styles.quizHomeMessage} type-body`} role="status">Quiz 목록을 불러오는 중입니다.</p> : null}
                  {!savedLoading && savedLoadError ? (
                    <div className={styles.quizHomeMessage} role="status" aria-live="polite">
                      <p className="type-body">저장된 Quiz 목록을 불러오지 못했습니다.</p>
                      <Button variant="secondary" type="button" onClick={() => void loadSavedQuizzes()}>다시 시도</Button>
                    </div>
                  ) : null}
                  {!savedLoading && !savedLoadError && savedListLoaded && savedQuizzes.length === 0 ? (
                    <p className={`${styles.quizHomeMessage} type-body`}>저장된 퀴즈가 없습니다.</p>
                  ) : null}
                  {!savedLoadError && savedQuizzes.length > 0 ? (
                    <ol className={styles.quizHomeRows}>
                      {savedQuizzes.map((quiz) => {
                        const subjectName = subjects.find((subject) => subject.id === quiz.subjectId)?.name;
                        const description = quiz.description?.trim();
                        const updatedAt = formatQuizDate(quiz.updatedAt);
                        return (
                          <li className={styles.quizHomeRow} key={quiz.id}>
                            <button
                              className={styles.quizHomeRowButton}
                              type="button"
                              aria-label={`${quiz.title} 열기`}
                              onClick={() => requestRestore(quiz.id)}
                              disabled={actionQuizId !== null && !detailLoading}
                            >
                              <span className={styles.quizHomeRowTop}>
                                <span className={styles.quizHomeRowTitle}>{quiz.title}</span>
                                {updatedAt ? <time className="type-small" dateTime={quiz.updatedAt}>{updatedAt}</time> : null}
                              </span>
                              {description ? <span className={`${styles.quizHomeRowDescription} type-small`}>{description}</span> : null}
                              <span className={`${styles.quizHomeRowMeta} type-small`}>
                                {subjectName ? `${subjectName} · ` : ""}{quiz.questionCount ?? 0}문항
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ol>
                  ) : null}
                </section>
              ) : null}

              {exam && workspaceView === "solver" ? (
                <div className={styles.quizWorkspace}>
                  <div className={styles.questionColumn}>
                    <section className={styles.quizSummary} aria-labelledby="quiz-exam-title">
                <div className={styles.examHeading}>
                  <div>
                    <h2 className="type-title" id="quiz-exam-title">{exam.title || "문제 세트"}</h2>
                    <p className="type-body">
                      {[exam.description || "", `총 ${exam.questions.length}문항`].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                </div>
                    </section>

                    <div className={styles.questionList}>
                      {exam.questions.map((question, index) => {
                        const reference = getQuizQuestionReference(question, index);
                        const key = getQuizReferenceKey(reference);
                        const requested = explanationRequests.some((item) => getQuizReferenceKey(item) === key);
                        return (
                          <QuestionCard
                            key={key}
                            question={question}
                            index={index}
                            answer={answers[index]}
                            explanationRequested={requested}
                            anchorId={`quiz-question-anchor-${encodeURIComponent(key)}`}
                            onChange={(value) => {
                              setAnswers((current) => ({ ...current, [index]: value }));
                              markChanged();
                            }}
                            onToggleExplanation={() => toggleQuestionExplanation(reference)}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {isDesktop && answerPreview ? (
                    <aside className={styles.answerPanel} aria-label="답안 미리보기">
                      <h2 className={`${styles.answerPanelHeading} type-title`}>답안 미리보기</h2>
                      <AnswerPreviewContent
                        preview={answerPreview}
                        onCopy={() => void handleAnswerCopy()}
                        onSelectQuestion={focusQuestion}
                      />
                    </aside>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
      </div>
      {!isDesktop && !historyOpen ? (
        <button
          aria-controls="quiz-history"
          aria-expanded={historyOpen}
          aria-label="저장된 문제 사이드바 열기"
          className={styles.compactHistoryToggle}
          ref={compactHistoryToggle}
          type="button"
          onClick={openHistoryDrawer}
        >
          <PanelLeftOpen aria-hidden="true" />
        </button>
      ) : null}
      {!isDesktop && workspaceView === "solver" && answerPreview && !historyOpen ? (
        <button
          className={styles.quizAnswerToggle}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={answerDrawerOpen}
          onClick={() => {
            setHistoryOpen(false);
            setAnswerDrawerOpen(true);
          }}
        >
          <Eye aria-hidden="true" /> 답안 {answerPreview.answered}/{answerPreview.total}
        </button>
      ) : null}
      <DialogFrame
        open={!isDesktop && answerDrawerOpen && workspaceView === "solver" && answerPreview !== null}
        drawer
        title="답안 미리보기"
        onClose={() => setAnswerDrawerOpen(false)}
      >
        {answerPreview ? (
          <AnswerPreviewContent
            preview={answerPreview}
            onCopy={() => void handleAnswerCopy()}
            onSelectQuestion={focusQuestion}
          />
        ) : null}
      </DialogFrame>
      <DialogFrame
        open={subjectDialog !== null}
        compact
        title={subjectDialog?.kind === "rename" ? "과목 이름 변경" : "과목 추가"}
        onClose={subjectBusy ? () => undefined : () => setSubjectDialog(null)}
        closeOnBackdrop={!subjectBusy}
        closeOnEscape={!subjectBusy}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={subjectBusy} onClick={() => setSubjectDialog(null)}>취소</Button>
            <Button type="submit" form="quiz-subject-form" busy={subjectBusy}>
              {subjectDialog?.kind === "rename" ? "변경" : "추가"}
            </Button>
          </>
        )}
      >
        <form id="quiz-subject-form" className={styles.subjectForm} onSubmit={(event) => {
          event.preventDefault();
          void submitSubject();
        }} noValidate>
          <label className={styles.quizTitleField}>
            <span className="type-small">과목 이름</span>
            <input
              className="type-body"
              aria-label="과목 이름"
              placeholder="과목 이름 입력"
              value={subjectName}
              maxLength={100}
              onChange={(event) => {
                setSubjectName(event.currentTarget.value);
                setSubjectError("");
              }}
            />
          </label>
          {subjectError ? <p className={`${styles.inlineError} type-small`} role="alert">{subjectError}</p> : null}
        </form>
      </DialogFrame>
      <DialogFrame
        open={moveQuiz !== null}
        compact
        title="과목 이동"
        description={subjects.length === 0 && moveQuiz?.subjectId === null
          ? "이동할 수 있는 과목이 없습니다."
          : "이동할 과목을 선택하세요."}
        onClose={moveBusy ? () => undefined : () => setMoveQuiz(null)}
        closeOnBackdrop={!moveBusy}
        closeOnEscape={!moveBusy}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={moveBusy} onClick={() => setMoveQuiz(null)}>취소</Button>
            <Button type="button" busy={moveBusy} disabled={moveQuiz?.subjectId === moveSubjectId} onClick={() => void submitMove()}>이동</Button>
          </>
        )}
      >
        <label className={styles.subjectSelectField}>
          <span className="type-small">과목</span>
          <Select
            aria-label="이동할 과목"
            value={moveSubjectId === null ? "" : String(moveSubjectId)}
            disabled={moveBusy}
            onValueChange={(value) => setMoveSubjectId(value ? Number(value) : null)}
            options={[{ value: "", label: "과목 없음" }, ...subjects.map((subject) => ({ value: String(subject.id), label: subject.name }))]}
          />
        </label>
      </DialogFrame>
      <DialogFrame
        open={saveDialogOpen}
        compact
        title="퀴즈 저장"
        onClose={saveStatus === "saving" ? () => undefined : () => setSaveDialogOpen(false)}
        closeOnBackdrop={saveStatus !== "saving"}
        closeOnEscape={saveStatus !== "saving"}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={saveStatus === "saving"} onClick={() => setSaveDialogOpen(false)}>취소</Button>
            <Button type="button" busy={saveStatus === "saving"} onClick={() => void handleSave()}>저장</Button>
          </>
        )}
      >
        <div className={styles.subjectForm}>
          <label className={styles.quizTitleField}>
            <span className="type-small">제목</span>
            <input className="type-body" aria-label="저장 제목" value={savedTitle} onChange={(event) => setSavedTitle(event.currentTarget.value)} />
          </label>
          <label className={styles.subjectSelectField}>
            <span className="type-small">과목</span>
            <Select
              aria-label="저장 과목"
              value={saveSubjectId === null ? "" : String(saveSubjectId)}
              onValueChange={(value) => setSaveSubjectId(value ? Number(value) : null)}
              options={[{ value: "", label: "과목 없음" }, ...subjects.map((subject) => ({ value: String(subject.id), label: subject.name }))]}
            />
          </label>
        </div>
      </DialogFrame>
      <ConfirmDialog
        open={confirmation !== null}
        title={confirmation?.kind === "delete" ? "저장된 문제 삭제"
          : confirmation?.kind === "reset-answers" ? "풀이 초기화"
            : confirmation?.kind === "reset-draft" ? "입력 초기화" : "Quiz 확인"}
        description={confirmation?.kind === "reset-answers"
            ? "현재 Quiz의 모든 답안과 설명 요청을 지울까요? Quiz 원본과 저장된 퀴즈는 유지됩니다."
            : confirmation?.kind === "reset-draft"
              ? "미등록 JSON 입력과 첨부 파일을 지울까요? 이미 저장된 Quiz는 삭제되지 않습니다."
              : "저장된 문제를 삭제할까요?"}
        detail={confirmation?.kind === "delete" ? confirmation.title : undefined}
        confirmLabel={confirmation?.kind === "delete" ? "삭제"
          : confirmation?.kind === "reset-answers" ? "풀이 초기화"
            : confirmation?.kind === "reset-draft" ? "입력 초기화" : "확인"}
        danger={confirmation?.kind === "delete"}
        busy={confirmBusy}
        onCancel={cancelConfirmation}
        onConfirm={confirmAction}
      />
      <ConfirmDialog
        open={subjectToDelete !== null}
        title="과목 삭제"
        description={subjectToDelete ? `‘${subjectToDelete.name}’ 과목을 삭제하시겠습니까?` : ""}
        detail="과목에 포함된 퀴즈는 삭제되지 않으며, 저장된 퀴즈 목록으로 이동합니다."
        confirmLabel="과목 삭제"
        danger
        busy={subjectBusy}
        onCancel={() => setSubjectToDelete(null)}
        onConfirm={removeSubject}
      />
      <DialogFrame
        open={pendingNavigation !== null}
        compact
        title="저장하지 않은 변경사항이 있습니다"
        description={!guardState.canDiscard
          ? "등록 또는 저장 요청이 진행 중입니다. 응답 확인 후 이동을 선택할 수 있습니다."
          : guardState.hasDraft
            ? `다음 작성 내용이 있습니다: ${navigationDraftDescription}. 답안 저장에는 포함되지 않으며 이동하면 해당 내용이 폐기됩니다.`
            : guardState.shouldWarn
              ? `저장되지 않은 항목: ${navigationChangeDescription || "Quiz 변경사항"}.`
              : "현재 변경사항이 저장되었습니다. 보류한 이동을 계속할까요?"}
        onClose={navigationBusy ? () => undefined : cancelPendingNavigation}
        closeOnBackdrop={!navigationBusy}
        closeOnEscape={!navigationBusy}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={navigationBusy} onClick={cancelPendingNavigation}>취소</Button>
            {guardState.canDiscard ? (
              <Button
                variant={guardState.dirty ? "danger" : "primary"}
                type="button"
                disabled={navigationBusy}
                onClick={() => pendingNavigation && continuePendingNavigation(pendingNavigation.id)}
              >
                {guardState.dirty ? "저장하지 않고 이동" : "이동"}
              </Button>
            ) : null}
            {guardState.canSave ? (
              <Button type="button" busy={navigationBusy} onClick={() => void saveAndContinueNavigation()}>
                저장 후 이동
              </Button>
            ) : null}
          </>
        )}
      />
    </main>
  );
}
