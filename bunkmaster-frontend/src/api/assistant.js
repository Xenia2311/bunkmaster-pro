import { api, apiRequest } from "./client";

export const askAssistant = (s, body) => api.post(`/sections/${s}/assistant`, body);
/** Runs one step of a plan the rep has confirmed. These are the same calls the buttons make. */
export const runStep = (s, step) => apiRequest(`/sections/${s}${step.path}`, { method: step.method, body: step.body });
