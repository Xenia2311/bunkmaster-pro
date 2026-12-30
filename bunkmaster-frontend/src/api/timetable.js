import { api } from "./client";

/** With a date: the timetable that was followed that day. Without: the newest one. */
export function getTimetable(sectionId, date) {
  return api.get(`/sections/${sectionId}/timetable${date ? `?date=${date}` : ""}`);
}

/**
 * @param {string} sectionId
 * @param {number} dayOfWeek 0-4 (Mon-Fri)
 * @param {number} slotIndex 0-8
 * @param {{ subjectId?: string|null, labAssignments?: { batchNumber: number, subjectId: string|null }[] }} body
 */
export function updateTimetableSlot(sectionId, dayOfWeek, slotIndex, body) {
  return api.put(`/sections/${sectionId}/timetable/${dayOfWeek}/${slotIndex}`, body);
}
