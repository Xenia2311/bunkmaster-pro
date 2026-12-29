import { api, downloadFile, uploadForm } from "./client";
const at = (sectionId) => `/sections/${sectionId}/prep`;

export const listDocuments = (s) => api.get(`${at(s)}/documents`);
export function uploadDocument(s, fields, onProgress) {
  const form = new FormData();
  // The file goes last so the server has the details before it arrives
  Object.entries(fields).filter(([k, v]) => k !== "file" && v !== "" && v != null).forEach(([k, v]) => form.append(k, v));
  form.append("file", fields.file);
  return uploadForm(`${at(s)}/documents`, form, onProgress);
}
export const updateDocument = (s, id, body) => api.patch(`${at(s)}/documents/${id}`, body);
export const deleteDocument = (s, id) => api.delete(`${at(s)}/documents/${id}`);
export const downloadDocument = (s, d) => downloadFile(`${at(s)}/documents/${d.id}/file`, d.fileName);
export const getQuestions = (s, id) => api.get(`${at(s)}/documents/${id}/questions`);
export const addQuestion = (s, id, body) => api.post(`${at(s)}/documents/${id}/questions`, body);
export const updateQuestion = (s, id, q, body) => api.patch(`${at(s)}/documents/${id}/questions/${q}`, body);
export const deleteQuestion = (s, id, q) => api.delete(`${at(s)}/documents/${id}/questions/${q}`);
export const getAnalysis = (s, subjectId, examType) => api.get(`${at(s)}/subjects/${subjectId}/analysis${examType ? `?examType=${examType}` : ""}`);
export const setPrepared = (s, questionIds, prepared) => api.put(`${at(s)}/prepared`, { questionIds, prepared });
export const getGuide = (s, subjectId, topicId) => api.post(`${at(s)}/subjects/${subjectId}/guide`, { topicId });

// Files covering several subjects
export const listCombined = (s) => api.get(`${at(s)}/combined`);
export const getCombined = (s, id) => api.get(`${at(s)}/combined/${id}`);
export const confirmCombined = (s, id, parts) => api.post(`${at(s)}/combined/${id}/confirm`, { parts });
export const discardCombined = (s, id) => api.delete(`${at(s)}/combined/${id}`);

// Study plan
export const getPlan = (s) => api.get(`${at(s)}/plan`);
export const setStudyTime = (s, minutesPerDay) => api.put(`${at(s)}/plan/settings`, { minutesPerDay });
export const setExamDate = (s, subjectId, date) => api.put(`${at(s)}/plan/exams/${subjectId}`, { date });
/** Works for topics from papers (by question) and from a syllabus or notes (by key) */
export const setTopicPrepared = (s, subjectId, topic, prepared) => api.put(`${at(s)}/prepared`, {
  prepared, ...(topic.questionIds?.length ? { questionIds: topic.questionIds } : { subjectId, topicKeys: [topic.id] }),
});
