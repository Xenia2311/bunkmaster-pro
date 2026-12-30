import { api, apiRequest, uploadForm } from "./client";

const at = (s, path) => `/sections/${s}${path}`;

export const getDayChanges = (s, date) => api.get(at(s, `/day-changes/${date}`));
export const saveDayChange = (s, body) => api.post(at(s, "/day-changes"), body);
export const undoDayOff = (s, date) => api.delete(at(s, `/day-changes/${date}`));

export const flagMark = (s, recordId, note) => api.post(at(s, `/attendance/${recordId}/flag`), { note });
export const listFlags = (s) => api.get(at(s, "/attendance/flags"));
export const settleFlag = (s, flagId, accept) => api.patch(at(s, `/attendance/flags/${flagId}`), { accept });

export const saveTarget = (s, targetPercent) => api.patch(at(s, "/me"), { targetPercent });

export const getBatchRanges = (s) => api.get(at(s, "/batches"));
export const saveBatchRanges = (s, ranges) => api.put(at(s, "/batches"), { ranges });
export const addSubjects = (s, subjects) => api.post(at(s, "/subjects/bulk"), { subjects });

export function uploadTimetable(s, file, onProgress) {
  const form = new FormData();
  form.append("file", file);
  return uploadForm(at(s, "/timetable-import"), form, onProgress);
}
export const getTimetableImport = (s, id) => api.get(at(s, `/timetable-import/${id}`));
export const saveTimetableImport = (s, body) => api.post(at(s, "/timetable-import/apply"), body);

export const giveOneTimePassword = (s, userId) => api.post(at(s, `/members/${userId}/reset-password`));
export const resetAvailable = () => apiRequest("/auth/reset-available", { auth: false });
export const forgotPassword = (email) => apiRequest("/auth/forgot-password", { method: "POST", body: { email }, auth: false });
export const resetPassword = (token, password) => apiRequest("/auth/reset-password", { method: "POST", body: { token, password }, auth: false });

export const getSemesters = (s) => api.get(at(s, "/semesters"));
export const startSemester = (s, body) => api.post(at(s, "/semesters"), body);
export const restoreSemester = (s, pastId) => api.post(at(s, `/semesters/${pastId}/restore`));
export const deleteSemester = (s, pastId, confirm) => apiRequest(at(s, `/semesters/${pastId}`), { method: "DELETE", body: { confirm } });

export const resyncTimetable = (s) => api.post(at(s, "/timetable/resync"), {});
export const pauseTimetable = (s, from) => api.post(at(s, "/timetable/pause"), { from });
export const resumeTimetable = (s, from) => api.post(at(s, "/timetable/resume"), { from });

export const saveRooms = (s, date, rooms, notify) => api.put(at(s, `/day-changes/${date}/rooms`), { rooms, notify });
export const getTeachers = (s) => api.get(at(s, "/subjects/teachers"));
export const replaceTeacher = (s, body) => api.post(at(s, "/subjects/replace-teacher"), body);
