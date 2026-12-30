import { api, apiRequest } from "./client";

export function createSection({ branch, year, division, institutionName }) {
  return api.post("/sections", { branch, year, division, institutionName });
}

export function joinSection({ joinCode, batchNumber }) {
  return api.post("/sections/join", { joinCode, batchNumber });
}

export function getSection(sectionId) {
  return api.get(`/sections/${sectionId}`);
}

export function updateSection(sectionId, body) {
  return api.patch(`/sections/${sectionId}`, body);
}

export function updateMember(sectionId, userId, body) {
  return api.patch(`/sections/${sectionId}/members/${userId}`, body);
}

/** Student updates their own batch number */
export function updateMyBatch(sectionId, batchNumber) {
  return api.patch(`/sections/${sectionId}/me`, { batchNumber });
}

export function removeMember(sectionId, userId) {
  return api.delete(`/sections/${sectionId}/members/${userId}`);
}

/** "Just for me": a space with one person in it */
export const createPersonal = (body) => api.post("/sections/personal", body);
export const deletePersonal = (sectionId, confirm) => apiRequest(`/sections/${sectionId}`, { method: "DELETE", body: { confirm } });
