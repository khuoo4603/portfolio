"use client";

import { ArrowUp, ChevronDown, ChevronRight, CodeXml, Copy, Eraser, Eye, Flag, Folder, FolderOpen, Home, Image as ImageIcon, LayoutList, Maximize2, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, Save, Upload, X } from "lucide-react";
import { Children, cloneElement, type ChangeEvent, type CSSProperties, type DragEvent, type ReactElement, type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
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
  hasQuizJsonChanges,
  hasQuizJsonDraft,
  hasQuizWorkspaceChanges,
  type QuizWorkspaceSnapshot,
} from "./quiz-workspace";
import { formatQuizError } from "./quiz-errors";
import { QUIZ_PROMPT } from "./quiz-prompt";
import { getQuizSvgSize, validateQuizSvg } from "./quiz-svg";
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
  subjectId: number | null;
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
  deferDiscard?: boolean;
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

type QuizMenuPosition = { quizId: number; top: number; left: number };

type MenuPosition = {
  top: number;
  left: number;
};

// 키보드 Focus와 Hover에서 함께 사용하는 Quiz 전용 Tooltip
function QuizTooltip({ label, children }: { label: string; children: ReactElement }) {
  const id = useId();
  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const [position, setPosition] = useState<{ top: number; left: number; below: boolean } | null>(null);
  const child = Children.only(children) as ReactElement<{ "aria-describedby"?: string }>;
  const describedBy = [child.props["aria-describedby"], position ? id : ""].filter(Boolean).join(" ") || undefined;

  const show = () => {
    const bounds = anchorRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const below = bounds.top < 44;
    setPosition({
      top: below ? bounds.bottom + 8 : bounds.top - 8,
      left: Math.max(8, Math.min(bounds.left + bounds.width / 2, window.innerWidth - 8)),
      below,
    });
  };

  return (
    <span
      className={styles.quizTooltipAnchor}
      ref={anchorRef}
      onMouseEnter={show}
      onMouseLeave={() => setPosition(null)}
      onFocusCapture={show}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPosition(null);
      }}
    >
      {cloneElement(child, { "aria-describedby": describedBy })}
      {position && typeof document !== "undefined" ? createPortal(
        <span
          className={styles.quizTooltip}
          data-placement={position.below ? "below" : "above"}
          id={id}
          role="tooltip"
          style={{ top: position.top, left: position.left }}
        >{label}</span>,
        document.body,
      ) : null}
    </span>
  );
}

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

// 검증된 SVG의 이미지 미리보기와 원문 복사
function SvgBlock({ code, label, choice = false }: { code: string; label: string; choice?: boolean }) {
  const [image, setImage] = useState<{ source: string; url: string; error: boolean; size: { width: number; height: number } } | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(false);
  const { notify } = useNotification();
  useEffect(() => {
    if (!validateQuizSvg(code)) return;
    const next = URL.createObjectURL(new Blob([code], { type: "image/svg+xml" }));
    let active = true;
    const size = getQuizSvgSize(code, choice);
    void Promise.resolve().then(() => { if (active) setImage({ source: code, url: next, error: false, size }); });
    return () => { active = false; URL.revokeObjectURL(next); };
  }, [code, choice]);
  const url = image?.source === code ? image.url : null;
  const error = image?.source === code && image.error;
  const imageError = () => setImage((current) => current?.source === code ? { ...current, error: true } : current);
  const copy = async () => {
    try {
      await copyText(code);
      notify({ type: "success", title: "복사 완료", message: "SVG 원본을 복사했습니다." });
    } catch {
      notify({ type: "error", title: "복사 실패", message: "SVG 원본을 복사하지 못했습니다." });
    }
  };
  const preview = url && !error && image ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img className={styles.svgImage} src={url} width={image.size.width} height={image.size.height} alt={label || "SVG 도형"} onError={imageError} />
  ) : <p role="status">안전하지 않거나 표시할 수 없는 SVG입니다.</p>;
  const size = image?.source === code ? image.size : null;
  const previewStyle = size ? {
    "--svg-width": `${size.width}px`,
    "--svg-mobile-width": `${Math.min(size.width, size.width * (choice ? 160 : 240) / size.height)}px`,
  } as CSSProperties : undefined;
  return <div className={`${styles.codeWrap} ${styles.svgBlock} ${choice ? styles.svgChoiceBlock : styles.svgBodyBlock}`} style={previewStyle}>
    <div className={styles.svgToolbar}>
      <span className="type-small">{label || "SVG"}</span>
      <QuizTooltip label={showCode ? "SVG 이미지 보기" : "SVG 원본 코드 보기"}><button className={styles.quizSolverIconButton} type="button" aria-label={showCode ? "SVG 이미지 보기" : "SVG 원본 코드 보기"} onClick={() => setShowCode((value) => !value)}>{showCode ? <ImageIcon aria-hidden="true" /> : <CodeXml aria-hidden="true" />}</button></QuizTooltip>
      <QuizTooltip label="SVG 원본 복사"><button className={styles.quizSolverIconButton} type="button" aria-label="SVG 원본 복사" onClick={() => void copy()}><Copy aria-hidden="true" /></button></QuizTooltip>
      <QuizTooltip label="SVG 확대"><button className={styles.quizSolverIconButton} type="button" aria-label="SVG 확대" disabled={!url || error} onClick={() => { setZoom(false); setExpanded(true); }}><Maximize2 aria-hidden="true" /></button></QuizTooltip>
    </div>
    {showCode ? <pre className={`${styles.codeBlock} ${styles.svgSourceCode} type-small`}>{code}</pre> : <button type="button" className={styles.svgPreview} onClick={() => { setZoom(false); setExpanded(true); }} disabled={!url || error}>{preview}</button>}
    <DialogFrame variant="admin" open={expanded} title={label || "SVG 확대"} closeTooltip="SVG 확대 닫기" onClose={() => { setExpanded(false); setZoom(false); }} footer={<Button type="button" onClick={() => setZoom((value) => !value)}>{zoom ? "화면에 맞춤" : "원본 확대"}</Button>}>
      <div className={styles.svgZoomArea}>{url && !error ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className={`${styles.svgImage} ${zoom ? styles.svgImageZoom : ""}`} src={url} alt={label || "SVG 도형"} onError={imageError} />
      ) : <p role="status">안전하지 않거나 표시할 수 없는 SVG입니다.</p>}</div>
    </DialogFrame>
  </div>;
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

      {normalizeCodeBlocks(question).filter((block) => block.choiceIndex === undefined).map((block, index) => (
        block.language === "svg" ? <SvgBlock key={`${block.key}-${index}`} code={block.code} label={block.label} /> : <div className={styles.codeWrap} key={`${block.key}-${index}`}>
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
          <QuizTooltip label={explanationRequested ? "설명 요청 해제" : "자세한 설명 요청"}>
            <button
              className={`${styles.questionFlagButton} ${explanationRequested ? styles.questionFlagActive : ""}`}
              type="button"
              aria-label={explanationRequested ? "설명 요청 해제" : "자세한 설명 요청"}
              aria-pressed={explanationRequested}
              onClick={(event) => {
                event.stopPropagation();
                onToggleExplanation();
              }}
            >
              <Flag aria-hidden="true" />
            </button>
          </QuizTooltip>
        </div>
      </header>

      <QuestionContent question={question} parts={questionParts} promptIndex={promptIndex} />

      {(question.type === "single" || question.type === "multiple") ? (
        <div className={styles.choiceList}>
          {question.choices?.map((choice, choiceIndex) => {
            const value = String(choiceIndex + 1);
            const checked = selected.includes(value);
            const inputId = `quiz-choice-${index}-${choiceIndex}`;
            const blocks = normalizeCodeBlocks(question).filter((block) => block.choiceIndex === choiceIndex);

            return (
              <div className={styles.choiceItem} key={`${index}-${choiceIndex}`}>
              <label className={styles.choiceLabel} htmlFor={inputId}>
                <input
                  id={inputId}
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
              {blocks.length ? <div className={styles.choiceSvgContent}>{blocks.map((block, blockIndex) => <SvgBlock key={`${block.key}-${blockIndex}`} code={block.code} label={block.label} choice />)}</div> : null}
              </div>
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
                  <Flag className={styles.answerPreviewItemFlag} aria-label="자세한 설명 요청" />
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

function SavedQuizHistory({
  drawer,
  open = true,
  collapsed = false,
  view,
  activeSubjectId,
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
  onSelectSubject,
  onToggleCollapsed,
  collapseButtonRef,
  onLoad,
  onDelete,
  onToggleSubject,
  onCreateSubject,
  onOpenSubjectMenu,
  onRenameSubject,
  onDeleteSubject,
  onVisibilitySubject,
  subjectBusy,
  onOpenQuizMenu,
  onMoveQuiz,
  onRenameQuiz,
  onCloseMenus,
}: {
  drawer: boolean;
  open?: boolean;
  collapsed?: boolean;
  view: QuizView;
  activeSubjectId: number | null;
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
  onSelectSubject: (subjectId: number) => void;
  onToggleCollapsed: () => void;
  collapseButtonRef?: RefObject<HTMLButtonElement | null>;
  onLoad: (quizId: number) => void;
  onDelete: (quizId: number) => void;
  onToggleSubject: (subjectId: number) => void;
  onCreateSubject: () => void;
  onOpenSubjectMenu: (subjectId: number) => void;
  onRenameSubject: (subject: QuizSubject) => void;
  onDeleteSubject: (subject: QuizSubject) => void;
  onVisibilitySubject: (subject: QuizSubject) => void;
  subjectBusy: boolean;
  onOpenQuizMenu: (quizId: number) => void;
  onMoveQuiz: (quiz: QuizSummary) => void;
  onRenameQuiz: (quiz: QuizSummary) => void;
  onCloseMenus: () => void;
}) {
  const unassignedQuizzes = quizzes.filter((quiz) => quiz.subjectId === null);
  const [unassignedLimit, setUnassignedLimit] = useState(5);
  const [subjectLimits, setSubjectLimits] = useState<Record<number, number>>({});
  const [hiddenOpen, setHiddenOpen] = useState(false);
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
        <QuizTooltip label="Quiz 관리 메뉴">
          <button
            className={styles.savedQuizMenuButton}
            type="button"
            aria-haspopup="menu"
            aria-label={`${quiz.title} 관리 메뉴`}
            aria-expanded={quizMenuId === quiz.id}
            onClick={(event) => {
              event.stopPropagation();
              setMenuAnchor(event.currentTarget, 124);
              onOpenQuizMenu(quiz.id);
            }}
            disabled={actionQuizId !== null}
          >
            <MoreHorizontal aria-hidden="true" />
          </button>
        </QuizTooltip>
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
          <div className={styles.quizNavigationHeader}>
            <h2 className={`${styles.quizNavigationTitle} type-small`}>Quiz</h2>
            {!drawer ? (
              <QuizTooltip label="Sidebar 접기">
                <button
                  aria-controls="quiz-history"
                  aria-expanded="true"
                  aria-label="저장된 문제 사이드바 닫기"
                  className={styles.historyHeaderToggle}
                  ref={collapseButtonRef}
                  type="button"
                  onClick={onToggleCollapsed}
                ><PanelLeftClose aria-hidden="true" /></button>
              </QuizTooltip>
            ) : null}
          </div>
          <button className={styles.quizNavigationButton} type="button" onClick={onNewQuiz}>
            <Plus aria-hidden="true" />
            <span>새 퀴즈</span>
          </button>
          <button
            className={`${styles.quizNavigationButton} ${view === "home" && activeSubjectId === null ? styles.quizNavigationButtonActive : ""}`}
            type="button"
            aria-current={view === "home" && activeSubjectId === null ? "page" : undefined}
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
            <QuizTooltip label="과목 추가">
              <button className={styles.subjectAddButton} type="button" aria-label="과목 추가" onClick={onCreateSubject}>
                <Plus aria-hidden="true" />
              </button>
            </QuizTooltip>
            {drawer ? (
              <QuizTooltip label="Sidebar 닫기">
                <button className={styles.quizHistoryClose} type="button" aria-label="저장된 문제 닫기" onClick={onClose}>
                  <X aria-hidden="true" />
                </button>
              </QuizTooltip>
            ) : null}
          </div>
        </div>
        <ul className={styles.subjectList} aria-busy={actionQuizId !== null}>
          {subjects.some((subject) => subject.hidden) ? (
            <li className={styles.subjectItem}>
              <button className={styles.subjectHomeButton} type="button" aria-expanded={hiddenOpen} onClick={() => setHiddenOpen((open) => !open)}>
                {hiddenOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />} 숨긴 과목
              </button>
              {hiddenOpen ? <ul className={styles.subjectList}>{subjects.filter((subject) => subject.hidden).map((subject) => (
                <li className={styles.hiddenSubjectRow} key={subject.id}>
                  <span className={styles.hiddenSubjectName}><QuizTitle title={subject.name} /></span>
                  <button className={styles.hiddenSubjectRestore} type="button" disabled={subjectBusy} onClick={() => onVisibilitySubject(subject)} aria-label={`${subject.name} 복원`}>복원</button>
                </li>
              ))}</ul> : null}
            </li>
          ) : null}
          {subjects.filter((subject) => !subject.hidden).map((subject) => {
            const subjectQuizzes = quizzes.filter((quiz) => quiz.subjectId === subject.id);
            const expanded = expandedSubjectIds.has(subject.id);
            const visibleCount = subjectLimits[subject.id] ?? 5;
            return (
              <li className={styles.subjectItem} key={subject.id} ref={subjectMenuId === subject.id ? openMenuAnchorRef : undefined}>
                <div className={`${styles.subjectRow} ${subjectMenuId === subject.id || activeSubjectId === subject.id && view === "home" ? styles.subjectRowMenuOpen : ""}`}>
                  <QuizTooltip label={expanded ? "하위 퀴즈 접기" : "하위 퀴즈 펼치기"}>
                    <button
                      className={styles.subjectChevron}
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`${subject.name} 하위 퀴즈 ${expanded ? "접기" : "펼치기"}`}
                      onClick={() => onToggleSubject(subject.id)}
                    >
                      {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    </button>
                  </QuizTooltip>
                  <button
                    className={styles.subjectHomeButton}
                    type="button"
                    aria-label={`${subject.name} 과목 목록 ${expanded ? "접기" : "펼치기"}`}
                    aria-expanded={expanded}
                    onClick={() => onToggleSubject(subject.id)}
                  >
                    {expanded ? <FolderOpen aria-hidden="true" /> : <Folder aria-hidden="true" />}
                    <QuizTitle title={subject.name} />
                  </button>
                  <QuizTooltip label="과목 홈으로 이동"><button className={styles.subjectMenuButton} type="button" aria-label={`${subject.name} 과목 홈으로 이동`} aria-current={activeSubjectId === subject.id && view === "home" ? "page" : undefined} onClick={() => onSelectSubject(subject.id)}><Home aria-hidden="true" /></button></QuizTooltip>
                  <QuizTooltip label="과목 메뉴">
                    <button
                      className={styles.subjectMenuButton}
                      type="button"
                      aria-haspopup="menu"
                      aria-label={`${subject.name} 과목 메뉴`}
                      aria-expanded={subjectMenuId === subject.id}
                      disabled={subjectBusy}
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuAnchor(event.currentTarget, 88);
                        onOpenSubjectMenu(subject.id);
                      }}
                    >
                      <MoreHorizontal aria-hidden="true" />
                    </button>
                  </QuizTooltip>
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
          <div className={styles.savedQuizSectionHeader}>
            <h3 className="type-small" id="saved-quizzes-title">저장된 퀴즈</h3>

          </div>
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
        {activeQuiz ? (
          <>
            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onRenameQuiz(activeQuiz)}>이름 변경</button>
            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onMoveQuiz(activeQuiz)}>과목 변경</button>
            <button className={`${dropdownStyles.menuItem} ${dropdownStyles.menuItemDanger}`} type="button" role="menuitem" onClick={() => onDelete(activeQuiz.id)}>삭제</button>
          </>
        ) : null}
        {activeSubject ? (
          <>
            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onRenameSubject(activeSubject)}>이름 변경</button>
            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => onVisibilitySubject(activeSubject)}>과목 숨기기</button>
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
  const [registrationJson, setRegistrationJson] = useState("");
  const [editJsonDraft, setEditJsonDraft] = useState("");
  const [errorDialog, setErrorDialog] = useState<{ title: string; summary?: string; entries: { name?: string; message: string }[]; edit?: boolean } | null>(null);
  const [editJsonOpen, setEditJsonOpen] = useState(false);
  const [editJsonBusy, setEditJsonBusy] = useState(false);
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
  const [activeSubjectId, setActiveSubjectId] = useState<number | null>(null);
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
  const [subjectDeleteCount, setSubjectDeleteCount] = useState<number | null>(null);
  const [deleteSubjectQuizzes, setDeleteSubjectQuizzes] = useState(false);
  const [subjectDeleteError, setSubjectDeleteError] = useState("");
  const [moveQuiz, setMoveQuiz] = useState<QuizSummary | null>(null);
  const [moveSubjectId, setMoveSubjectId] = useState<number | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [renameQuiz, setRenameQuiz] = useState<QuizSummary | null>(null);
  const [quizName, setQuizName] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [homeQuizMenu, setHomeQuizMenu] = useState<QuizMenuPosition | null>(null);
  const [solverMenuOpen, setSolverMenuOpen] = useState(false);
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
  const subjectCountRequest = useRef(0);
  const detailRequest = useRef(0);
  const detailSelection = useRef<number | null>(null);
  const sidebarOwnerRef = useRef<number | null>(null);
  const currentUserId = useRef(user.id);
  const openMenuAnchorRef = useRef<HTMLLIElement | null>(null);
  const openMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const homeMenuAnchorRef = useRef<HTMLLIElement | null>(null);
  const homeMenuPopoverRef = useRef<HTMLDivElement | null>(null);
  const solverMenuAnchorRef = useRef<HTMLDivElement | null>(null);
  const compactHistoryToggle = useRef<HTMLButtonElement | null>(null);
  const collapseButtonRef = useRef<HTMLButtonElement | null>(null);
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreDesktopHistoryFocus = useRef(false);
  const jsonInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const restoreHistoryFocus = useRef(false);
  const isDesktop = useViewportMatch("(min-width: 1024px)", true);
  const currentSnapshot = useMemo(() => exam && quizJson !== null ? createQuizWorkspaceSnapshot({
    title: savedTitle,
    subjectId: savedSubjectId,
    quizJson,
    answers,
    explanationRequests,
  }) : null, [answers, exam, explanationRequests, quizJson, savedSubjectId, savedTitle]);
  const hasPendingFiles = fileItems.some((item) => item.file !== null && item.status !== "success");
  const hasRegistrationDraft = Boolean(registrationJson.trim());
  const hasEditJsonDraft = editJsonOpen && hasQuizJsonDraft(editJsonDraft, quizJson, false);
  const hasJsonDraft = hasRegistrationDraft || hasEditJsonDraft;
  const quizDataDirty = Boolean(exam && (savedQuizId === null || savedSnapshot === null))
    || Boolean(currentSnapshot && savedSnapshot && hasQuizWorkspaceChanges(currentSnapshot, savedSnapshot));
  const dirty = quizDataDirty || hasJsonDraft || hasPendingFiles;
  const navigationDraftDescription = [
    hasRegistrationDraft ? "등록 전 JSON 입력" : "",
    hasEditJsonDraft ? "Quiz JSON 수정 초안" : "",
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
    ?? (savedQuizId === null ? "unsaved" : quizDataDirty ? "changes" : "saved");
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
    shouldWarn: dirty || registrationBusy || fileBatchBusy || editJsonBusy || saveInProgress,
    canSave: Boolean(dirty && currentSnapshot && exam && quizJson !== null
      && !hasJsonDraft && !hasPendingFiles && !registrationBusy && !fileBatchBusy
      && !editJsonBusy && !saveInProgress && savedTitle.trim()),
    canDiscard: !registrationBusy && !fileBatchBusy && !editJsonBusy && !saveInProgress,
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
      shouldWarn: dirty || registrationBusy || fileBatchBusy || editJsonBusy || saveInProgress,
      canSave: Boolean(dirty && currentSnapshot && exam && quizJson !== null
        && !hasJsonDraft && !hasPendingFiles && !registrationBusy && !fileBatchBusy
        && !editJsonBusy && !saveInProgress && savedTitle.trim()),
      canDiscard: !registrationBusy && !fileBatchBusy && !editJsonBusy && !saveInProgress,
    };
  }, [user.id, savedQuizId, currentSnapshot, hasJsonDraft, hasPendingFiles, dirty,
    registrationBusy, fileBatchBusy, editJsonBusy, saveInProgress, exam, quizJson, savedTitle]);
  const answerPreview = useMemo(
    () => exam ? getQuizAnswerPreview(exam, answers, explanationRequests) : null,
    [answers, exam, explanationRequests],
  );
  const sidebarMatchesUser = sidebarOwnerId === user.id;
  const activeSubject = activeSubjectId === null ? null : subjects.find((subject) => subject.id === activeSubjectId) ?? null;
  const homeQuizzes = activeSubjectId === null
    ? savedQuizzes
    : savedQuizzes.filter((quiz) => quiz.subjectId === activeSubjectId);
  const homeMenuQuiz = homeQuizMenu ? savedQuizzes.find((quiz) => quiz.id === homeQuizMenu.quizId) ?? null : null;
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
          setRegistrationJson("");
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
      setRegistrationJson("");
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
      setEditJsonDraft("");
      setEditJsonOpen(false);
      setActiveSubjectId(null);
      setSubjectToDelete(null);
      subjectCountRequest.current += 1;
      setHomeQuizMenu(null);
      setSolverMenuOpen(false);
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
    if (subjectMenuId === null && quizMenuId === null && homeQuizMenu === null && !solverMenuOpen) return;

    // 메뉴 영역 밖 입력과 Escape 키의 메뉴 닫기
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Node && (
        openMenuAnchorRef.current?.contains(event.target)
        || openMenuPopoverRef.current?.contains(event.target)
        || homeMenuAnchorRef.current?.contains(event.target)
        || homeMenuPopoverRef.current?.contains(event.target)
        || solverMenuAnchorRef.current?.contains(event.target)
      )) return;
      setSubjectMenuId(null);
      setQuizMenuId(null);
      setHomeQuizMenu(null);
      setSolverMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSubjectMenuId(null);
      setQuizMenuId(null);
      setHomeQuizMenu(null);
      setSolverMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [homeQuizMenu, quizMenuId, solverMenuOpen, subjectMenuId]);

  // Sidebar 전환 후 새 토글로 키보드 포커스 이동
  useEffect(() => {
    if (!isDesktop || !restoreDesktopHistoryFocus.current) return;
    restoreDesktopHistoryFocus.current = false;
    (historyCollapsed ? expandButtonRef : collapseButtonRef).current?.focus();
  }, [historyCollapsed, isDesktop]);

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

  // 신규 입력·선택 Workspace와 미완료 파일 초안 초기화
  const resetWorkspace = () => {
    setRegistrationJson("");
    setEditJsonDraft("");
    setEditJsonOpen(false);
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

  // 저장 Snapshot 기준으로 현재 입력과 풀이 변경사항 폐기
  const discardWorkspaceChanges = () => {
    setRegistrationJson("");
    setEditJsonDraft("");
    setEditJsonOpen(false);
    setFileItems((current) => current.filter((item) => item.status === "success"));
    setRegistrationError("");
    setRegistrationSuccess("");
    setSaveFeedback(null);

    if (savedQuizId === null || !savedSnapshot) {
      if (exam) resetWorkspace();
      return;
    }

    try {
      setSavedTitle(savedSnapshot.title);
      setSavedSubjectId(savedSnapshot.subjectId);
      setAnswers(JSON.parse(savedSnapshot.answers) as QuizAnswers);
      setExplanationRequests(JSON.parse(savedSnapshot.explanationRequests) as QuizQuestionReference[]);
    } catch {
      setSaveFeedback("error");
      notify({ type: "error", title: "저장 상태 복원 실패", message: "현재 화면을 유지했습니다. 저장 목록에서 Quiz를 다시 불러오세요.", critical: true });
    }
  };

  // 변경사항 폐기 후 보류한 홈·Quiz·History 이동 실행
  const discardAndContinueNavigation = (requestId: number) => {
    const request = pendingNavigationRef.current;
    if (!request || request.id !== requestId || !guardStateRef.current.canDiscard) return;
    if (!request.deferDiscard) discardWorkspaceChanges();
    continuePendingNavigation(requestId);
  };

  // 풀이와 홈 Composer의 각 초기화 동선 분리
  const handleReset = () => {
    if (registrationBusy || fileBatchBusy || editJsonBusy || saveInFlight.current) {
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
    if (hasRegistrationDraft || hasPendingFiles) {
      setConfirmation({ kind: "reset-draft" });
    }
  };

  // 입력 Snapshot과 시작 시점 과목을 고정해 저장
  const handleRegisterDraft = async () => {
    if (directRegistrationInFlight.current || fileBatchInFlight.current) return;
    directRegistrationInFlight.current = true;
    setRegistrationBusy(true);
    setRegistrationError("");
    setRegistrationSuccess("");
    const snapshot = registrationJson;
    const subjectId = activeSubjectId;
    let registration: ReturnType<typeof parseQuizRegistrationJson>;
    try {
      registration = parseQuizRegistrationJson(snapshot);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Quiz JSON을 확인하세요.";
      setErrorDialog({ title: "JSON 등록 실패", entries: [{ message }] });
      notify({ type: "error", title: "JSON 등록 실패", message: "입력한 JSON을 확인해 주세요." });
      directRegistrationInFlight.current = false;
      setRegistrationBusy(false);
      return;
    }

    const ownerId = user.id;
    try {
      const saved = await createQuiz({ title: registration.title, quizJson: registration.quizJson, responseJson: {}, subjectId });
      if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0) {
        throw new Error("등록 응답에서 Quiz ID를 확인하지 못했습니다.");
      }
      if (ownerId !== currentUserId.current) return;
      if (jsonInputRef.current?.value === snapshot) setRegistrationJson("");
      setRegistrationSuccess("퀴즈 등록 완료");
      notify({ type: "success", title: "퀴즈 등록 완료", message: `“${saved.title}”을 저장했습니다.` });
      void loadSavedQuizzes();
    } catch (caught) {
      if (ownerId !== currentUserId.current) return;
      const message = formatQuizError(caught);
      const uncertain = caught instanceof ApiNetworkError
        || !(caught instanceof ApiError)
        || caught.status >= 500;
      if (uncertain) setRegistrationError(`${message} 서버 저장 여부를 확인할 수 없습니다. 목록을 확인한 뒤 다시 등록하세요. 재등록 시 중복 생성 가능성이 있습니다.`);
      else setErrorDialog({ title: "JSON 등록 실패", entries: [{ message }] });
      notify({
        type: "error",
        title: uncertain ? "등록 결과 확인 필요" : "퀴즈 등록 실패",
        message: uncertain ? `${message} 목록을 확인한 뒤 재등록하세요.` : "입력한 JSON을 확인해 주세요.",
        critical: uncertain,
      });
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
      subjectId: activeSubjectId,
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
    let successfulCount = 0;
    let failedCount = 0;
    const failures: { name: string; message: string }[] = [];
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
            subjectId: item.subjectId,
          });
          if (!saved || !Number.isSafeInteger(saved.id) || saved.id <= 0) {
            throw new Error("등록 응답에서 Quiz ID를 확인하지 못했습니다.");
          }
          refreshList = true;
          successfulCount += 1;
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
          if (status === "failed") { failedCount += 1; failures.push({ name: item.name, message }); }
          setFileItems((current) => current.map((candidate) => candidate.id === item.id
            ? { ...candidate, status, message: uncertain ? `${message} 서버 저장 여부를 확인할 수 없습니다.` : message }
            : candidate));
          if (status !== "failed") {
            notify({ type: "error", title: "파일 등록 결과 확인 필요", message: `${item.name}: ${message}`, critical: true });
          }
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
      if (successfulCount > 0) {
        setRegistrationSuccess(`${successfulCount}개 퀴즈 등록 완료`);
        notify({ type: "success", title: "파일 등록 완료", message: `${successfulCount}개 퀴즈를 저장했습니다.` });
      }
      if (failedCount > 0) {
        const title = items.length > 1 ? "일부 파일 등록 실패" : "JSON 등록 실패";
        setErrorDialog({ title, summary: items.length > 1 ? `${items.length}개 파일 중 ${successfulCount}개 등록 완료 · ${failedCount}개 등록 실패` : undefined, entries: failures });
        notify({ type: "error", title, message: `${failedCount}개 파일을 등록하지 못했습니다.` });
      }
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
  const handleFileDrop = (event: DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    setDropActive(false);
    void processFileItems(Array.from(event.dataTransfer.files));
  };

  // 파일 Drag 중 Composer 기본 Browser 동작만 차단
  const handleFileDragOver = (event: DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!fileBatchInFlight.current && !directRegistrationInFlight.current) setDropActive(true);
  };

  // Composer 내부 이동에서는 Drop 강조 유지
  const handleFileDragLeave = (event: DragEvent<HTMLElement>) => {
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
    if (registrationBusy || fileBatchBusy || editJsonBusy || saveInFlight.current) {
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

  // 현재 Quiz 변경사항 보호 후 전체 홈 또는 과목 홈 전환
  const requestHome = (subjectId: number | null) => {
    if (workspaceView === "home" && activeSubjectId === subjectId) {
      setHistoryOpen(false);
      return;
    }
    if (registrationBusy || fileBatchBusy || editJsonBusy || saveInFlight.current) {
      notify({ type: "warning", title: "화면을 이동할 수 없음", message: "등록 또는 저장 요청이 끝난 뒤 다시 이동하세요." });
      return;
    }
    const continueHome = () => {
      setActiveSubjectId(subjectId);
      setWorkspaceView("home");
      setHistoryOpen(false);
      setAnswerDrawerOpen(false);
    };
    if (dirty) {
      const subjectName = subjects.find((item) => item.id === subjectId)?.name;
      openNavigationGuard({
        id: ++navigationSequence.current,
        kind: "workspace",
        href: subjectName ?? "전체 퀴즈",
        resume: continueHome,
      });
      return;
    }
    continueHome();
  };

  // 전체 퀴즈 홈 이동
  const showAllQuizzes = () => {
    if (workspaceView === "home" && activeSubjectId === null) void loadSavedQuizzes();
    requestHome(null);
  };

  // 과목 퀴즈 홈 이동
  const showSubjectHome = (subjectId: number) => requestHome(subjectId);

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
    const subjectId = savedSubjectId;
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
      const uncertain = caught instanceof ApiNetworkError
        || !(caught instanceof ApiError)
        || caught.status >= 500;
      notify({ type: "error", title: "저장 실패", message: `${formatQuizError(caught)}${uncertain ? " 저장 여부를 목록에서 확인한 뒤 다시 시도하세요." : ""}`, critical: uncertain });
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

      setQuizJson(saved.quizJson);
      setEditJsonDraft("");
      setEditJsonOpen(false);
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
    setQuizMenuId(null);
    setHomeQuizMenu(null);
    setSolverMenuOpen(false);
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
      setRegistrationJson("");
      setFileItems((current) => current.filter((item) => item.status === "success"));
      setRegistrationError("");
      setRegistrationSuccess("");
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
        : await updateQuizSubject(subjectDialog.subject.id, { name });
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

  // 과목 표시 상태 변경과 진행 중인 과목 홈 초안 보호
  const changeSubjectVisibility = (subject: QuizSubject) => {
    if (registrationBusy || fileBatchBusy || editJsonBusy || saveInFlight.current) {
      notify({ type: "warning", title: "과목 변경 대기", message: "진행 중인 등록 또는 저장이 끝난 뒤 다시 시도하세요." });
      return;
    }
    const change = async () => {
      if (subjectBusy) return;
      const owner = user.id;
      setSubjectBusy(true);
      setSubjectMenuId(null);
      setSolverMenuOpen(false);
      sidebarRequest.current += 1;
      try {
        const updated = await updateQuizSubject(subject.id, { hidden: !subject.hidden });
        if (owner !== currentUserId.current) return;
        setSubjects((current) => current.map((item) => item.id === updated.id ? updated : item));
        setExpandedSubjectIds((current) => { const next = new Set(current); next.delete(subject.id); return next; });
        if (updated.hidden && workspaceView === "home" && activeSubjectId === subject.id) setActiveSubjectId(null);
        notify({ type: "success", title: updated.hidden ? "과목 숨김 완료" : "과목 복원 완료", message: `“${updated.name}” 과목을 변경했습니다.` });
        void loadSavedQuizzes();
      } catch (caught) {
        if (owner === currentUserId.current) notify({ type: "error", title: "과목 변경 실패", message: formatQuizError(caught) });
      } finally {
        setSubjectBusy(false);
      }
    };
    if (!subject.hidden && workspaceView === "home" && activeSubjectId === subject.id && (hasRegistrationDraft || hasPendingFiles)) {
      openNavigationGuard({ id: ++navigationSequence.current, kind: "workspace", href: "과목 숨기기", resume: () => { void change(); } });
    } else {
      void change();
    }
  };

  // 삭제 대상의 최신 Quiz 수 조회와 관련 미저장 내용 보호
  const requestSubjectDelete = (subject: QuizSubject) => {
    if (subjectBusy) return;
    if (registrationBusy || fileBatchBusy || editJsonBusy || saveInFlight.current || detailLoading) {
      notify({ type: "warning", title: "과목 삭제 대기", message: "진행 중인 등록 또는 저장이 끝난 뒤 다시 시도하세요." });
      return;
    }
    setSubjectMenuId(null);
    setSolverMenuOpen(false);
    const open = () => {
      const request = ++subjectCountRequest.current;
      const owner = user.id;
      setSubjectToDelete(subject);
      setSubjectDeleteCount(null);
      setDeleteSubjectQuizzes(false);
      setSubjectDeleteError("");
      void getQuizzes().then((response) => {
        if (request === subjectCountRequest.current && owner === currentUserId.current) {
          setSubjectDeleteCount(response.items.filter((quiz) => quiz.subjectId === subject.id).length);
        }
      }).catch((caught) => {
        if (request === subjectCountRequest.current && owner === currentUserId.current) setSubjectDeleteError(formatQuizError(caught));
      });
    };
    open();
  };

  // 과목 삭제 후 서버 목록 기준 Quiz 그룹 재동기화
  const removeSubject = async (subject: QuizSubject, deleteQuizzes: boolean) => {
    if (subjectBusy) return;
    const owner = user.id;
    setSubjectBusy(true);
    try {
      await deleteQuizSubject(subject.id, deleteQuizzes);
      if (owner !== currentUserId.current) return;
      sidebarRequest.current += 1;
      detailRequest.current += 1;
      const deletedIds = new Set(savedQuizzes.filter((quiz) => quiz.subjectId === subject.id).map((quiz) => quiz.id));
      setSavedQuizzes((current) => deleteQuizzes
        ? current.filter((quiz) => quiz.subjectId !== subject.id)
        : current.map((quiz) => quiz.subjectId === subject.id ? { ...quiz, subjectId: null } : quiz));
      setSubjects((current) => current.filter((item) => item.id !== subject.id));
      setFileItems((current) => current.map((item) => item.subjectId === subject.id ? { ...item, subjectId: null } : item));
      setExpandedSubjectIds((current) => {
        const next = new Set(current);
        next.delete(subject.id);
        return next;
      });
      if ((!deleteQuizzes || savedQuizId === null) && savedSubjectId === subject.id) {
        setSavedSubjectId(null);
        setSavedSnapshot((current) => current ? { ...current, subjectId: null } : null);
      }
      if (deleteQuizzes && savedQuizId !== null && (savedSubjectId === subject.id || deletedIds.has(savedQuizId))) {
        setQuizJson(null);
        setExam(null);
        setAnswers({});
        setExplanationRequests([]);
        setSavedQuizId(null);
        setSavedSubjectId(null);
        setSavedTitle("");
        setSavedSnapshot(null);
        setSaveFeedback(null);
        setAnswerDrawerOpen(false);
        if (workspaceView === "solver") {
          setEditJsonDraft("");
          setEditJsonOpen(false);
          setWorkspaceView("home");
        }
      }
      if (activeSubjectId === subject.id) setActiveSubjectId(null);
      setSubjectToDelete(null);
      notify({ type: "success", title: "과목 삭제 완료", message: deleteQuizzes ? "과목과 포함된 퀴즈를 삭제했습니다." : "과목을 삭제했습니다. 포함된 퀴즈는 과목 미지정으로 이동했습니다." });
      await loadSavedQuizzes();
    } catch (caught) {
      setSubjectToDelete(subject);
      setSubjectDeleteError(formatQuizError(caught));
    } finally {
      setSubjectBusy(false);
    }
  };

  // 삭제 대상 Quiz의 미저장 풀이에 대한 폐기 확인
  const confirmSubjectDelete = () => {
    if (!subjectToDelete || subjectBusy || subjectDeleteCount === null) return;
    const subject = subjectToDelete;
    if (deleteSubjectQuizzes && savedQuizId !== null && savedSubjectId === subject.id && (quizDataDirty || hasEditJsonDraft)) {
      setSubjectToDelete(null);
      openNavigationGuard({
        id: ++navigationSequence.current, kind: "workspace", href: "과목과 퀴즈 삭제", deferDiscard: true,
        resume: () => { void removeSubject(subject, true); },
        cancel: () => setSubjectToDelete(subject),
      });
      return;
    }
    void removeSubject(subject, deleteSubjectQuizzes);
  };

  // Quiz 과목 이동 Dialog 초기화
  const openMoveDialog = (quiz: QuizSummary) => {
    setMoveQuiz(quiz);
    setMoveSubjectId(quiz.subjectId);
    setQuizMenuId(null);
    setHomeQuizMenu(null);
    setSolverMenuOpen(false);
  };

  // 중앙 목록의 Quiz 메뉴를 화면 안쪽에 고정 배치
  const openHomeQuizMenu = (quiz: QuizSummary, button: HTMLButtonElement) => {
    const rect = button.getBoundingClientRect();
    const width = 144;
    const height = 128;
    setHomeQuizMenu({
      quizId: quiz.id,
      top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8)),
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
    });
    setSolverMenuOpen(false);
    setQuizMenuId(null);
    setSubjectMenuId(null);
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
      void loadSavedQuizzes();
    } finally {
      setMoveBusy(false);
    }
  };

  // 공통 관리 메뉴에서 Quiz 이름 변경 Dialog 초기화
  const openRenameDialog = (quiz: QuizSummary) => {
    setRenameQuiz(quiz);
    setQuizName(quiz.title);
    setQuizMenuId(null);
    setHomeQuizMenu(null);
    setSolverMenuOpen(false);
  };

  // Quiz 제목 PATCH 후 Sidebar·홈·현재 풀이 이름 동기화
  const submitQuizRename = async () => {
    if (!renameQuiz || renameBusy) return;
    const title = quizName.trim();
    if (!title || title.length > 200) {
      notify({ type: "warning", title: "Quiz 이름 확인 필요", message: "Quiz 이름은 공백 없이 1~200자로 입력해 주세요." });
      return;
    }
    setRenameBusy(true);
    try {
      const saved = await updateQuiz(renameQuiz.id, { title });
      if (savedQuizId === saved.id) {
        setSavedTitle(saved.title);
        setSavedSnapshot((current) => current ? { ...current, title: saved.title } : current);
      }
      setRenameQuiz(null);
      notify({ type: "success", title: "Quiz 이름 변경 완료", message: `“${saved.title}”으로 변경했습니다.` });
      await loadSavedQuizzes();
    } catch (caught) {
      const message = formatQuizError(caught);
      notify({ type: "error", title: "Quiz 이름 변경 실패", message });
    } finally {
      setRenameBusy(false);
    }
  };

  // 관리 메뉴에서만 기존 JSON 편집 초안 표시
  const openJsonEditDialog = () => {
    if (savedQuizId === null || quizJson === null) {
      notify({ type: "warning", title: "JSON을 수정할 수 없음", message: "저장된 Quiz를 먼저 선택하세요." });
      return;
    }
    setEditJsonDraft(JSON.stringify(quizJson, null, 2));
    setEditJsonOpen(true);
    setSolverMenuOpen(false);
  };

  // Backend 원자적 JSON 갱신과 답안·Flag 초기화 계약 사용
  const saveJsonEdit = async () => {
    if (savedQuizId === null || quizJson === null || editJsonBusy || saveInFlight.current) return;
    let parsedExam: QuizExam;
    try {
      parsedExam = parseExamJson(editJsonDraft);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Quiz JSON을 확인하세요.";
      setErrorDialog({ title: "JSON 수정 실패", entries: [{ name: savedTitle, message }], edit: true });
      notify({ type: "error", title: "JSON 수정 실패", message: "입력한 JSON을 확인해 주세요." });
      return;
    }
    const parsedJson: unknown = parsedExam;
    if (!hasQuizJsonChanges(parsedJson, quizJson)) {
      setEditJsonOpen(false);
      setEditJsonDraft("");
      return;
    }

    const targetId = savedQuizId;
    const ownerId = user.id;
    setEditJsonBusy(true);
    try {
      const saved = await updateQuiz(targetId, { quizJson: parsedJson });
      if (ownerId !== currentUserId.current || targetId !== workspaceStateRef.current.quizId || saved.id !== targetId) return;
      const emptyAnswers: QuizAnswers = {};
      const emptyRequests: QuizQuestionReference[] = [];
      setQuizJson(parsedJson);
      setExam(parsedExam);
      setAnswers(emptyAnswers);
      setExplanationRequests(emptyRequests);
      setSavedTitle(saved.title);
      setSavedSubjectId(saved.subjectId);
      setSavedSnapshot(createQuizWorkspaceSnapshot({
        title: saved.title,
        subjectId: saved.subjectId,
        quizJson: parsedJson,
        answers: emptyAnswers,
        explanationRequests: emptyRequests,
      }));
      setEditJsonOpen(false);
      setEditJsonDraft("");
      setSaveFeedback(null);
      notify({ type: "success", title: "Quiz JSON 수정 완료", message: "JSON을 수정하고 기존 답안과 설명 요청을 초기화했습니다." });
      void loadSavedQuizzes();
    } catch (caught) {
      const message = formatQuizError(caught);
      const uncertain = caught instanceof ApiNetworkError
        || !(caught instanceof ApiError)
        || caught.status >= 500;
      if (!uncertain) setErrorDialog({ title: "JSON 수정 실패", entries: [{ name: savedTitle, message }], edit: true });
      notify({ type: "error", title: uncertain ? "JSON 수정 결과 확인 필요" : "JSON 수정 실패", message: uncertain ? `${message} 서버 저장 여부를 목록에서 확인한 뒤 다시 시도하세요.` : "입력한 JSON을 확인해 주세요.", critical: uncertain });
      if (uncertain) void loadSavedQuizzes();
    } finally {
      setEditJsonBusy(false);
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
              key={user.id}
              drawer={false}
              collapsed={historyCollapsed}
              view={workspaceView}
              activeSubjectId={activeSubjectId}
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
              onSelectSubject={showSubjectHome}
              collapseButtonRef={collapseButtonRef}
              onToggleCollapsed={() => {
                restoreDesktopHistoryFocus.current = true;
                setHistoryCollapsed(true);
              }}
              onLoad={requestRestore}
              onDelete={requestDelete}
              onToggleSubject={toggleSubject}
              onCreateSubject={() => openSubjectDialog({ kind: "create" })}
              onOpenSubjectMenu={(subjectId) => {
                setQuizMenuId(null);
                setHomeQuizMenu(null);
                setSolverMenuOpen(false);
                setSubjectMenuId((current) => current === subjectId ? null : subjectId);
              }}
              onRenameSubject={(subject) => openSubjectDialog({ kind: "rename", subject })}
              onDeleteSubject={requestSubjectDelete}
              onVisibilitySubject={changeSubjectVisibility}
              subjectBusy={subjectBusy}
              onOpenQuizMenu={(quizId) => {
                setSubjectMenuId(null);
                setHomeQuizMenu(null);
                setSolverMenuOpen(false);
                setQuizMenuId((current) => current === quizId ? null : quizId);
              }}
              onMoveQuiz={openMoveDialog}
              onRenameQuiz={openRenameDialog}
              onCloseMenus={() => {
                setSubjectMenuId(null);
                setQuizMenuId(null);
                setHomeQuizMenu(null);
                setSolverMenuOpen(false);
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
                key={user.id}
                drawer
                open={historyOpen}
                view={workspaceView}
                activeSubjectId={activeSubjectId}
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
                onSelectSubject={showSubjectHome}
                onToggleCollapsed={() => undefined}
                onLoad={requestRestore}
                onDelete={requestDelete}
                onToggleSubject={toggleSubject}
                onCreateSubject={() => openSubjectDialog({ kind: "create" })}
                onOpenSubjectMenu={(subjectId) => {
                  setQuizMenuId(null);
                  setHomeQuizMenu(null);
                  setSolverMenuOpen(false);
                  setSubjectMenuId((current) => current === subjectId ? null : subjectId);
                }}
                onRenameSubject={(subject) => openSubjectDialog({ kind: "rename", subject })}
                onDeleteSubject={requestSubjectDelete}
                onVisibilitySubject={changeSubjectVisibility}
                subjectBusy={subjectBusy}
                onOpenQuizMenu={(quizId) => {
                  setSubjectMenuId(null);
                  setHomeQuizMenu(null);
                  setSolverMenuOpen(false);
                  setQuizMenuId((current) => current === quizId ? null : quizId);
                }}
                onMoveQuiz={openMoveDialog}
                onRenameQuiz={openRenameDialog}
                onCloseMenus={() => {
                  setSubjectMenuId(null);
                  setQuizMenuId(null);
                  setHomeQuizMenu(null);
                  setSolverMenuOpen(false);
                }}
              />
            </>
          ) : null}

          {isDesktop && historyCollapsed ? <div className={styles.collapsedHistoryToggle}><QuizTooltip label="Sidebar 펼치기"><button aria-controls="quiz-history" aria-expanded="false" aria-label="저장된 문제 사이드바 열기" className={styles.historyHeaderToggle} ref={expandButtonRef} type="button" onClick={() => { restoreDesktopHistoryFocus.current = true; setHistoryCollapsed(false); }}><PanelLeftOpen aria-hidden="true" /></button></QuizTooltip></div> : null}
          <div className={styles.quizMain}>
            <div className={`${styles.quizContent} ${workspaceView === "solver" ? styles.quizContentSolver : ""}`}>
              {workspaceView === "home" ? (
                <>
                  <header className={`${styles.pageHeader} ${styles.quizPageHeader}`}>
                    <div className={styles.quizPageHeaderInner}>
                      <div className={styles.quizHomeTitle}>
                        {activeSubject ? <Folder aria-hidden="true" /> : <LayoutList aria-hidden="true" />}
                        <h1 className="type-heading">{activeSubject?.name ?? "전체 퀴즈"}</h1>
                      </div>
                      {activeSubject ? (
                        <div className={styles.quizSolverMenuAnchor} ref={solverMenuAnchorRef}>
                          <QuizTooltip label="과목 관리 메뉴"><button className={styles.quizSolverIconButton} type="button" aria-label="과목 관리 메뉴" aria-haspopup="menu" aria-expanded={solverMenuOpen} onClick={() => { setSolverMenuOpen((open) => !open); setSubjectMenuId(null); setQuizMenuId(null); setHomeQuizMenu(null); }}><MoreHorizontal aria-hidden="true" /></button></QuizTooltip>
                          {solverMenuOpen ? <div className={`${dropdownStyles.popupSurface} ${dropdownStyles.menuPopup} ${styles.quizSolverMenu}`} role="menu">
                            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => { setSolverMenuOpen(false); openSubjectDialog({ kind: "rename", subject: activeSubject }); }}>이름 변경</button>
                            <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => changeSubjectVisibility(activeSubject)}>과목 숨기기</button>
                            <button className={`${dropdownStyles.menuItem} ${dropdownStyles.menuItemDanger}`} type="button" role="menuitem" onClick={() => requestSubjectDelete(activeSubject)}>과목 삭제</button>
                          </div> : null}
                        </div>
                      ) : null}
                    </div>
                  </header>
                  <section
                    className={`${styles.quizComposer} ${dropActive ? styles.quizComposerDropActive : ""}`}
                    aria-label="퀴즈 JSON Composer"
                    data-drop-active={dropActive}
                    onDragEnter={handleFileDragOver}
                    onDragOver={handleFileDragOver}
                    onDragLeave={handleFileDragLeave}
                    onDrop={handleFileDrop}
                  >
                    <textarea
                      className={`${styles.quizComposerTextarea} type-body`}
                      aria-label="퀴즈 JSON 입력"
                      placeholder="퀴즈 JSON을 입력하세요."
                      spellCheck={false}
                      ref={jsonInputRef}
                      value={registrationJson}
                      onChange={(event) => {
                        setRegistrationJson(event.currentTarget.value);
                        setRegistrationError("");
                        setRegistrationSuccess("");
                      }}
                    />
                    <div className={styles.quizComposerToolbar}>
                      <div className={styles.quizComposerLeadingActions}>
                        <input
                          className={styles.quizFileInput}
                          ref={fileInputRef}
                          type="file"
                          accept=".json,application/json"
                          multiple
                          tabIndex={-1}
                          aria-label="JSON 파일 탐색기"
                          onChange={handleFileSelection}
                        />
                        <button
                          className={styles.quizFileSelectButton}
                          type="button"
                          aria-label="JSON 첨부"
                          disabled={registrationBusy || fileBatchBusy}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <Upload aria-hidden="true" /> <span>JSON 첨부</span>
                        </button>
                      </div>
                      <div className={styles.quizComposerActions}>
                        <QuizTooltip label="입력 초기화">
                          <button
                            className={styles.quizComposerIconButton}
                            type="button"
                            aria-label="입력 초기화"
                            disabled={!registrationJson.trim() || registrationBusy || fileBatchBusy}
                            onClick={handleReset}
                          ><Eraser aria-hidden="true" /></button>
                        </QuizTooltip>
                        <QuizTooltip label="GPT 문제 생성 지시문 복사">
                          <button
                            className={styles.quizComposerIconButton}
                            type="button"
                            aria-label="GPT 문제 생성 지시문 복사"
                            onClick={() => void handlePromptCopy()}
                          ><Copy aria-hidden="true" /></button>
                        </QuizTooltip>
                        <QuizTooltip label="퀴즈 등록">
                          <button
                            className={styles.quizComposerSubmit}
                            type="button"
                            aria-label={registrationBusy ? "퀴즈 등록 중" : "퀴즈 등록"}
                            disabled={!registrationJson.trim() || registrationBusy || fileBatchBusy}
                            onClick={() => void handleRegisterDraft()}
                          ><ArrowUp aria-hidden="true" /></button>
                        </QuizTooltip>
                      </div>
                    </div>
                  </section>
                  {registrationError ? <p className={`${styles.quizRegistrationError} ${styles.quizComposerFeedback} type-small`} role="alert">{registrationError}</p> : null}
                  {registrationSuccess ? <p className={`${styles.quizRegistrationSuccess} ${styles.quizComposerFeedback} type-small`} role="status">{registrationSuccess}</p> : null}
                  {fileItems.length > 0 ? (
                    <section className={styles.quizFileQueue} aria-label="파일 등록 결과">
                      <div className={styles.quizFileQueueHeading}>
                        <h2 className="type-small">첨부 파일</h2>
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

                                {item.status === "unknown" ? (
                                  <p className={`${styles.quizFileItemWarning} type-small`}>목록에서 저장 여부를 확인한 뒤 다시 등록을 선택하세요. 재등록 시 같은 파일이 중복될 수 있습니다.</p>
                                ) : null}
                              </div>
                              <div className={styles.quizFileItemActions}>
                                {item.status === "failed" && item.message ? <QuizTooltip label="오류 상세 보기"><button className={styles.quizFileRemove} type="button" aria-label={`오류 상세 보기 ${item.name}`} onClick={() => setErrorDialog({ title: "JSON 등록 실패", entries: [{ name: item.name, message: item.message! }] })}><Eye aria-hidden="true" /></button></QuizTooltip> : null}
                                {canRetry ? (
                                  <button
                                    className={`${styles.quizFileRetry} type-small`}
                                    type="button"
                                    disabled={fileBatchBusy || registrationBusy}
                                    aria-label={`${item.status === "unknown" ? "다시 등록" : "다시 시도"} ${item.name}`}
                                    onClick={() => retryFileItem(item.id)}
                                  >
                                    {item.status === "unknown" ? "다시 등록" : "다시 시도"}
                                  </button>
                                ) : null}
                                <QuizTooltip label={`파일 항목 제거 ${item.name}`}>
                                  <button
                                    className={styles.quizFileRemove}
                                    type="button"
                                    aria-label={`파일 항목 제거 ${item.name}`}
                                    disabled={fileBatchBusy || registrationBusy}
                                    onClick={() => removeFileItem(item.id)}
                                  ><X aria-hidden="true" /></button>
                                </QuizTooltip>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    </section>
                  ) : null}
                </>
              ) : (
                <header className={`${styles.pageHeader} ${styles.quizSolverHeader}`}>
                  <div className={styles.quizSolverHeading}>
                    <h1 className="type-title">{savedTitle || exam?.title || "Quiz"}</h1>
                    <p className="type-small">
                      {[subjects.find((subject) => subject.id === savedSubjectId)?.name, exam ? `${exam.questions.length}문항` : ""]
                        .filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className={styles.quizSolverActions}>
                    <span
                      className={`${styles.quizSaveStatus} type-small`}
                      data-save-status={saveStatus}
                      role="status"
                      aria-label="저장 상태"
                    >
                      {saveStatus === "saving" ? "저장 중"
                        : saveStatus === "saved" ? "저장됨"
                          : saveStatus === "error" ? "저장 실패"
                            : saveStatus === "changes" ? "변경사항" : "저장 안 됨"}
                    </span>
                    <QuizTooltip label="풀이 저장">
                      <button
                        className={styles.quizSolverIconButton}
                        type="button"
                        aria-label="풀이 저장"
                        disabled={!quizDataDirty || hasJsonDraft || hasPendingFiles || saveStatus === "saving"}
                        onClick={() => void handleSave()}
                      ><Save aria-hidden="true" /></button>
                    </QuizTooltip>
                    <QuizTooltip label="풀이 초기화">
                      <button
                        className={styles.quizSolverIconButton}
                        type="button"
                        aria-label="풀이 초기화"
                        disabled={registrationBusy || fileBatchBusy || editJsonBusy || saveInProgress}
                        onClick={handleReset}
                      ><Eraser aria-hidden="true" /></button>
                    </QuizTooltip>
                    <div className={styles.quizSolverMenuAnchor} ref={solverMenuAnchorRef}>
                      <QuizTooltip label="Quiz 관리 메뉴">
                        <button
                          className={styles.quizSolverIconButton}
                          type="button"
                          aria-label="Quiz 관리 메뉴"
                          aria-haspopup="menu"
                          aria-expanded={solverMenuOpen}
                          onClick={() => {
                            setSolverMenuOpen((open) => !open);
                            setHomeQuizMenu(null);
                            setQuizMenuId(null);
                            setSubjectMenuId(null);
                          }}
                        ><MoreHorizontal aria-hidden="true" /></button>
                      </QuizTooltip>
                      {solverMenuOpen && savedQuizId !== null ? (
                        <div className={`${dropdownStyles.popupSurface} ${dropdownStyles.menuPopup} ${styles.quizSolverMenu}`} role="menu">
                          <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={openJsonEditDialog}>Quiz JSON 수정</button>
                          <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => {
                            const quiz = savedQuizzes.find((item) => item.id === savedQuizId);
                            if (quiz) openRenameDialog(quiz);
                          }}>이름 변경</button>
                          <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => {
                            const quiz = savedQuizzes.find((item) => item.id === savedQuizId);
                            if (quiz) openMoveDialog(quiz);
                          }}>과목 변경</button>
                          <button className={`${dropdownStyles.menuItem} ${dropdownStyles.menuItemDanger}`} type="button" role="menuitem" onClick={() => requestDelete(savedQuizId)}>삭제</button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </header>
              )}

              {workspaceView === "home" ? (
                <section className={styles.quizHomeList} aria-label="저장된 퀴즈 목록" aria-busy={savedLoading}>
                  <div className={styles.quizHomeListHeading}>
                    <h2 className="type-title">저장된 퀴즈</h2>
                    {savedListLoaded && !savedLoadError ? <span className="type-small">{homeQuizzes.length}개</span> : null}
                  </div>
                  {savedLoading ? <p className={`${styles.quizHomeMessage} type-body`} role="status">Quiz 목록을 불러오는 중입니다.</p> : null}
                  {!savedLoading && savedLoadError ? (
                    <div className={styles.quizHomeMessage} role="status" aria-live="polite">
                      <p className="type-body">저장된 Quiz 목록을 불러오지 못했습니다.</p>
                      <Button variant="secondary" type="button" onClick={() => void loadSavedQuizzes()}>다시 시도</Button>
                    </div>
                  ) : null}
                  {!savedLoading && !savedLoadError && savedListLoaded && homeQuizzes.length === 0 ? (
                    <p className={`${styles.quizHomeMessage} type-body`}>저장된 퀴즈가 없습니다.</p>
                  ) : null}
                  {!savedLoadError && homeQuizzes.length > 0 ? (
                    <ol className={styles.quizHomeRows}>
                      {homeQuizzes.map((quiz) => {
                        const subjectName = subjects.find((subject) => subject.id === quiz.subjectId)?.name;
                        return (
                          <li
                            className={styles.quizHomeRow}
                            key={quiz.id}
                            ref={homeQuizMenu?.quizId === quiz.id ? homeMenuAnchorRef : undefined}
                          >
                            <button
                              className={styles.quizHomeRowButton}
                              type="button"
                              aria-label={`${quiz.title} 열기`}
                              onClick={() => requestRestore(quiz.id)}
                              disabled={actionQuizId !== null && !detailLoading}
                            >
                              <span className={styles.quizHomeRowTitle}>{quiz.title}</span>
                              <span className={`${styles.quizHomeRowMeta} type-small`}>
                                {activeSubjectId === null && subjectName ? `${subjectName} · ` : ""}{quiz.questionCount ?? 0}문항
                              </span>
                            </button>
                            <QuizTooltip label="Quiz 관리 메뉴">
                              <button
                                className={styles.quizHomeRowMenuButton}
                                type="button"
                                aria-label={`${quiz.title} 관리 메뉴`}
                                aria-haspopup="menu"
                                aria-expanded={homeQuizMenu?.quizId === quiz.id}
                                disabled={actionQuizId !== null}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openHomeQuizMenu(quiz, event.currentTarget);
                                }}
                              ><MoreHorizontal aria-hidden="true" /></button>
                            </QuizTooltip>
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
        <QuizTooltip label="Sidebar 열기">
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
        </QuizTooltip>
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
        closeTooltip="답안 미리보기 닫기"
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
        variant="admin"
        open={subjectDialog !== null}
        compact
        title={subjectDialog?.kind === "rename" ? "과목 이름 변경" : "과목 추가"}
        closeTooltip="과목 대화상자 닫기"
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
        variant="admin"
        open={moveQuiz !== null}
        compact
        title="과목 이동"
        closeTooltip="과목 이동 대화상자 닫기"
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
            placeholder={subjects.find((subject) => subject.id === moveSubjectId && subject.hidden)?.name ?? "선택"}
            disabled={moveBusy}
            onValueChange={(value) => setMoveSubjectId(value ? Number(value) : null)}
            options={[{ value: "", label: "과목 없음" }, ...subjects.filter((subject) => !subject.hidden).map((subject) => ({ value: String(subject.id), label: subject.name }))]}
          />
        </label>
      </DialogFrame>
      <DialogFrame
        variant="admin"
        open={renameQuiz !== null}
        compact
        title="Quiz 이름 변경"
        closeTooltip="이름 변경 대화상자 닫기"
        onClose={renameBusy ? () => undefined : () => setRenameQuiz(null)}
        closeOnBackdrop={!renameBusy}
        closeOnEscape={!renameBusy}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={renameBusy} onClick={() => setRenameQuiz(null)}>취소</Button>
            <Button type="submit" form="quiz-rename-form" busy={renameBusy}>변경</Button>
          </>
        )}
      >
        <form id="quiz-rename-form" className={styles.subjectForm} onSubmit={(event) => {
          event.preventDefault();
          void submitQuizRename();
        }} noValidate>
          <label className={styles.quizTitleField}>
            <span className="type-small">Quiz 이름</span>
            <input className="type-body" aria-label="Quiz 이름" value={quizName} maxLength={200} onChange={(event) => setQuizName(event.currentTarget.value)} />
          </label>
        </form>
      </DialogFrame>
      <DialogFrame
        variant="admin"
        open={editJsonOpen && !errorDialog?.edit}
        compact
        title="Quiz JSON 수정"
        description="저장하면 기존 답안과 설명 요청 Flag가 초기화됩니다. 실패하면 현재 풀이를 유지합니다."
        closeTooltip="JSON 편집 닫기"
        onClose={editJsonBusy ? () => undefined : () => {
          setEditJsonOpen(false);
          setEditJsonDraft("");
        }}
        closeOnBackdrop={!editJsonBusy}
        closeOnEscape={!editJsonBusy}
        footer={(
          <>
            <Button variant="secondary" type="button" disabled={editJsonBusy} onClick={() => {
              setEditJsonOpen(false);
              setEditJsonDraft("");
            }}>취소</Button>
            <Button type="button" busy={editJsonBusy} onClick={() => void saveJsonEdit()}>JSON 수정 저장</Button>
          </>
        )}
      >
        <div className={styles.quizJsonEditor}>
          <textarea
            className={`${styles.textArea} type-body`}
            aria-label="Quiz JSON 편집"
            spellCheck={false}
            value={editJsonDraft}
            disabled={editJsonBusy}
            onChange={(event) => {
              setEditJsonDraft(event.currentTarget.value);
            }}
          />
        </div>
      </DialogFrame>
      <div className={styles.quizErrorDialog}><DialogFrame
        variant="admin"
        open={errorDialog !== null}
        compact
        title={errorDialog?.title ?? ""}
        description={errorDialog?.summary}
        closeTooltip="오류 상세 닫기"
        onClose={() => setErrorDialog(null)}
        footer={<><Button variant="secondary" type="button" onClick={() => void (async () => {
          if (!errorDialog) return;
          try {
            await copyText(errorDialog.entries.map((entry) => [entry.name ? `대상: ${entry.name}` : "", `오류 원인: ${entry.message}`].filter(Boolean).join("\n")).join("\n\n"));
            notify({ type: "success", title: "복사 완료", message: "오류 상세 내용을 복사했습니다." });
          } catch {
            notify({ type: "error", title: "복사 실패", message: "브라우저 권한을 확인하세요." });
          }
        })()}>오류 복사</Button><Button type="button" onClick={() => setErrorDialog(null)}>확인</Button></>}
      >
        <div className={styles.quizErrorDetails}>
          {errorDialog?.entries.map((entry, index) => <div key={index}>
            {entry.name ? <p>대상: {entry.name}</p> : null}
            {entry.message.match(/\((\d+행, \d+열)\)/)?.[1] ? <p>오류 위치: {entry.message.match(/\((\d+행, \d+열)\)/)?.[1]}</p> : null}
            <p>오류 원인: <span className={styles.quizDangerText}>{entry.message}</span></p>
          </div>)}
        </div>
      </DialogFrame></div>
      <ConfirmDialog
        variant="admin"
        open={confirmation !== null}
        closeTooltip="확인 대화상자 닫기"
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
      <div className={styles.quizDeleteDialog}><DialogFrame
        variant="admin"
        open={subjectToDelete !== null}
        closeTooltip="과목 삭제 대화상자 닫기"
        title="과목 삭제"
        description={subjectToDelete ? `‘${subjectToDelete.name}’ 과목을 삭제하시겠습니까?` : ""}
        onClose={() => { if (!subjectBusy) { subjectCountRequest.current += 1; setSubjectToDelete(null); } }}
        closeOnBackdrop={!subjectBusy}
        closeOnEscape={!subjectBusy}
        footer={<><Button variant="secondary" type="button" disabled={subjectBusy} onClick={() => { subjectCountRequest.current += 1; setSubjectToDelete(null); }}>취소</Button><Button className={styles.quizDangerButton} variant="danger" type="button" busy={subjectBusy} disabled={subjectDeleteCount === null} onClick={confirmSubjectDelete}>과목 삭제</Button></>}
      >
        <div className={styles.quizDeleteContent}>
        <p>포함된 퀴즈: {subjectDeleteCount === null ? "확인 중" : `${subjectDeleteCount}개`}</p>
        <p className={deleteSubjectQuizzes ? styles.quizDangerText : undefined}>{deleteSubjectQuizzes ? "포함된 퀴즈도 함께 삭제되며 복구할 수 없습니다." : "포함된 퀴즈는 과목 미지정으로 이동합니다."}</p>
        {deleteSubjectQuizzes && subjectToDelete && savedQuizId !== null && savedSubjectId === subjectToDelete.id && (quizDataDirty || hasEditJsonDraft) ? <p className={styles.quizDangerText}>저장하지 않은 풀이도 함께 삭제됩니다.</p> : null}
        {subjectDeleteError ? <p role="alert">{subjectDeleteError}</p> : null}
        <label className={styles.quizDeleteOption}><input type="checkbox" checked={deleteSubjectQuizzes} disabled={subjectBusy} onChange={(event) => setDeleteSubjectQuizzes(event.currentTarget.checked)} /> 포함된 퀴즈도 함께 삭제</label>
        </div>
      </DialogFrame></div>
      <div className={styles.quizGuardDialog}><DialogFrame
        variant="admin"
        open={pendingNavigation !== null}
        compact
        title="저장하지 않은 변경사항이 있습니다"
        closeTooltip="이동 확인 닫기"
        description={pendingNavigation?.deferDiscard ? "삭제할 퀴즈의 미저장 풀이가 있습니다. 저장 후에도 퀴즈는 삭제됩니다."
          : !guardState.canDiscard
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
                className={guardState.dirty ? styles.quizDangerOutline : styles.quizPrimaryButton}
                type="button"
                disabled={navigationBusy}
                onClick={() => pendingNavigation && discardAndContinueNavigation(pendingNavigation.id)}
              >
                {guardState.dirty ? "저장하지 않고 이동" : "이동"}
              </Button>
            ) : null}
            {guardState.canSave ? (
              <Button className={styles.quizPrimaryButton} type="button" busy={navigationBusy} onClick={() => void saveAndContinueNavigation()}>
                저장 후 이동
              </Button>
            ) : null}
          </>
        )}
      /></div>
      {homeQuizMenu && homeMenuQuiz && typeof document !== "undefined" ? createPortal(
        <div
          className={`${dropdownStyles.popupSurface} ${dropdownStyles.menuPopup}`}
          ref={homeMenuPopoverRef}
          role="menu"
          style={{ top: homeQuizMenu.top, left: homeQuizMenu.left }}
        >
          <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => openRenameDialog(homeMenuQuiz)}>이름 변경</button>
          <button className={dropdownStyles.menuItem} type="button" role="menuitem" onClick={() => openMoveDialog(homeMenuQuiz)}>과목 변경</button>
          <button className={`${dropdownStyles.menuItem} ${dropdownStyles.menuItemDanger}`} type="button" role="menuitem" onClick={() => requestDelete(homeMenuQuiz.id)}>삭제</button>
        </div>,
        document.body,
      ) : null}
    </main>
  );
}
