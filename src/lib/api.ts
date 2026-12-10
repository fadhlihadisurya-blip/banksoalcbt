import {
  User,
  ClassGroup,
  AcademicYear,
  Subject,
  Chapter,
  Subchapter,
  Competency,
  Question,
  Exam,
  StudentExamInfo,
  ExamSession,
  StudentQuestionItem,
  MonitoringPayload,
  ExamResultItem,
  StudentResultsPayload,
  AIIndividualAnalytics,
  AIClassicalAnalytics,
  SchoolSettings,
  RemedialOverviewPayload,
  RemedialMode,
  RemedialAssignment,
} from '../types/cbt';
import { clientStore } from './clientStore';

const API_BASE = '/api';

async function request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  try {
    const res = await fetch(`${API_BASE}${endpoint}`, {
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      ...options,
    });

    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      // Returned HTML or non-JSON (e.g. Vercel 404 "The page could not be found")
      console.warn(`[CBT] Fallback ke clientStore untuk endpoint: ${endpoint}`);
      return clientStore.handleRequest<T>(endpoint, options);
    }

    if (!res.ok) {
      if (res.status === 404) {
        return clientStore.handleRequest<T>(endpoint, options);
      }
      throw new Error(data?.error || 'Terjadi kesalahan pada server.');
    }

    return data as T;
  } catch (err: any) {
    if (
      err.message &&
      (err.message.includes('Unexpected token') ||
        err.message.includes('Failed to fetch') ||
        err.message.includes('NetworkError') ||
        err.message.includes('Load failed'))
    ) {
      console.warn(`[CBT] Fallback ke clientStore karena error jaringan: ${err.message}`);
      return clientStore.handleRequest<T>(endpoint, options);
    }
    throw err;
  }
}

export const api = {
  // Settings
  getSettings: () => request<{ settings: SchoolSettings }>('/settings'),

  updateSettings: (settingsData: Partial<SchoolSettings>) =>
    request<{ success: boolean; settings: SchoolSettings; message: string }>('/settings', {
      method: 'PUT',
      body: JSON.stringify(settingsData),
    }),

  getActivityLogs: () =>
    request<{ logs: Array<{ id: string; timestamp: string; actorName: string; role: string; action: string; details: string }> }>('/activity-logs'),

  recordActivityLog: (entry: { actorName: string; role: string; action: string; details: string }) =>
    request<{ success: boolean }>('/activity-logs', {
      method: 'POST',
      body: JSON.stringify(entry),
    }),

  // Auth
  login: (username: string, password: string, portal?: 'student' | 'staff') =>
    request<{ success: boolean; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, portal }),
    }),

  changePassword: (userId: string, oldPassword: string, newPassword: string) =>
    request<{ success: boolean; message: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ userId, oldPassword, newPassword }),
    }),

  // Admin users & classes
  getUsers: () => request<{ users: User[] }>('/admin/users'),

  createUser: (userData: Partial<User> & { password: string }) =>
    request<{ success: boolean; user: User }>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(userData),
    }),

  updateUser: (userId: string, userData: Partial<User> & { password?: string }) =>
    request<{ success: boolean; user: User; message: string }>(`/admin/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(userData),
    }),

  deleteUser: (userId: string) =>
    request<{ success: boolean; message: string }>(`/admin/users/${userId}`, {
      method: 'DELETE',
    }),

  resetPassword: (userId: string, newPassword?: string) =>
    request<{ success: boolean; message: string }>('/admin/users/reset-password', {
      method: 'POST',
      body: JSON.stringify({ userId, newPassword }),
    }),

  toggleUserStatus: (userId: string) =>
    request<{ success: boolean; isActive: boolean }>('/admin/users/toggle-status', {
      method: 'POST',
      body: JSON.stringify({ userId }),
    }),

  bulkImportStudents: (students: any[]) =>
    request<{ success: boolean; count: number; message: string }>('/admin/students/bulk-import', {
      method: 'POST',
      body: JSON.stringify({ students }),
    }),

  generateStudentPasswords: (classId?: string) =>
    request<{ success: boolean; count: number; message: string }>('/admin/students/generate-passwords', {
      method: 'POST',
      body: JSON.stringify({ classId: classId || '' }),
    }),

  deleteClasslessStudents: () =>
    request<{ success: boolean; count: number; message: string }>('/admin/students/delete-classless', {
      method: 'POST',
    }),

  getClasses: () =>
    request<{ classes: ClassGroup[]; academicYears: AcademicYear[] }>('/classes'),

  createClass: (classData: { gradeLevel: string; name: string; academicYearId?: string; homeroomTeacher?: string }) =>
    request<{ success: boolean; class: ClassGroup }>('/classes', {
      method: 'POST',
      body: JSON.stringify(classData),
    }),

  updateClass: (id: string, classData: Partial<ClassGroup>) =>
    request<{ success: boolean; class: ClassGroup; message: string }>(`/classes/${id}`, {
      method: 'PUT',
      body: JSON.stringify(classData),
    }),

  deleteClass: (id: string) =>
    request<{ success: boolean; deletedStudentsCount?: number; message: string }>(`/classes/${id}`, {
      method: 'DELETE',
    }),

  // Taxonomy CRUD
  getTaxonomy: () =>
    request<{
      subjects: Subject[];
      chapters: Chapter[];
      subchapters: Subchapter[];
      competencies: Competency[];
    }>('/taxonomy'),

  // Subjects
  createSubject: (subjectData: { name: string; code?: string }) =>
    request<{ success: boolean; subject: Subject }>('/taxonomy/subject', {
      method: 'POST',
      body: JSON.stringify(subjectData),
    }),

  updateSubject: (id: string, subjectData: { name?: string; code?: string }) =>
    request<{ success: boolean; subject: Subject; message: string }>(`/taxonomy/subject/${id}`, {
      method: 'PUT',
      body: JSON.stringify(subjectData),
    }),

  deleteSubject: (id: string) =>
    request<{ success: boolean; message: string }>(`/taxonomy/subject/${id}`, {
      method: 'DELETE',
    }),

  // Chapters
  createChapter: (subjectId: string, name: string) =>
    request<{ success: boolean; chapter: Chapter }>('/taxonomy/chapter', {
      method: 'POST',
      body: JSON.stringify({ subjectId, name }),
    }),

  updateChapter: (id: string, chapterData: { name?: string; subjectId?: string }) =>
    request<{ success: boolean; chapter: Chapter; message: string }>(`/taxonomy/chapter/${id}`, {
      method: 'PUT',
      body: JSON.stringify(chapterData),
    }),

  deleteChapter: (id: string) =>
    request<{ success: boolean; message: string }>(`/taxonomy/chapter/${id}`, {
      method: 'DELETE',
    }),

  // Subchapters
  createSubchapter: (chapterId: string, name: string) =>
    request<{ success: boolean; subchapter: Subchapter }>('/taxonomy/subchapter', {
      method: 'POST',
      body: JSON.stringify({ chapterId, name }),
    }),

  updateSubchapter: (id: string, subchapterData: { name?: string; chapterId?: string }) =>
    request<{ success: boolean; subchapter: Subchapter; message: string }>(`/taxonomy/subchapter/${id}`, {
      method: 'PUT',
      body: JSON.stringify(subchapterData),
    }),

  deleteSubchapter: (id: string) =>
    request<{ success: boolean; message: string }>(`/taxonomy/subchapter/${id}`, {
      method: 'DELETE',
    }),

  // Competencies
  createCompetency: (competencyData: { subchapterId: string; code: string; description: string }) =>
    request<{ success: boolean; competency: Competency }>('/taxonomy/competency', {
      method: 'POST',
      body: JSON.stringify(competencyData),
    }),

  updateCompetency: (id: string, competencyData: Partial<Competency>) =>
    request<{ success: boolean; competency: Competency; message: string }>(`/taxonomy/competency/${id}`, {
      method: 'PUT',
      body: JSON.stringify(competencyData),
    }),

  deleteCompetency: (id: string) =>
    request<{ success: boolean; message: string }>(`/taxonomy/competency/${id}`, {
      method: 'DELETE',
    }),

  // Questions
  getQuestions: (params?: Record<string, string>) => {
    const searchParams = new URLSearchParams(params || {});
    return request<{ questions: Question[] }>(`/questions?${searchParams.toString()}`);
  },

  createQuestion: (question: Partial<Question>) =>
    request<{ success: boolean; question: Question }>('/questions', {
      method: 'POST',
      body: JSON.stringify(question),
    }),

  updateQuestion: (id: string, question: Partial<Question>) =>
    request<{ success: boolean; question: Question }>(`/questions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(question),
    }),

  deleteQuestion: (id: string) =>
    request<{ success: boolean }>(`/questions/${id}`, {
      method: 'DELETE',
    }),

  bulkImportQuestions: (questions: Partial<Question>[]) =>
    request<{ success: boolean; count: number; message: string }>('/questions/bulk-import', {
      method: 'POST',
      body: JSON.stringify({ questions }),
    }),

  // Exams & Generator
  getExams: () => request<{ exams: Exam[] }>('/exams'),

  validateAvailability: (payload: {
    subjectId: string;
    selectedChapterIds?: string[];
    selectedSubchapterIds?: string[];
    selectedCompetencyIds?: string[];
    cognitiveTarget: {
      lotsCount: number;
      motsCount: number;
      hotsCount: number;
      perScopeTargets?: any[];
    };
  }) =>
    request<{
      isValid: boolean;
      totalAvailable: number;
      lots: { available: number; required: number; sufficient: boolean };
      mots: { available: number; required: number; sufficient: boolean };
      hots: { available: number; required: number; sufficient: boolean };
      perScope?: Record<
        string,
        {
          label?: string;
          lots: { available: number; required: number; sufficient: boolean };
          mots: { available: number; required: number; sufficient: boolean };
          hots: { available: number; required: number; sufficient: boolean };
          isValid: boolean;
        }
      >;
    }>('/exams/validate-availability', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createExam: (examData: Partial<Exam> & { teacherId?: string }) =>
    request<{ success: boolean; exam: Exam }>('/exams', {
      method: 'POST',
      body: JSON.stringify(examData),
    }),

  updateExam: (id: string, examData: Partial<Exam>) =>
    request<{ success: boolean; exam: Exam }>(`/exams/${id}`, {
      method: 'PUT',
      body: JSON.stringify(examData),
    }),

  deleteExam: (id: string) =>
    request<{ success: boolean; message?: string }>(`/exams/${id}`, {
      method: 'DELETE',
    }),

  togglePublishResults: (examId: string) =>
    request<{ success: boolean; isPublishedResults: boolean }>(`/exams/${examId}/publish`, {
      method: 'POST',
    }),

  regenerateToken: (examId: string) =>
    request<{ success: boolean; token: string; tokenUpdatedAt: string }>(`/exams/${examId}/token/regenerate`, {
      method: 'POST',
    }),

  updateTokenSettings: (examId: string, settings: { tokenAutoRotate?: boolean; tokenIntervalMinutes?: number; isTokenActive?: boolean }) =>
    request<{ success: boolean; exam: Exam }>(`/exams/${examId}/token/update-settings`, {
      method: 'POST',
      body: JSON.stringify(settings),
    }),

  // Student CBT Flow
  getStudentExams: (studentId: string) =>
    request<{ exams: StudentExamInfo[] }>(`/student/exams?studentId=${studentId}`),

  startExam: (examId: string, studentId: string, inputToken?: string) =>
    request<{
      success: boolean;
      session: ExamSession;
      exam: {
        id: string;
        title: string;
        subjectName: string;
        durationMinutes: number;
        antiCheating: any;
        scoringConfig?: Exam['scoringConfig'];
      };
      questions: StudentQuestionItem[];
    }>(`/exams/${examId}/start`, {
      method: 'POST',
      body: JSON.stringify({ studentId, inputToken }),
    }),

  autosaveExam: (
    examId: string,
    studentId: string,
    payload: {
      answers?: Record<string, any>;
      doubtfulFlags?: Record<string, boolean>;
      currentQuestionIndex?: number;
      remainingSeconds?: number;
      knownTimeAdjustedAt?: string;
    }
  ) =>
    request<{
      success: boolean;
      savedAt: string;
      answeredCount: number;
      syncedRemainingSeconds?: number;
      timeAdjustedAt?: string;
    }>(`/exams/${examId}/autosave`, {
      method: 'POST',
      body: JSON.stringify({ studentId, ...payload }),
    }),

  recordViolation: (examId: string, studentId: string, type: string, description: string) =>
    request<{ success: boolean; violationCount: number; level: 1 | 2 | 3; entry: any }>(`/exams/${examId}/violation`, {
      method: 'POST',
      body: JSON.stringify({ studentId, type, description }),
    }),

  submitExam: (examId: string, studentId: string, answers?: Record<string, any>) =>
    request<{ success: boolean; result: any }>(`/exams/${examId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ studentId, answers }),
    }),

  // Live Monitoring
  getMonitoringData: (examId: string) =>
    request<MonitoringPayload>(`/exams/${examId}/monitoring`),

  toggleLiveScore: (examId: string, showLiveScore?: boolean) =>
    request<{ success: boolean; showLiveScore: boolean }>(`/exams/${examId}/toggle-live-score`, {
      method: 'POST',
      body: JSON.stringify(typeof showLiveScore === 'boolean' ? { showLiveScore } : {}),
    }),

  manageStudentSession: (
    examId: string,
    studentId: string,
    action: 'ADD_TIME' | 'SUBTRACT_TIME' | 'SET_TIME' | 'FORCE_SUBMIT' | 'RESET_SESSION',
    minutes?: number
  ) =>
    request<{ success: boolean; message: string; remainingSeconds?: number; result?: any }>(
      `/exams/${examId}/manage-student`,
      {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          action,
          additionalMinutes: minutes,
          targetMinutes: minutes,
        }),
      }
    ),

  // Results & AI Analytics
  getExamResults: (examId: string) =>
    request<{
      exam: Exam;
      results: ExamResultItem[];
      stats: {
        totalParticipants: number;
        highest: number;
        lowest: number;
        average: number;
        median: number;
        passedCount: number;
        failedCount: number;
        passingRate: number;
      };
    }>(`/exams/${examId}/results`),

  getStudentResults: (studentId: string) =>
    request<StudentResultsPayload>(`/student/results?studentId=${encodeURIComponent(studentId)}`),

  runIndividualAIAnalytics: (examId: string, studentId: string) =>
    request<{ success: boolean; analytics: AIIndividualAnalytics | null; message?: string }>('/analytics/individual', {
      method: 'POST',
      body: JSON.stringify({ examId, studentId }),
    }),

  runClassicalAIAnalytics: (examId: string) =>
    request<{ success: boolean; analytics: AIClassicalAnalytics | null; message?: string }>('/analytics/classical', {
      method: 'POST',
      body: JSON.stringify({ examId }),
    }),

  // Remedial Management
  getRemedialOverview: (examId?: string) =>
    request<RemedialOverviewPayload>(
      examId ? `/remedial?examId=${encodeURIComponent(examId)}` : '/remedial'
    ),

  generateRemedials: (payload: {
    examId: string;
    mode: RemedialMode;
    studentIds?: string[];
    durationMinutes?: number;
    actorName?: string;
    actorRole?: string;
  }) =>
    request<{
      success: boolean;
      count: number;
      assignments: RemedialAssignment[];
      message: string;
    }>('/remedial/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
