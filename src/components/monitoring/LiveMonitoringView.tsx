import React, { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { MonitoringPayload, MonitoringStudent, Exam, clampMonitoringRefreshSeconds } from '../../types/cbt';
import { useAuth } from '../../context/AuthContext';
import { useSettings } from '../../context/SettingsContext';
import {
  Activity,
  AlertTriangle,
  Award,
  Clock,
  CheckCircle,
  XCircle,
  RefreshCw,
  Search,
  Filter,
  KeyRound,
  ShieldAlert,
  MoreVertical,
  Plus,
  Minus,
  PlusCircle,
  RotateCcw,
  StopCircle,
  User,
  X,
} from 'lucide-react';

interface LiveMonitoringViewProps {
  selectedExamId?: string;
  onOpenTokenModal: (exam: Exam) => void;
}

export const LiveMonitoringView: React.FC<LiveMonitoringViewProps> = ({
  selectedExamId,
  onOpenTokenModal,
}) => {
  const { user } = useAuth();
  const { settings } = useSettings();
  const refreshSeconds = clampMonitoringRefreshSeconds(settings.monitoringRefreshSeconds);
  const isAdmin = user?.role === 'admin';
  const [exams, setExams] = useState<Exam[]>([]);
  const [currentExamId, setCurrentExamId] = useState<string>(selectedExamId || '');
  const [monitoringData, setMonitoringData] = useState<MonitoringPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<MonitoringStudent | null>(null);
  const [isManaging, setIsManaging] = useState(false);
  const [isTogglingLiveScore, setIsTogglingLiveScore] = useState(false);
  const [customMinutesInput, setCustomMinutesInput] = useState<string>('');
  const [confirmActionModal, setConfirmActionModal] = useState<{
    type: 'FORCE_SUBMIT' | 'RESET_SESSION';
    student: MonitoringStudent;
  } | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const selectedStudentIdRef = useRef<string | null>(null);

  useEffect(() => {
    selectedStudentIdRef.current = selectedStudent?.studentId || null;
  }, [selectedStudent]);

  useEffect(() => {
    if (selectedStudent) {
      setCustomMinutesInput(String(Math.max(0, Math.ceil((selectedStudent.remainingSeconds || 0) / 60))));
    } else {
      setCustomMinutesInput('');
      setConfirmActionModal(null);
    }
  }, [selectedStudent?.studentId]);

  useEffect(() => {
    loadExamsList();
  }, []);

  useEffect(() => {
    if (selectedExamId) {
      setCurrentExamId(selectedExamId);
    }
  }, [selectedExamId]);

  useEffect(() => {
    if (!currentExamId) return;
    fetchMonitoring();

    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchMonitoring();
    }, refreshSeconds * 1000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchMonitoring();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [currentExamId, refreshSeconds]);

  const loadExamsList = async () => {
    try {
      const res = await api.getExams();
      setExams(res.exams || []);
      if (!currentExamId && res.exams.length > 0) {
        setCurrentExamId(res.exams[0].id);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchMonitoring = async () => {
    if (!currentExamId) return;
    try {
      const data = await api.getMonitoringData(currentExamId);
      setMonitoringData(data);
      if (selectedStudentIdRef.current) {
        // Sync open student modal
        const updated = data.students.find((s) => s.studentId === selectedStudentIdRef.current);
        if (updated) setSelectedStudent(updated);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleLiveScore = async () => {
    if (!isAdmin || !currentExamId || isTogglingLiveScore) return;
    const currentVal = Boolean(monitoringData?.exam?.showLiveScore);
    const nextVal = !currentVal;
    setIsTogglingLiveScore(true);

    // Optimistic update for responsive Admin UI
    setMonitoringData((prev) =>
      prev
        ? {
            ...prev,
            exam: { ...prev.exam, showLiveScore: nextVal },
          }
        : prev
    );

    try {
      await api.toggleLiveScore(currentExamId, nextVal);
      await fetchMonitoring();
    } catch (err: any) {
      // Revert on failure
      setMonitoringData((prev) =>
        prev
          ? {
              ...prev,
              exam: { ...prev.exam, showLiveScore: currentVal },
            }
          : prev
      );
      alert(err.message || 'Gagal mengubah tampilan nilai real-time.');
    } finally {
      setIsTogglingLiveScore(false);
    }
  };

  const showNotice = (type: 'success' | 'error', text: string) => {
    setActionNotice({ type, text });
    setTimeout(() => {
      setActionNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handleAdjustTime = async (
    studentId: string,
    action: 'ADD_TIME' | 'SUBTRACT_TIME' | 'SET_TIME',
    minutes: number
  ) => {
    if (!currentExamId) return;
    if (!Number.isFinite(minutes) || minutes < 0) {
      showNotice('error', 'Masukkan nilai menit yang valid (minimal 0).');
      return;
    }
    setIsManaging(true);
    try {
      const res = await api.manageStudentSession(currentExamId, studentId, action, minutes);
      if (typeof res?.remainingSeconds === 'number') {
        const nextSecs = res.remainingSeconds;
        setSelectedStudent((prev) => (prev ? { ...prev, remainingSeconds: nextSecs } : prev));
        setCustomMinutesInput(String(Math.max(0, Math.ceil(nextSecs / 60))));
      }
      await fetchMonitoring();
      showNotice('success', res.message || 'Sisa waktu ujian berhasil diperbarui.');
    } catch (err: any) {
      showNotice('error', err.message || 'Gagal mengatur sisa waktu ujian.');
    } finally {
      setIsManaging(false);
    }
  };

  const handleExecuteConfirmedAction = async () => {
    if (!currentExamId || !confirmActionModal) return;
    const { type, student } = confirmActionModal;
    setIsManaging(true);
    try {
      const res = await api.manageStudentSession(currentExamId, student.studentId, type);
      setConfirmActionModal(null);
      setSelectedStudent(null);
      await fetchMonitoring();
      showNotice(
        'success',
        res.message ||
          (type === 'FORCE_SUBMIT'
            ? 'Ujian siswa berhasil diakhiri paksa.'
            : 'Sesi siswa berhasil direset.')
      );
    } catch (err: any) {
      setConfirmActionModal(null);
      showNotice('error', err.message || 'Gagal menjalankan tindakan pengawas.');
    } finally {
      setIsManaging(false);
    }
  };

  const formatSeconds = (secs: number) => {
    if (secs <= 0) return '00:00';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${s}s`;
  };

  const studentsList = monitoringData?.students || [];
  const filteredStudents = studentsList.filter((s) => {
    if (statusFilter && s.status !== statusFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!s.name.toLowerCase().includes(q) && !s.nis.toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  const activeExam = exams.find((e) => e.id === currentExamId);
  const showLiveScore = Boolean(monitoringData?.exam?.showLiveScore);
  const kktpScore = monitoringData?.exam?.kktpScore ?? 75;

  return (
    <div className="space-y-6">
      {/* Top Header & Exam Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Live Monitoring Pengawas Ujian
          </h2>
          <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
            <span>Pembaruan Berkala (Setiap {refreshSeconds} Detik)</span>
            <span>·</span>
            <span>Deteksi Pelanggaran & Telemetri Sesi</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Exam Selector Dropdown */}
          <select
            value={currentExamId}
            onChange={(e) => setCurrentExamId(e.target.value)}
            className="px-3 py-2 text-xs font-semibold border border-slate-200 rounded-lg bg-white shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>

          {isAdmin && currentExamId && (
            <button
              type="button"
              role="switch"
              aria-checked={showLiveScore}
              disabled={isTogglingLiveScore}
              onClick={handleToggleLiveScore}
              className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border shadow-xs transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                showLiveScore
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
              title="Aktifkan agar nilai murid secara real-time dapat dilihat oleh Guru dan Admin"
            >
              <Award className={`w-3.5 h-3.5 ${showLiveScore ? 'text-emerald-600' : 'text-slate-400'}`} />
              <span>Tampilkan Nilai</span>
              <span
                className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                  showLiveScore ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform shadow-xs ${
                    showLiveScore ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>
          )}

          {activeExam && (
            <button
              onClick={() => onOpenTokenModal(activeExam)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg shadow-xs transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Token: <strong className="font-mono">{monitoringData?.exam.token || '...'}</strong></span>
            </button>
          )}

          <button
            onClick={fetchMonitoring}
            className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200 bg-white"
            title="Segarkan data"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Action Notification Banner */}
      {actionNotice && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between ${
            actionNotice.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionNotice.text}</span>
          <button
            type="button"
            onClick={() => setActionNotice(null)}
            className="p-0.5 rounded hover:bg-black/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary KPI Strip */}
      {monitoringData && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Total Peserta</span>
            <span className="text-xl font-bold font-mono text-slate-900 tabular-nums">
              {monitoringData.summary.totalStudents}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Sedang Mengerjakan</span>
            <span className="text-xl font-bold font-mono text-indigo-600 tabular-nums">
              {monitoringData.summary.inProgress}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Selesai Submit</span>
            <span className="text-xl font-bold font-mono text-emerald-600 tabular-nums">
              {monitoringData.summary.completed}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Belum Mulai</span>
            <span className="text-xl font-bold font-mono text-slate-400 tabular-nums">
              {monitoringData.summary.notStarted}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Terputus Jaringan</span>
            <span className="text-xl font-bold font-mono text-amber-600 tabular-nums">
              {monitoringData.summary.disconnected}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
            <span className="text-[11px] font-medium text-slate-500 block">Terindikasi Pelanggaran</span>
            <span className="text-xl font-bold font-mono text-rose-600 tabular-nums">
              {monitoringData.summary.suspicious}
            </span>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama atau NIS siswa..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto py-2 px-3 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="">Semua Status Peserta</option>
            <option value="in_progress">Sedang Mengerjakan</option>
            <option value="completed">Selesai</option>
            <option value="not_started">Belum Mulai</option>
            <option value="disconnected">Terputus</option>
            <option value="suspicious">Terindikasi Mencurigakan</option>
          </select>
        </div>
      </div>

      {/* Real-time Student Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
              <tr>
                <th className="py-3 px-4">Nama Siswa & NIS</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4">Status Sesi</th>
                <th className="py-3 px-4">Progres Pengerjaan</th>
                {showLiveScore && <th className="py-3 px-4">Nilai Real-Time</th>}
                <th className="py-3 px-4">Sisa Waktu</th>
                <th className="py-3 px-4">Pelanggaran</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={showLiveScore ? 8 : 7} className="text-center py-10 text-slate-400">
                    Menghubungkan ke telemetri peserta...
                  </td>
                </tr>
              ) : filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={showLiveScore ? 8 : 7} className="text-center py-10 text-slate-400">
                    Tidak ada siswa yang sesuai filter.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((s) => {
                  let badge = (
                    <span className="text-slate-500 font-medium">Belum Masuk</span>
                  );
                  if (s.status === 'completed') {
                    badge = (
                      <span className="text-emerald-700 font-semibold flex items-center gap-1">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Selesai</span>
                      </span>
                    );
                  } else if (s.status === 'in_progress') {
                    badge = (
                      <span className="text-indigo-700 font-semibold flex items-center gap-1">
                        <Activity className="w-3.5 h-3.5 text-indigo-600 animate-pulse" />
                        <span>Mengerjakan (Soal #{s.currentQuestionIndex + 1})</span>
                      </span>
                    );
                  } else if (s.status === 'disconnected') {
                    badge = (
                      <span className="text-amber-700 font-semibold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                        <span>Koneksi Terputus</span>
                      </span>
                    );
                  } else if (s.status === 'suspicious') {
                    badge = (
                      <span className="text-rose-700 font-bold flex items-center gap-1">
                        <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                        <span>Peringatan Anti-Curang</span>
                      </span>
                    );
                  }

                  return (
                    <tr
                      key={s.studentId}
                      className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                      onClick={() => setSelectedStudent(s)}
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{s.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">NIS: {s.nis}</div>
                      </td>

                      <td className="py-3 px-4 text-slate-700">{s.className}</td>

                      <td className="py-3 px-4">{badge}</td>

                      <td className="py-3 px-4">
                        <div className="w-44">
                          <div className="flex justify-between text-[11px] mb-1 font-mono">
                            <span className="text-slate-600">
                              {s.answeredCount} / {s.totalQuestions} Soal
                            </span>
                            <span className="font-bold text-slate-900">{s.progressPercent}%</span>
                          </div>
                          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 transition-all"
                              style={{ width: `${s.progressPercent}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {showLiveScore && (
                        <td className="py-3 px-4">
                          {(() => {
                            const scoreVal = s.hasFinished
                              ? (s.finalScore ?? s.liveScore ?? null)
                              : (s.liveScore ?? null);
                            if (s.status === 'not_started' || scoreVal === null) {
                              return <span className="font-mono text-slate-400">-</span>;
                            }
                            const isAboveKktp = scoreVal >= kktpScore;
                            return (
                              <div className="flex flex-col">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`font-mono font-bold text-sm tabular-nums ${
                                      isAboveKktp
                                        ? 'text-emerald-700'
                                        : s.hasFinished
                                        ? 'text-rose-700'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    {scoreVal}
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      s.hasFinished
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-indigo-50 text-indigo-700'
                                    }`}
                                  >
                                    {s.hasFinished ? 'Final' : 'Live'}
                                  </span>
                                </div>
                                <span className="text-[10px] text-slate-500 font-mono">
                                  {s.liveCorrectCount ?? 0} Benar
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                      )}

                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                        {s.hasFinished ? '-' : formatSeconds(s.remainingSeconds)}
                      </td>

                      <td className="py-3 px-4">
                        {s.violationCount > 0 ? (
                          <span className="font-mono font-bold text-rose-600">
                            {s.violationCount} Kali
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStudent(s);
                          }}
                          className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded transition-colors"
                        >
                          Detail Sesi
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Student Session Detail Modal */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-bold">
                  {selectedStudent.name.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{selectedStudent.name}</h3>
                  <div className="text-xs text-slate-500 font-mono">
                    NIS: {selectedStudent.nis} · {selectedStudent.className}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setSelectedStudent(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {/* Telemetry overview */}
              <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block">Status Sekarang:</span>
                  <strong className="text-slate-900 capitalize">{selectedStudent.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Sisa Waktu:</span>
                  <strong className="text-slate-900 font-mono">
                    {formatSeconds(selectedStudent.remainingSeconds)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Soal Sedang Dibuka:</span>
                  <strong className="text-slate-900">
                    Nomor {selectedStudent.currentQuestionIndex + 1}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Progres Terjawab:</span>
                  <strong className="text-slate-900">
                    {selectedStudent.answeredCount} dari {selectedStudent.totalQuestions} Butir ({selectedStudent.progressPercent}%)
                  </strong>
                </div>
                {showLiveScore && (
                  <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between">
                    <span className="text-slate-500">
                      {selectedStudent.hasFinished ? 'Nilai Akhir Siswa:' : 'Nilai Real-Time Saat Ini:'}
                    </span>
                    <strong className="font-mono text-sm text-indigo-700">
                      {selectedStudent.status === 'not_started'
                        ? '-'
                        : `${
                            selectedStudent.hasFinished
                              ? selectedStudent.finalScore ?? selectedStudent.liveScore ?? 0
                              : selectedStudent.liveScore ?? 0
                          } (${selectedStudent.liveCorrectCount ?? 0} Benar)`}
                    </strong>
                  </div>
                )}
              </div>

              {/* Anti-cheating incidents list */}
              <div>
                <h4 className="font-bold text-slate-900 mb-2 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 text-rose-600" />
                  <span>Riwayat Kejadian & Peringatan ({selectedStudent.violationCount})</span>
                </h4>
                {selectedStudent.violations && selectedStudent.violations.length > 0 ? (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto p-2 bg-slate-50 rounded-lg border border-slate-200">
                    {selectedStudent.violations.map((v, i) => (
                      <div key={i} className="p-2 bg-white rounded border border-slate-200 text-[11px]">
                        <div className="flex items-center justify-between text-rose-600 font-semibold">
                          <span>{v.type} (Level {v.level})</span>
                          <span className="font-mono text-slate-400">
                            {new Date(v.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="text-slate-600 mt-0.5">{v.description}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3 bg-emerald-50 text-emerald-800 rounded-lg text-xs">
                    Tidak ada aktivitas mencurigakan yang terdeteksi pada sesi siswa ini.
                  </div>
                )}
              </div>

              {/* Proctor emergency actions */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">Intervensi Pengawas:</span>
                  {selectedStudent.hasFinished && (
                    <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      Ujian Selesai — Reset Sesi tetap tersedia untuk mengulang
                    </span>
                  )}
                </div>

                {/* Single compact row: -5m, +5m, minutes input, Terapkan, then icon-only Force Finish & Reset Session */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                  <span className="text-[11px] font-semibold text-slate-600 block">
                    Atur Sisa Waktu (Menit) & Tindakan Sesi:
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAdjustTime(selectedStudent.studentId, 'SUBTRACT_TIME', 5)}
                      disabled={
                        isManaging ||
                        selectedStudent.hasFinished ||
                        selectedStudent.status === 'not_started'
                      }
                      title="Kurangi 5 Menit"
                      aria-label="Kurangi 5 Menit"
                      className="inline-flex items-center gap-0.5 px-2 py-2 bg-white hover:bg-rose-50 text-rose-700 rounded-lg font-bold text-xs border border-slate-300 hover:border-rose-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <Minus className="w-3.5 h-3.5" />
                      <span>5m</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleAdjustTime(selectedStudent.studentId, 'ADD_TIME', 5)}
                      disabled={
                        isManaging ||
                        selectedStudent.hasFinished ||
                        selectedStudent.status === 'not_started'
                      }
                      title="Tambah 5 Menit"
                      aria-label="Tambah 5 Menit"
                      className="inline-flex items-center gap-0.5 px-2 py-2 bg-white hover:bg-indigo-50 text-indigo-700 rounded-lg font-bold text-xs border border-slate-300 hover:border-indigo-300 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>5m</span>
                    </button>

                    <div className="relative flex-1 min-w-[78px]">
                      <input
                        type="number"
                        min={0}
                        max={600}
                        value={customMinutesInput}
                        onChange={(e) => setCustomMinutesInput(e.target.value)}
                        disabled={
                          isManaging ||
                          selectedStudent.hasFinished ||
                          selectedStudent.status === 'not_started'
                        }
                        placeholder="Menit"
                        className="w-full px-2.5 py-2 pr-9 bg-white border border-slate-300 rounded-lg text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 disabled:text-slate-400"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400 pointer-events-none">
                        mnt
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        handleAdjustTime(
                          selectedStudent.studentId,
                          'SET_TIME',
                          Number(customMinutesInput)
                        )
                      }
                      disabled={
                        isManaging ||
                        selectedStudent.hasFinished ||
                        selectedStudent.status === 'not_started' ||
                        customMinutesInput.trim() === ''
                      }
                      className="px-2.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      Terapkan
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmActionModal({
                          type: 'FORCE_SUBMIT',
                          student: selectedStudent,
                        })
                      }
                      disabled={
                        isManaging ||
                        selectedStudent.hasFinished ||
                        selectedStudent.status === 'not_started'
                      }
                      title="Paksa Akhiri Ujian"
                      aria-label="Paksa Akhiri Ujian"
                      className="p-2 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg border border-amber-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <StopCircle className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmActionModal({
                          type: 'RESET_SESSION',
                          student: selectedStudent,
                        })
                      }
                      disabled={isManaging || selectedStudent.status === 'not_started'}
                      title="Reset Sesi (Ulang Ujian)"
                      aria-label="Reset Sesi"
                      className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg border border-rose-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Force Finish / Reset Session */}
      {confirmActionModal && (
        <div className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start gap-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                  confirmActionModal.type === 'FORCE_SUBMIT'
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-rose-100 text-rose-700'
                }`}
              >
                {confirmActionModal.type === 'FORCE_SUBMIT' ? (
                  <StopCircle className="w-5 h-5" />
                ) : (
                  <RotateCcw className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900">
                  {confirmActionModal.type === 'FORCE_SUBMIT'
                    ? 'Konfirmasi Paksa Akhiri Ujian'
                    : 'Konfirmasi Reset Sesi Ujian'}
                </h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmActionModal.type === 'FORCE_SUBMIT' ? (
                    <>
                      Apakah Anda yakin ingin memaksa mengakhiri ujian untuk{' '}
                      <strong>{confirmActionModal.student.name}</strong>? Seluruh jawaban yang sudah
                      tersimpan akan langsung dinilai dan sesi ujian ditutup.
                    </>
                  ) : (
                    <>
                      Apakah Anda yakin ingin mereset sesi ujian untuk{' '}
                      <strong>{confirmActionModal.student.name}</strong>? Data sesi, jawaban, dan
                      nilai pada ujian ini akan dihapus agar siswa dapat mengulang ujian dari awal.
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isManaging}
                onClick={() => setConfirmActionModal(null)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={isManaging}
                onClick={handleExecuteConfirmedAction}
                className={`px-4 py-2 rounded-lg text-xs font-bold text-white transition-colors disabled:opacity-50 ${
                  confirmActionModal.type === 'FORCE_SUBMIT'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isManaging
                  ? 'Memproses...'
                  : confirmActionModal.type === 'FORCE_SUBMIT'
                  ? 'Ya, Paksa Akhiri Ujian'
                  : 'Ya, Reset Sesi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
