import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import { api } from '../../lib/api';
import { Exam, ExamSession, StudentQuestionItem, clampExamHeartbeatSeconds } from '../../types/cbt';
import {
  Clock,
  ShieldAlert,
  AlertTriangle,
  CheckCircle,
  HelpCircle,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Send,
  Save,
  Check,
  MousePointerClick,
  Loader2,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { RichContent } from '../common/RichContent';
import {
  incrementStudentSave,
  useStudentActivityCounters,
} from '../../lib/studentActivityCounter';

interface ExamTakingViewProps {
  examId: string;
  initialSession: ExamSession;
  questions: StudentQuestionItem[];
  examMeta: {
    id: string;
    title: string;
    subjectName: string;
    durationMinutes: number;
    antiCheating: any;
    scoringConfig?: Exam['scoringConfig'];
  };
  onFinish: () => void;
  onExit?: () => void;
}

export const ExamTakingView: React.FC<ExamTakingViewProps> = ({
  examId,
  initialSession,
  questions,
  examMeta,
  onFinish,
  onExit,
}) => {
  const { user } = useAuth();
  const { settings } = useSettings();
  const heartbeatSeconds = clampExamHeartbeatSeconds(settings.examHeartbeatSeconds);
  const safeQuestions = Array.isArray(questions) ? questions : [];

  // State
  const [currentIndex, setCurrentIndex] = useState(() => {
    const idx = initialSession?.currentQuestionIndex || 0;
    return safeQuestions.length > 0 ? Math.min(Math.max(0, idx), safeQuestions.length - 1) : 0;
  });
  const [answers, setAnswers] = useState<Record<string, any>>(initialSession?.answers || {});
  const [doubtfulFlags, setDoubtfulFlags] = useState<Record<string, boolean>>(initialSession?.doubtfulFlags || {});
  const [remainingSeconds, setRemainingSeconds] = useState(
    initialSession?.remainingSeconds || (examMeta?.durationMinutes || 60) * 60
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [showSubmitModal, setShowSubmitModal] = useState(false);
  const [autosaveStatus, setAutosaveStatus] = useState<'saved' | 'saving'>('saved');
  const [violationCount, setViolationCount] = useState<number>(
    Number(initialSession?.violationCount) || 0
  );
  const activityCounters = useStudentActivityCounters(user?.id);

  // Anti-cheating warnings
  const [warningModal, setWarningModal] = useState<{
    show: boolean;
    level: 1 | 2 | 3;
    title: string;
    message: string;
  }>({
    show: false,
    level: 1,
    title: '',
    message: '',
  });

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    Boolean(
      typeof document !== 'undefined' &&
        (document.fullscreenElement || (document as any).webkitFullscreenElement)
    )
  );

  // References to avoid stale closures in event listeners
  const remainingSecondsRef = useRef(remainingSeconds);
  const answersRef = useRef(answers);
  const doubtfulFlagsRef = useRef(doubtfulFlags);
  const currentIndexRef = useRef(currentIndex);
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeAdjustedAtRef = useRef<string | undefined>((initialSession as any)?.timeAdjustedAt);

  useEffect(() => {
    remainingSecondsRef.current = remainingSeconds;
  }, [remainingSeconds]);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);
  useEffect(() => {
    doubtfulFlagsRef.current = doubtfulFlags;
  }, [doubtfulFlags]);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    const nextAnswers = initialSession?.answers || {};
    const nextFlags = initialSession?.doubtfulFlags || {};
    answersRef.current = nextAnswers;
    doubtfulFlagsRef.current = nextFlags;
    setAnswers(nextAnswers);
    setDoubtfulFlags(nextFlags);
    setViolationCount(Number(initialSession?.violationCount) || 0);
  }, [initialSession?.id]);

  // Request fullscreen
  const enterFullscreen = () => {
    try {
      const elem: any = document.documentElement;
      if (elem.requestFullscreen) {
        const p = elem.requestFullscreen();
        if (p && typeof p.then === 'function') {
          p.then(() => setIsFullscreen(true)).catch(() => {
            setIsFullscreen(Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement));
          });
          return;
        }
      } else if (elem.webkitRequestFullscreen) {
        elem.webkitRequestFullscreen();
      }
      setIsFullscreen(Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement));
    } catch (e) {
      console.warn('Fullscreen request failed:', e);
    }
  };

  // Trigger violation reporting to backend and display tiered warning
  const handleTriggerViolation = async (type: string, desc: string) => {
    if (!user?.id) return;
    try {
      const res = await api.recordViolation(examId, user.id, type, desc);
      incrementStudentSave(user.id);
      setViolationCount((prev) =>
        typeof res.violationCount === 'number' ? res.violationCount : prev + 1
      );
      const level = res.level || 1;

      let title = 'Peringatan Pelanggaran';
      let message = 'Aktivitas mencurigakan terdeteksi.';

      if (level === 1) {
        title = 'Peringatan 1: Deteksi Perpindahan Jendela';
        message = 'Anda terdeteksi keluar dari layar ujian CBT. Tetap berada di halaman ujian hingga selesai.';
      } else if (level === 2) {
        title = 'Peringatan 2: Aktivitas Dicatat di Server';
        message = 'Pelanggaran kedua dicatat ke dalam log pengawas ujian sekolah. Harap patuhi tata tertib ujian.';
      } else {
        title = 'Peringatan 3: Batas Toleransi Tercapai';
        message = 'Pengawas ujian telah menerima notifikasi insiden mencurigakan pada akun Anda.';
      }

      setWarningModal({
        show: true,
        level,
        title,
        message,
      });
    } catch (err) {
      console.error(err);
    }
  };

  // Anti-cheating event listeners
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        handleTriggerViolation('TAB_SWITCH', 'Siswa berpindah tab browser atau meminimalkan jendela ujian.');
      }
    };

    const checkFullscreen = () =>
      Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);

    setIsFullscreen(checkFullscreen());

    const handleFullscreenChange = () => {
      if (!checkFullscreen()) {
        setIsFullscreen(false);
        handleTriggerViolation('FULLSCREEN_EXIT', 'Siswa keluar dari mode fullscreen.');
      } else {
        setIsFullscreen(true);
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      handleTriggerViolation('RIGHT_CLICK', 'Siswa mencoba membuka menu klik kanan (inspect).');
      return false;
    };

    const handleCopyPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      handleTriggerViolation('CLIPBOARD_ACTION', 'Siswa mencoba menyalin atau menempel teks.');
      return false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Intercept Alt+Tab, Ctrl+C, Ctrl+V, F12
      if (
        (e.ctrlKey && (e.key === 'c' || e.key === 'v' || e.key === 'u' || e.key === 'a')) ||
        e.key === 'F12'
      ) {
        e.preventDefault();
        handleTriggerViolation('KEYBOARD_SHORTCUT', `Percobaan penekanan tombol kombinasi: ${e.key}`);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    window.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('copy', handleCopyPaste);
    window.addEventListener('paste', handleCopyPaste);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      window.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('copy', handleCopyPaste);
      window.removeEventListener('paste', handleCopyPaste);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [examId, user?.id]);

  // Countdown timer & periodic autosave
  useEffect(() => {
    const interval = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          handleFinalSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const flushAutosaveNow = async () => {
    if (saveDebounceRef.current) {
      clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    if (!user?.id) return;
    setAutosaveStatus('saving');
    try {
      const res = await api.autosaveExam(examId, user.id, {
        answers: answersRef.current,
        doubtfulFlags: doubtfulFlagsRef.current,
        currentQuestionIndex: currentIndexRef.current,
        remainingSeconds: remainingSecondsRef.current,
        knownTimeAdjustedAt: timeAdjustedAtRef.current,
      });
      if (
        typeof res?.syncedRemainingSeconds === 'number' &&
        res.timeAdjustedAt &&
        res.timeAdjustedAt !== timeAdjustedAtRef.current
      ) {
        timeAdjustedAtRef.current = res.timeAdjustedAt;
        remainingSecondsRef.current = res.syncedRemainingSeconds;
        setRemainingSeconds(res.syncedRemainingSeconds);
      }
      incrementStudentSave(user.id);
    } catch (err: any) {
      const msg = String(err?.message || '');
      if (msg.includes('sudah diserahkan')) {
        onFinish();
        return;
      }
      if (msg.includes('tidak aktif') && onExit) {
        onExit();
        return;
      }
      console.error('Autosave error:', err);
    } finally {
      setAutosaveStatus('saved');
    }
  };

  const scheduleAutosave = (delayMs: number) => {
    if (!user?.id) return;
    if (saveDebounceRef.current) {
      clearTimeout(saveDebounceRef.current);
    }
    setAutosaveStatus('saving');
    saveDebounceRef.current = setTimeout(() => {
      saveDebounceRef.current = null;
      void flushAutosaveNow();
    }, delayMs);
  };

  // Periodic heartbeat & autosave to server based on school settings
  useEffect(() => {
    const autosaveTimer = setInterval(() => {
      if (!user?.id) return;
      void flushAutosaveNow();
    }, heartbeatSeconds * 1000);

    return () => {
      clearInterval(autosaveTimer);
      if (saveDebounceRef.current) {
        clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
    };
  }, [examId, user?.id, heartbeatSeconds]);

  // Handle immediate state update + debounced backend save
  const handleSelectAnswer = (questionId: string, val: any, debounceMs = 600) => {
    const updated = { ...answersRef.current, [questionId]: val };
    answersRef.current = updated;
    setAnswers(updated);
    scheduleAutosave(debounceMs);
  };

  const handleToggleDoubtful = (questionId: string) => {
    if (!questionId) return;
    const nextValue = !doubtfulFlagsRef.current[questionId];
    const updated = { ...doubtfulFlagsRef.current, [questionId]: nextValue };
    doubtfulFlagsRef.current = updated;
    setDoubtfulFlags(updated);
    scheduleAutosave(600);
  };

  // Final submission
  const handleFinalSubmit = async () => {
    if (!user?.id || isSubmitting) return;
    if (saveDebounceRef.current) {
      clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
    }
    setIsSubmitting(true);
    setSubmitError('');
    try {
      await api.submitExam(examId, user.id, answersRef.current);
      incrementStudentSave(user.id);
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
      });
      setShowSubmitModal(false);
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        } else if ((document as any).webkitFullscreenElement && (document as any).webkitExitFullscreen) {
          (document as any).webkitExitFullscreen();
        }
      } catch {
        // Ignore
      }
      onFinish();
    } catch (err: any) {
      setSubmitError(err?.message || 'Gagal menyerahkan ujian.');
      setShowSubmitModal(true);
      setIsSubmitting(false);
    }
  };

  const currentQ = safeQuestions[currentIndex];
  if (!currentQ) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900 flex items-center justify-center p-4 text-slate-100">
        <div className="bg-slate-800 border border-slate-700 rounded-2xl max-w-md w-full p-6 text-center space-y-4 shadow-xl">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-white">Soal Tidak Tersedia</h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            Soal ujian tidak tersedia atau gagal dimuat. Silakan kembali ke dashboard siswa dan coba lagi.
          </p>
          <button
            type="button"
            onClick={() => (onExit ? onExit() : onFinish())}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold transition-colors"
          >
            Kembali ke Dashboard
          </button>
        </div>
      </div>
    );
  }

  // Format timer
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const hasAnswerValue = (val: any) =>
    val !== undefined && val !== null && val !== '' && !(Array.isArray(val) && val.length === 0);

  const isUrgentTime = remainingSeconds < 300; // < 5 minutes
  const answeredCount = safeQuestions.filter((q) => hasAnswerValue(answers[q.id])).length;
  const doubtfulCount = safeQuestions.filter((q) => !!doubtfulFlags[q.id]).length;
  const unansweredCount = safeQuestions.length - answeredCount;
  const firstDoubtfulIndex = safeQuestions.findIndex((q) => !!doubtfulFlags[q.id]);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900 flex flex-col text-slate-100 select-none">
      {/* Fullscreen Enforcer Banner if student exited */}
      {!isFullscreen && (
        <div className="bg-amber-600 px-4 py-2 flex items-center justify-between text-xs font-semibold text-white animate-pulse">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4" />
            <span>Sistem mendeteksi Anda belum dalam mode Layar Penuh (Fullscreen). Klik tombol untuk mengunci layar:</span>
          </div>
          <button
            onClick={enterFullscreen}
            className="px-3 py-1 bg-white text-slate-900 rounded-md font-bold text-xs hover:bg-slate-100 transition-colors"
          >
            Masuk Fullscreen
          </button>
        </div>
      )}

      {/* CBT Header */}
      <header className="bg-slate-900/95 border-b border-slate-800 px-4 sm:px-6 h-16 flex items-center justify-between shrink-0 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-bold text-sm">
            CBT
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-bold text-white tracking-tight truncate max-w-[200px] sm:max-w-md">
              {examMeta?.title || 'Ujian CBT'}
            </h1>
            <div className="text-xs text-slate-400 flex items-center gap-2">
              <span>{examMeta?.subjectName || 'Mata Pelajaran'}</span>
              <span>·</span>
              <span>{user?.name} ({user?.nis})</span>
            </div>
          </div>
        </div>

        {/* Timer, Violations, Counter Click & Autosave Status */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="hidden xl:flex items-center gap-1.5 text-xs text-slate-400">
            <Save className={`w-3.5 h-3.5 ${autosaveStatus === 'saving' ? 'text-amber-400 animate-spin' : 'text-emerald-400'}`} />
            <span>{autosaveStatus === 'saving' ? 'Menyimpan...' : 'Tersimpan otomatis'}</span>
          </div>

          <div
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-mono text-xs font-bold border tabular-nums ${
              violationCount >= 2
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/50'
                : violationCount === 1
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/50'
                : 'bg-slate-800 text-slate-300 border-slate-700'
            }`}
            title="Jumlah pelanggaran yang sudah tercatat"
          >
            <ShieldAlert
              className={`w-3.5 h-3.5 ${
                violationCount >= 2
                  ? 'text-rose-400'
                  : violationCount === 1
                  ? 'text-amber-400'
                  : 'text-emerald-400'
              }`}
            />
            <span>Pelanggaran: {violationCount}</span>
          </div>

          <div
            className="hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-800/90 border border-slate-700 text-[11px] font-mono text-slate-300 tabular-nums"
            title="Counter Click: jumlah klik, loading, dan save data"
          >
            <span className="flex items-center gap-1">
              <MousePointerClick className="w-3 h-3 text-indigo-400" />
              <span>Klik: {activityCounters.clickCount}</span>
            </span>
            <span className="text-slate-600">|</span>
            <span className="flex items-center gap-1">
              <Loader2 className="w-3 h-3 text-sky-400" />
              <span>Load: {activityCounters.loadingCount}</span>
            </span>
            <span className="text-slate-600">|</span>
            <span className="flex items-center gap-1">
              <Save className="w-3 h-3 text-emerald-400" />
              <span>Save: {activityCounters.saveCount}</span>
            </span>
          </div>

          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl font-mono text-sm sm:text-base font-bold border tabular-nums transition-colors ${
              isUrgentTime
                ? 'bg-rose-500/20 text-rose-300 border-rose-500/50 animate-pulse'
                : 'bg-slate-800 text-white border-slate-700'
            }`}
          >
            <Clock className="w-4 h-4 text-indigo-400" />
            <span>{formatTime(remainingSeconds)}</span>
          </div>
        </div>
      </header>

      {/* Mobile compact bar for Counter Click */}
      <div className="md:hidden bg-slate-900 border-b border-slate-800 px-4 py-1.5 flex items-center justify-between text-[11px] font-mono text-slate-300 tabular-nums shrink-0">
        <span className="text-slate-400">Counter Click</span>
        <div className="flex items-center gap-3">
          <span>Klik: {activityCounters.clickCount}</span>
          <span>Load: {activityCounters.loadingCount}</span>
          <span>Save: {activityCounters.saveCount}</span>
        </div>
      </div>

      {/* Main CBT Workspace: Split Screen Question & Number Map */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left / Center: Question Viewport */}
        <div className="flex-1 flex flex-col justify-between overflow-y-auto bg-slate-900/80 p-4 sm:p-6 lg:p-8">
          <div className="max-w-3xl mx-auto w-full space-y-6">
            {/* Question Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-base text-white font-mono">
                  Soal Nomor {currentIndex + 1}
                </span>
                <span>/ {safeQuestions.length}</span>
                <span>·</span>
                <span className="font-semibold text-indigo-400 font-mono">
                  Level: {currentQ.cognitiveLevel}
                </span>
                {doubtfulFlags[currentQ.id] && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/50 text-amber-300 font-semibold text-[11px]">
                    <HelpCircle className="w-3 h-3" />
                    <span>Ditandai Ragu-ragu</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={!!doubtfulFlags[currentQ.id]}
                  onClick={() => handleToggleDoubtful(currentQ.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                    doubtfulFlags[currentQ.id]
                      ? 'bg-amber-500 border-amber-400 text-slate-950 shadow-xs'
                      : 'bg-slate-800 border-amber-500/50 text-amber-300 hover:bg-slate-700 hover:border-amber-400'
                  }`}
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center border ${
                      doubtfulFlags[currentQ.id]
                        ? 'bg-slate-950 border-slate-950 text-amber-400'
                        : 'bg-slate-900 border-amber-400/70 text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span>Ragu-ragu</span>
                </button>
                <span className="font-mono text-slate-500">{currentQ.points} Poin</span>
              </div>
            </div>

            {/* Question Text with formula & image styling */}
            <div className="bg-slate-800/60 border border-slate-700/70 rounded-2xl p-6 text-sm sm:text-base leading-relaxed text-slate-100 font-sans">
              <RichContent html={currentQ.questionText} dark />
            </div>

            {/* Answer Choices */}
            <div className="space-y-3 pt-2">
              {/* 1. Pilihan Ganda (PG Single) */}
              {currentQ.type === 'pg' && currentQ.options && (
                <div className="space-y-2.5">
                  {currentQ.options.map((opt) => {
                    const isSelected = answers[currentQ.id] === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleSelectAnswer(currentQ.id, opt.id)}
                        className={`w-full p-4 rounded-xl border text-left text-sm transition-all flex items-start gap-3 ${
                          isSelected
                            ? 'bg-indigo-600/30 border-indigo-500 text-white font-medium ring-1 ring-indigo-500'
                            : 'bg-slate-800/70 border-slate-700/70 text-slate-300 hover:bg-slate-800 hover:border-slate-600'
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 transition-colors ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-700 text-slate-300'
                          }`}
                        >
                          {opt.id}
                        </span>
                        <div className="mt-0.5 leading-relaxed min-w-0 flex-1">
                          <RichContent html={opt.text} inline dark />
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* 2. Pilihan Ganda Kompleks (PG Kompleks Multi) */}
              {currentQ.type === 'pg_kompleks' && currentQ.options && (() => {
                const pgKompleksMode =
                  examMeta?.scoringConfig?.pgKompleksMode === 'exact' ? 'exact' : 'partial';
                const maxSelectable =
                  pgKompleksMode === 'partial' &&
                  typeof currentQ.maxSelectable === 'number' &&
                  currentQ.maxSelectable > 0
                    ? currentQ.maxSelectable
                    : undefined;
                const currentArr: string[] = Array.isArray(answers[currentQ.id])
                  ? answers[currentQ.id]
                  : [];
                const isLimitReached = maxSelectable !== undefined && currentArr.length >= maxSelectable;

                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
                      <span className="text-indigo-400">
                        {maxSelectable !== undefined
                          ? `*Pilihan Ganda Kompleks (Kredit Parsial): Pilih maksimal ${maxSelectable} jawaban yang benar.`
                          : '*Pilihan Ganda Kompleks (Benar Mutlak): Pilih semua jawaban yang benar secara tepat.'}
                      </span>
                      {maxSelectable !== undefined && (
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${
                            isLimitReached
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : 'bg-slate-800 text-slate-300 border border-slate-700'
                          }`}
                        >
                          {currentArr.length} / {maxSelectable} dipilih
                        </span>
                      )}
                    </div>
                    {currentQ.options.map((opt) => {
                      const isSelected = currentArr.includes(opt.id);
                      const isDisabledOption = !isSelected && isLimitReached;

                      const toggle = () => {
                        if (isSelected) {
                          handleSelectAnswer(
                            currentQ.id,
                            currentArr.filter((x: string) => x !== opt.id)
                          );
                        } else {
                          if (isLimitReached) return;
                          handleSelectAnswer(currentQ.id, [...currentArr, opt.id]);
                        }
                      };

                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={toggle}
                          disabled={isDisabledOption}
                          className={`w-full p-4 rounded-xl border text-left text-sm transition-all flex items-start gap-3 ${
                            isSelected
                              ? 'bg-indigo-600/30 border-indigo-500 text-white font-medium ring-1 ring-indigo-500'
                              : isDisabledOption
                              ? 'bg-slate-800/40 border-slate-800 text-slate-500 opacity-55 cursor-not-allowed'
                              : 'bg-slate-800/70 border-slate-700/70 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          <div
                            className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 border ${
                              isSelected
                                ? 'bg-indigo-600 border-indigo-500 text-white'
                                : 'border-slate-600 bg-slate-700'
                            }`}
                          >
                            {isSelected && <Check className="w-4 h-4" />}
                          </div>
                          <span className="font-bold text-xs text-slate-400 shrink-0 mt-0.5">{opt.id}.</span>
                          <div className="leading-relaxed min-w-0 flex-1">
                            <RichContent html={opt.text} inline dark />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {/* 3. Benar-Salah (True/False) */}
              {currentQ.type === 'benar_salah' && (
                <div className="grid grid-cols-2 gap-4 pt-2">
                  <button
                    type="button"
                    onClick={() => handleSelectAnswer(currentQ.id, 'true')}
                    className={`py-4 px-6 rounded-xl border text-center font-bold text-sm transition-all ${
                      answers[currentQ.id] === 'true'
                        ? 'bg-emerald-600/30 border-emerald-500 text-emerald-200 ring-1 ring-emerald-500'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-750'
                    }`}
                  >
                    BENAR
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAnswer(currentQ.id, 'false')}
                    className={`py-4 px-6 rounded-xl border text-center font-bold text-sm transition-all ${
                      answers[currentQ.id] === 'false'
                        ? 'bg-rose-600/30 border-rose-500 text-rose-200 ring-1 ring-rose-500'
                        : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-750'
                    }`}
                  >
                    SALAH
                  </button>
                </div>
              )}

              {/* 4. Esai / Uraian */}
              {currentQ.type === 'esai' && (
                <div className="space-y-2">
                  <label className="block text-xs text-slate-400">Tuliskan jawaban uraian Anda:</label>
                  <textarea
                    value={answers[currentQ.id] || ''}
                    onChange={(e) => handleSelectAnswer(currentQ.id, e.target.value, 1800)}
                    onBlur={() => {
                      void flushAutosaveNow();
                    }}
                    rows={6}
                    placeholder="Ketikkan argumen dan perhitungan Anda di sini..."
                    className="w-full p-4 bg-slate-800 border border-slate-700 rounded-xl text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Bottom Action Strip */}
          <div className="max-w-3xl mx-auto w-full pt-6 mt-6 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
              disabled={currentIndex === 0}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Sebelumnya</span>
            </button>

            {/* Tombol Ceklist Penanda Ragu-ragu */}
            <button
              type="button"
              role="checkbox"
              aria-checked={!!doubtfulFlags[currentQ.id]}
              onClick={() => handleToggleDoubtful(currentQ.id)}
              className={`flex items-center gap-2.5 cursor-pointer px-4 py-2.5 rounded-xl border text-xs font-bold transition-all select-none ${
                doubtfulFlags[currentQ.id]
                  ? 'bg-amber-500 border-amber-400 text-slate-950 ring-2 ring-amber-400/50 shadow-sm'
                  : 'bg-slate-800/90 border-amber-500/50 text-amber-300 hover:bg-slate-800 hover:border-amber-400'
              }`}
            >
              <span
                className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                  doubtfulFlags[currentQ.id]
                    ? 'bg-slate-950 border-slate-950 text-amber-400'
                    : 'bg-slate-900 border-amber-500/70 text-transparent'
                }`}
              >
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
              <span>{doubtfulFlags[currentQ.id] ? 'Ditandai Ragu-ragu' : 'Ragu-ragu'}</span>
            </button>

            {currentIndex < safeQuestions.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrentIndex((idx) => idx + 1)}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors"
              >
                <span>Berikutnya</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSubmitError('');
                  setShowSubmitModal(true);
                }}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors shadow-lg shadow-emerald-900/40"
              >
                <Send className="w-4 h-4" />
                <span>Kumpulkan Ujian</span>
              </button>
            )}
          </div>

          {/* Mobile / Tablet Quick Question Grid */}
          <div className="lg:hidden max-w-3xl mx-auto w-full mt-5 pt-4 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
              <span>Navigasi Soal</span>
              <span>
                {answeredCount}/{safeQuestions.length} Dijawab · {doubtfulCount} Ragu-ragu
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {safeQuestions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const isAnswered = hasAnswerValue(answers[q.id]);
                const isDoubt = !!doubtfulFlags[q.id];

                let btnClass = 'bg-slate-800 text-slate-400 border-slate-700';
                if (isDoubt) {
                  btnClass = 'bg-amber-500 text-slate-950 border-amber-400 font-bold';
                } else if (isAnswered) {
                  btnClass = 'bg-emerald-600 text-white border-emerald-500 font-bold';
                }
                if (isCurrent) {
                  btnClass += ' ring-2 ring-indigo-400 ring-offset-1 ring-offset-slate-900';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    className={`relative w-8 h-8 rounded-lg border flex items-center justify-center font-mono text-[11px] transition-all ${btnClass}`}
                  >
                    {idx + 1}
                    {isDoubt && isAnswered && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-500 border border-slate-900" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Sidebar: Number Grid Map */}
        <aside className="hidden lg:flex flex-col w-72 bg-slate-900 border-l border-slate-800 p-5 shrink-0 justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 text-xs">
              <span className="font-bold text-white uppercase tracking-wider">Navigasi Soal</span>
              <span className="text-slate-400 font-mono">{answeredCount} / {safeQuestions.length} Dijawab</span>
            </div>

            {/* Question Grid */}
            <div className="grid grid-cols-5 gap-2 mt-4">
              {safeQuestions.map((q, idx) => {
                const isCurrent = idx === currentIndex;
                const isAnswered = hasAnswerValue(answers[q.id]);
                const isDoubt = !!doubtfulFlags[q.id];

                let btnClass = 'bg-slate-800 text-slate-400 border-slate-700'; // unanswered default

                if (isDoubt) {
                  btnClass = 'bg-amber-500 text-slate-950 border-amber-400 font-bold';
                } else if (isAnswered) {
                  btnClass = 'bg-emerald-600 text-white border-emerald-500 font-bold';
                }

                if (isCurrent) {
                  btnClass += ' ring-2 ring-indigo-400 ring-offset-2 ring-offset-slate-900 scale-105';
                }

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    className={`relative h-11 rounded-lg border flex items-center justify-center font-mono text-xs transition-all ${btnClass}`}
                  >
                    {idx + 1}
                    {isDoubt && isAnswered && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-500 border border-slate-900" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="mt-6 pt-4 border-t border-slate-800 space-y-2 text-xs text-slate-400">
              <div className="flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded bg-emerald-600" />
                <span>Sudah Dijawab ({answeredCount})</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded bg-amber-500" />
                  <span>Ragu-ragu ({doubtfulCount})</span>
                </div>
                {firstDoubtfulIndex >= 0 && (
                  <button
                    type="button"
                    onClick={() => setCurrentIndex(firstDoubtfulIndex)}
                    className="text-[11px] font-semibold text-amber-400 hover:text-amber-300 underline"
                  >
                    Lihat No. {firstDoubtfulIndex + 1}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded bg-slate-800 border border-slate-700" />
                <span>Belum Dijawab ({unansweredCount})</span>
              </div>
            </div>

            {/* Session Violation & Counter Click Summary */}
            <div className="mt-4 pt-4 border-t border-slate-800 space-y-2 text-xs">
              <div className="font-bold text-slate-300 uppercase tracking-wider text-[11px]">
                Integritas &amp; Counter Click
              </div>
              <div className="bg-slate-800/70 border border-slate-700/80 rounded-xl p-3 space-y-1.5 font-mono tabular-nums text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-sans">Pelanggaran Tercatat</span>
                  <span
                    className={`font-bold ${
                      violationCount >= 2
                        ? 'text-rose-400'
                        : violationCount === 1
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {violationCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-sans">Jumlah Klik</span>
                  <span className="font-bold text-indigo-300">{activityCounters.clickCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-sans">Loading Data</span>
                  <span className="font-bold text-sky-300">{activityCounters.loadingCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 font-sans">Save Data</span>
                  <span className="font-bold text-emerald-300">{activityCounters.saveCount}</span>
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={() => {
              setSubmitError('');
              setShowSubmitModal(true);
            }}
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md transition-colors flex items-center justify-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>Kumpulkan Ujian Sekarang</span>
          </button>
        </aside>
      </div>

      {/* Confirmation Modal Before Final Submission */}
      {showSubmitModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-850 rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-700 bg-slate-900 text-slate-100">
            <h3 className="text-base font-bold text-white mb-2">Konfirmasi Pengumpulan Ujian</h3>
            <p className="text-xs text-slate-400 leading-relaxed mb-4">
              Apakah Anda yakin ingin menyelesaikan ujian? Setelah diserahkan, Anda tidak dapat mengubah jawaban lagi.
            </p>

            {submitError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-500/20 border border-rose-500/40 text-xs text-rose-200">
                {submitError}
              </div>
            )}

            <div className="bg-slate-800/80 border border-slate-700/80 p-4 rounded-xl space-y-2 text-xs mb-4">
              <div className="flex justify-between">
                <span className="text-slate-400">Soal Terjawab:</span>
                <span className="font-bold font-mono text-emerald-400">{answeredCount} butir</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Soal Masih Ragu-ragu:</span>
                <span className="font-bold font-mono text-amber-400">{doubtfulCount} butir</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Soal Belum Terjawab:</span>
                <span className="font-bold font-mono text-rose-400">{unansweredCount} butir</span>
              </div>
            </div>

            {firstDoubtfulIndex >= 0 && (
              <div className="mb-4 p-3 rounded-xl bg-amber-500/15 border border-amber-500/40 text-xs text-amber-200 flex items-center justify-between gap-2">
                <span>Masih ada {doubtfulCount} soal ditandai ragu-ragu.</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowSubmitModal(false);
                    setCurrentIndex(firstDoubtfulIndex);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] shrink-0 transition-colors"
                >
                  Cek No. {firstDoubtfulIndex + 1}
                </button>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubmitModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Lanjutkan Mengerjakan
              </button>
              <button
                type="button"
                onClick={handleFinalSubmit}
                disabled={isSubmitting}
                className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg shadow-md transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Memproses Nilai...' : 'Ya, Kumpulkan Jawaban'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tiered Anti-Cheating Warning Modal */}
      {warningModal.show && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/60 rounded-2xl max-w-md w-full p-6 shadow-2xl text-slate-100 text-center animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 mx-auto flex items-center justify-center mb-3">
              <ShieldAlert className="w-6 h-6" />
            </div>

            <h3 className="text-base font-bold text-amber-300 mb-1">
              {warningModal.title}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed mb-6">
              {warningModal.message}
            </p>

            <button
              onClick={() => {
                setWarningModal((prev) => ({ ...prev, show: false }));
                enterFullscreen();
              }}
              className="w-full py-2.5 px-4 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-bold transition-colors"
            >
              Saya Mengerti, Kembali ke Ujian
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
